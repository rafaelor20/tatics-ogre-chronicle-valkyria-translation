import type {
  SourceTextEntry,
  TextCategory,
  TextOrigin,
} from '../core/schemas';
import { sha256Utf8 } from '../core/storage';
import { decodeToCv2Bytes, extractControlCodes } from './toCv2TextCodec';

export class ExtractionError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'ExtractionError';
    this.code = code;
  }
}

export interface ExtractionInput {
  readonly baseRomBytes: Uint8Array;
  readonly cv2RomBytes: Uint8Array;
}

export interface ExtractionAdapterOutput {
  readonly entries: SourceTextEntry[];
  readonly warnings: string[];
  readonly logs: string[];
}

export interface ExtractionAdapter {
  readonly name: string;
  readonly version: string;
  extract(input: ExtractionInput): ExtractionAdapterOutput;
}

const BANK06_BASE_PC = 0x60000;
const BANK06_PTR_TABLE_PC = 0x640c7;
const BANK06_PTR_COUNT = 2510;
const MIN_BASE_ROM_SIZE = 3 * 1024 * 1024;
const MIN_CV2_ROM_SIZE = 4 * 1024 * 1024;

interface FixedStrideTableSpec {
  readonly region: string;
  readonly category: TextCategory;
  readonly startOffset: number;
  readonly stride: number;
  readonly firstId: number;
  readonly count: number;
}

const CV2_FIXED_STRIDE_TABLES: readonly FixedStrideTableSpec[] = [
  {
    region: 'cv2_extended_class_names',
    category: 'classes',
    startOffset: 0x306240,
    stride: 17,
    firstId: 0xcf,
    count: 48, // 0xCF..0xFE
  },
  {
    region: 'cv2_extended_item_names',
    category: 'items',
    startOffset: 0x306590,
    stride: 16,
    firstId: 0xd9,
    count: 39, // 0xD9..0xFF
  },
  {
    region: 'cv2_extended_sp_names',
    category: 'skills_sp',
    startOffset: 0x30a220,
    stride: 17,
    firstId: 0x96,
    count: 99, // 0x96..0xF8
  },
];

function classifyBank06Index(index: number): TextCategory {
  if (index <= 216) return 'items';
  if (index <= 1203) return 'characters';
  if (index <= 1442) return 'classes';
  if (index <= 1463) return 'messages';
  if (index <= 1612) return 'skills_sp';
  if (index <= 1962) return 'menus';
  if (index <= 2142) return 'messages';
  if (index <= 2197) return 'characters';
  if (index <= 2377) return 'events';
  return 'menus';
}

function readUint16LE(data: Uint8Array, offset: number): number {
  return (data[offset] ?? 0) | ((data[offset + 1] ?? 0) << 8);
}

function readNullTerminatedSlice(
  rom: Uint8Array,
  offset: number,
  maxBytes: number,
): Uint8Array {
  const limit = Math.min(rom.length, offset + maxBytes);
  let end = offset;
  while (end < limit && rom[end] !== 0x00) {
    end += 1;
  }
  return rom.subarray(offset, end);
}

function formatHex(value: number): string {
  return `0x${value.toString(16)}`;
}

function computeEntrySourceHash(
  sourceText: string,
  region: string,
  offsetHex: string,
  tableIndex: number,
): string {
  return sha256Utf8(`${region}|${offsetHex}|${tableIndex}|${sourceText}`);
}

export class ToCv2ExtractionAdapter implements ExtractionAdapter {
  readonly name = 'to-cv2-native-extractor';
  readonly version = '0.1.0';

  extract(input: ExtractionInput): ExtractionAdapterOutput {
    const { baseRomBytes, cv2RomBytes } = input;
    if (baseRomBytes.length < MIN_BASE_ROM_SIZE) {
      throw new ExtractionError(
        'BASE_ROM_TOO_SMALL',
        `Base ROM must be at least ${MIN_BASE_ROM_SIZE} bytes (got ${baseRomBytes.length}).`,
      );
    }
    if (cv2RomBytes.length < MIN_CV2_ROM_SIZE) {
      throw new ExtractionError(
        'CV2_ROM_TOO_SMALL',
        `CV2-patched ROM must be at least ${MIN_CV2_ROM_SIZE} bytes (got ${cv2RomBytes.length}).`,
      );
    }

    const entries: SourceTextEntry[] = [];
    const logs: string[] = [];
    const warnings: string[] = [];

    let bank06Extracted = 0;
    let bank06ModifiedByCv2 = 0;

    for (let index = 0; index < BANK06_PTR_COUNT; index += 1) {
      const ptrAddr = BANK06_PTR_TABLE_PC + index * 2;
      const cv2Ptr16 = readUint16LE(cv2RomBytes, ptrAddr);
      if (cv2Ptr16 < 0x8000) {
        continue;
      }

      const cv2PcOffset = BANK06_BASE_PC + (cv2Ptr16 - 0x8000);
      const cv2Slice = readNullTerminatedSlice(cv2RomBytes, cv2PcOffset, 256);
      const sourceText = decodeToCv2Bytes(cv2Slice);
      if (sourceText.length === 0) {
        continue;
      }

      const basePtr16 = readUint16LE(baseRomBytes, ptrAddr);
      let origin: TextOrigin = 'vanilla';
      if (basePtr16 >= 0x8000) {
        const basePcOffset = BANK06_BASE_PC + (basePtr16 - 0x8000);
        const baseText = decodeToCv2Bytes(
          readNullTerminatedSlice(baseRomBytes, basePcOffset, 256),
        );
        if (baseText !== sourceText) {
          origin = 'mod_modified';
          bank06ModifiedByCv2 += 1;
        }
      }

      const category = classifyBank06Index(index);
      const id = `${category}.bank06.${String(index).padStart(4, '0')}`;
      const offsetHex = formatHex(cv2PcOffset);
      const controlCodes = extractControlCodes(sourceText);

      entries.push({
        id,
        category,
        origin,
        sourceText,
        location: {
          region: 'bank06_master_strings',
          offsetHex,
          pointerAddressHex: formatHex(ptrAddr),
          tableIndex: index,
          encodingProfile: 'to_cv2_jp',
        },
        constraints: controlCodes.length > 0 ? { controlCodes } : undefined,
        sourceHash: computeEntrySourceHash(
          sourceText,
          'bank06_master_strings',
          offsetHex,
          index,
        ),
      });
      bank06Extracted += 1;
    }

    logs.push(
      `Extracted ${bank06Extracted} non-empty entries from bank $06 master table (${bank06ModifiedByCv2} modified by CV2 1.66).`,
    );

    for (const spec of CV2_FIXED_STRIDE_TABLES) {
      let tableCount = 0;
      for (let i = 0; i < spec.count; i += 1) {
        const slotId = spec.firstId + i;
        const offset = spec.startOffset + i * spec.stride;
        const maxPayloadBytes = spec.stride - 1;
        const slice = readNullTerminatedSlice(
          cv2RomBytes,
          offset,
          maxPayloadBytes,
        );
        const sourceText = decodeToCv2Bytes(slice);
        if (sourceText.length === 0) {
          continue;
        }

        const id = `${spec.category}.cv2.${slotId.toString(16).padStart(4, '0')}`;
        const offsetHex = formatHex(offset);
        const controlCodes = extractControlCodes(sourceText);

        entries.push({
          id,
          category: spec.category,
          origin: 'mod_cv2',
          sourceText,
          location: {
            region: spec.region,
            offsetHex,
            tableIndex: slotId,
            encodingProfile: 'to_cv2_jp',
          },
          constraints: {
            maxBytes: maxPayloadBytes,
            ...(controlCodes.length > 0 ? { controlCodes } : {}),
          },
          sourceHash: computeEntrySourceHash(
            sourceText,
            spec.region,
            offsetHex,
            slotId,
          ),
        });
        tableCount += 1;
      }

      logs.push(
        `Extracted ${tableCount} non-empty entries from ${spec.region} (${formatHex(spec.startOffset)}).`,
      );
    }

    warnings.push(
      'Compressed help text ($39E500+) and compressed event/dialogue scripts ($3F0010+ and vanilla script banks) are pending decompression adapter support and are not included in this extraction pass.',
    );

    entries.sort((a, b) => a.id.localeCompare(b.id));

    return { entries, warnings, logs };
  }
}
