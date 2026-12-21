import type { SourceTextEntry } from '../core/schemas';
import { encodeLocalizedToCv2Text } from './toCv2TextCodec';

export class InsertionError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'InsertionError';
    this.code = code;
  }
}

export interface InsertionRecord {
  readonly source: SourceTextEntry;
  readonly translatedText: string;
}

export interface InsertionInput {
  readonly cv2RomBytes: Uint8Array;
  readonly entries: readonly InsertionRecord[];
}

export interface InsertionResult {
  readonly romBytes: Uint8Array;
  readonly insertedCount: number;
  readonly bank06UpdatedCount: number;
  readonly bank06RelocatedCount: number;
  readonly cv2ExtendedUpdatedCount: number;
  readonly logs: string[];
  readonly warnings: string[];
}

export interface InsertionAdapter {
  readonly name: string;
  readonly version: string;
  insert(input: InsertionInput): InsertionResult;
}

const BANK06_BASE_PC = 0x60000;
const BANK06_FREE_START = 0x65dbb;
const BANK06_FREE_END = 0x67fc0; // Exclusive; verified 8,709 bytes of 0xFF padding in bank $06

const FIXED_STRIDE_REGIONS: Readonly<Record<string, number>> = {
  cv2_extended_class_names: 17,
  cv2_extended_item_names: 16,
  cv2_extended_sp_names: 17,
};

function parseHexOffset(hex: string): number {
  const val = Number.parseInt(hex, 16);
  if (!Number.isFinite(val) || val < 0) {
    throw new InsertionError(
      'INVALID_OFFSET',
      `Invalid hexadecimal ROM offset: "${hex}".`,
    );
  }
  return val;
}

function measureNullTerminatedBytes(
  rom: Uint8Array,
  offset: number,
  maxScan = 256,
): number {
  let len = 0;
  while (
    len < maxScan &&
    offset + len < rom.length &&
    rom[offset + len] !== 0x00
  ) {
    len += 1;
  }
  return len;
}

export class ToCv2InsertionAdapter implements InsertionAdapter {
  readonly name = 'to-cv2-native-inserter';
  readonly version = '0.1.0';

  insert(input: InsertionInput): InsertionResult {
    const rom = new Uint8Array(input.cv2RomBytes);
    let bank06AllocCursor = BANK06_FREE_START;

    let insertedCount = 0;
    let bank06UpdatedCount = 0;
    let bank06RelocatedCount = 0;
    let cv2ExtendedUpdatedCount = 0;
    const logs: string[] = [];
    const warnings: string[] = [];

    for (const record of input.entries) {
      const { source, translatedText } = record;
      const encoded = encodeLocalizedToCv2Text(translatedText);
      if (encoded.unknownChars.length > 0) {
        throw new InsertionError(
          'UNENCODABLE_CHARACTER',
          `Entry "${source.id}" contains character(s) unsupported by TO_CV2 encoding: ${Array.from(new Set(encoded.unknownChars)).join(', ')}.`,
        );
      }

      const region = source.location.region;
      const offset = parseHexOffset(source.location.offsetHex);

      if (region in FIXED_STRIDE_REGIONS) {
        const stride = FIXED_STRIDE_REGIONS[region] ?? 16;
        const maxPayload = stride - 1;
        if (encoded.bytes.length > maxPayload) {
          throw new InsertionError(
            'BYTE_LIMIT_EXCEEDED',
            `Entry "${source.id}" encodes to ${encoded.bytes.length} bytes, exceeding ${region} slot limit of ${maxPayload} bytes.`,
          );
        }
        if (offset + stride > rom.length) {
          throw new InsertionError(
            'ROM_BOUNDS_EXCEEDED',
            `Entry "${source.id}" target offset ${source.location.offsetHex} exceeds ROM bounds.`,
          );
        }

        rom.fill(0x00, offset, offset + stride);
        rom.set(encoded.bytes, offset);
        cv2ExtendedUpdatedCount += 1;
        insertedCount += 1;
        continue;
      }

      if (region === 'bank06_master_strings') {
        if (!source.location.pointerAddressHex) {
          throw new InsertionError(
            'MISSING_POINTER_ADDRESS',
            `Bank $06 entry "${source.id}" is missing pointerAddressHex.`,
          );
        }
        const ptrAddr = parseHexOffset(source.location.pointerAddressHex);
        const origLen = measureNullTerminatedBytes(rom, offset);

        if (encoded.bytes.length <= origLen) {
          // Fits cleanly in-place without consuming bank $06 free tail
          rom.fill(0x00, offset, offset + origLen + 1);
          rom.set(encoded.bytes, offset);
        } else {
          const needed = encoded.bytes.length + 1;
          if (bank06AllocCursor + needed > BANK06_FREE_END) {
            throw new InsertionError(
              'BANK06_SPACE_EXHAUSTED',
              `Bank $06 free space exhausted while relocating "${source.id}" (need ${needed} bytes, ${BANK06_FREE_END - bank06AllocCursor} remaining).`,
            );
          }

          const targetPc = bank06AllocCursor;
          rom.set(encoded.bytes, targetPc);
          rom[targetPc + encoded.bytes.length] = 0x00;
          bank06AllocCursor += needed;

          const lorom16 = 0x8000 + (targetPc - BANK06_BASE_PC);
          rom[ptrAddr] = lorom16 & 0xff;
          rom[ptrAddr + 1] = (lorom16 >> 8) & 0xff;
          bank06RelocatedCount += 1;
        }

        bank06UpdatedCount += 1;
        insertedCount += 1;
        continue;
      }

      warnings.push(
        `Skipped entry "${source.id}" in unsupported insertion region "${region}".`,
      );
    }

    logs.push(
      `Inserted ${insertedCount} translated entries (${bank06UpdatedCount} bank $06 [${bank06RelocatedCount} relocated using ${bank06AllocCursor - BANK06_FREE_START}/${BANK06_FREE_END - BANK06_FREE_START} free bytes], ${cv2ExtendedUpdatedCount} CV2 extended).`,
    );

    return {
      romBytes: rom,
      insertedCount,
      bank06UpdatedCount,
      bank06RelocatedCount,
      cv2ExtendedUpdatedCount,
      logs,
      warnings,
    };
  }
}
