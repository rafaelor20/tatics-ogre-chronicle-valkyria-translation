import type { SourceTextEntry } from '../core/schemas';
import {
  TO_CV2_DICT_DATA_PC,
  TO_CV2_DICT_HEADER_PC,
  TO_CV2_DICT_SIZE,
  buildMode4DictionaryIndex,
  compressToCv2Mode4,
  decompressToCv2Mode4,
  hasToCv2Mode4Dictionary,
  type Mode4DictionaryIndex,
} from './toCv2Compression';
import {
  canInstallStaticLatinFont,
  installStaticLatinFont,
} from './toCv2StaticFont';
import {
  COMPACT_LATIN_TABLE,
  encodeCompactLocalizedToCv2Text,
  encodeLocalizedToCv2Text,
  encodeStaticLatinToCv2Text,
} from './toCv2TextCodec';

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
  readonly compressedUpdatedCount: number;
  readonly compactLatinHookInstalled: boolean;
  readonly staticLatinFontInstalled: boolean;
  readonly logs: string[];
  readonly warnings: string[];
}

export interface InsertionAdapter {
  readonly name: string;
  readonly version: string;
  insert(input: InsertionInput): InsertionResult;
}

const BANK06_BASE_PC = 0x60000;
const BANK06_PTR_TABLE_PC = 0x640c7;
const BANK06_PTR_COUNT = 2510;

// Verified safe bank $06 string regions (preserves $060000-$060030 65816 code
// and $065C18-$065DBA tutorial titles untouched).
const BANK06_SAFE_REGIONS: ReadonlyArray<{
  readonly start: number;
  readonly end: number;
}> = [
  { start: 0x60031, end: 0x640c7 }, // 16,534 bytes
  { start: 0x65463, end: 0x65c18 }, //  1,973 bytes
  { start: 0x65dbb, end: 0x67fc0 }, //  8,709 bytes
];

const FIXED_STRIDE_REGIONS: Readonly<Record<string, number>> = {
  cv2_extended_class_names: 17,
  cv2_extended_item_names: 16,
  cv2_extended_sp_names: 17,
  cv2_extended_movement_names: 16,
};

const COMPRESSED_MODE4_REGIONS = new Set<string>([
  'a3_compressed_system_text',
  'a3_compressed_story_text',
  'cv2_extended_class_help',
  'cv2_extended_item_help',
  'cv2_extended_cc_help',
]);

// Verified contiguous 0x00 free-space regions in the 4 MiB TO_CV2 v1.66 ROM (336,175 bytes total)
// for relocated Mode 4 streams. Allocations NEVER cross a 32 KiB SNES LoROM bank boundary ($xx:FFFF -> $(xx+1):8000).
const COMPRESSED_FREE_REGIONS: ReadonlyArray<{
  readonly start: number;
  readonly end: number;
}> = [
  { start: 0x34a400, end: 0x368000 }, // 121,856 bytes ($E9:A400..$EC:FFFF)
  { start: 0x32aa0e, end: 0x340000 }, //  87,538 bytes ($E5:AA0E..$E7:FFFF)
  { start: 0x3e6b3f, end: 0x3f0000 }, //  38,081 bytes ($FD:EB3F..$FD:FFFF)
  { start: 0x3f0d5d, end: 0x3f8000 }, //  29,347 bytes ($FE:8D5D..$FE:FFFF)
  { start: 0x343a48, end: 0x348000 }, //  17,848 bytes ($E8:BA48..$E8:FFFF)
  { start: 0x31c200, end: 0x31fe00 }, //  15,360 bytes ($E3:C200..$E3:FDFF, past compact Latin hook)
  { start: 0x39a4b0, end: 0x39e000 }, //  15,184 bytes ($F3:A4B0..$F3:DFFF)
  { start: 0x3a152f, end: 0x3a4000 }, //  10,961 bytes ($F4:952F..$F4:BFFF)
];

// All verified 24-bit LoROM Mode 4 pointer tables scanned before dead-blob reclamation.
const KNOWN_MODE4_POINTER_TABLES: ReadonlyArray<{
  readonly start: number;
  readonly count: number;
}> = [
  { start: 0x118000, count: 5622 }, // $A3:8000 master compressed text table
  { start: 0x300c20, count: 47 }, // CV2 extended class help
  { start: 0x31a0a3, count: 39 }, // CV2 extended item help
  { start: 0x39e200, count: 101 }, // CV2 extended CC help
];

function readLoromPtr24(rom: Uint8Array, ptrPc: number): number | null {
  if (ptrPc < 0 || ptrPc + 3 > rom.length) return null;
  const lo = rom[ptrPc] ?? 0;
  const hi = rom[ptrPc + 1] ?? 0;
  const bank = rom[ptrPc + 2] ?? 0;
  const addr = lo | (hi << 8);
  if (bank < 0x80 || addr < 0x8000) return null;
  const pc = ((bank & 0x7f) << 15) | (addr & 0x7fff);
  return pc + 2 <= rom.length ? pc : null;
}

/**
 * Safely collects exact byte ranges of replaced Mode 4 compressed streams that are no
 * longer referenced by ANY remaining pointer across all verified Mode 4 tables.
 * Used as fallback storage after primary 0x00 free banks so 100% full-script
 * localizations (all 8,382 entries) fit comfortably inside the 4 MiB SNES LoROM.
 */
function collectReclaimableMode4Regions(
  rom: Uint8Array,
  replacedPointerPcs: ReadonlySet<number>,
): Array<{ readonly start: number; readonly end: number }> {
  const liveTargets = new Set<number>();
  const candidateTargets = new Set<number>();

  for (const table of KNOWN_MODE4_POINTER_TABLES) {
    for (let i = 0; i < table.count; i += 1) {
      const ptrPc = table.start + i * 3;
      const targetPc = readLoromPtr24(rom, ptrPc);
      if (targetPc === null) continue;
      if (replacedPointerPcs.has(ptrPc)) {
        candidateTargets.add(targetPc);
      } else {
        liveTargets.add(targetPc);
      }
    }
  }

  for (const ptrPc of replacedPointerPcs) {
    const targetPc = readLoromPtr24(rom, ptrPc);
    if (targetPc !== null && !liveTargets.has(targetPc)) {
      candidateTargets.add(targetPc);
    }
  }

  const rawRegions: Array<{ start: number; end: number }> = [];
  for (const targetPc of candidateTargets) {
    if (liveTargets.has(targetPc)) continue;
    try {
      const { compressedLength } = decompressToCv2Mode4(
        rom,
        targetPc,
        TO_CV2_DICT_HEADER_PC,
      );
      if (compressedLength <= 0) continue;
      const endPc = targetPc + compressedLength;
      // Never reclaim a region that crosses a 32 KiB SNES bank or overlaps primary free regions
      if (targetPc >> 15 !== (endPc - 1) >> 15) continue;
      const overlapsPrimary = COMPRESSED_FREE_REGIONS.some(
        (r) => targetPc < r.end && endPc > r.start,
      );
      if (overlapsPrimary) continue;
      rawRegions.push({ start: targetPc, end: endPc });
    } catch {
      // Ignore non-Mode-4 or invalid original targets
    }
  }

  rawRegions.sort((a, b) => a.start - b.start);
  const merged: Array<{ start: number; end: number }> = [];
  for (const reg of rawRegions) {
    const prev = merged[merged.length - 1];
    if (prev && prev.end >= reg.start && prev.start >> 15 === reg.start >> 15) {
      prev.end = Math.max(prev.end, reg.end);
    } else {
      merged.push({ start: reg.start, end: reg.end });
    }
  }
  return merged;
}

// $81:C8BC (PC 0x00C8BC): master character decoder entry in Tactics Ogre (J) v1.2 + TO_CV2 v1.66
export const COMPACT_LATIN_HOOK_SITE_PC = 0x00c8bc;
export const COMPACT_LATIN_HANDLER_PC = 0x31c100; // LoROM $E3:C100 (CV2 reserved unused program area)

export const ORIGINAL_C8BC_PROLOGUE = new Uint8Array([
  0x48, // PHA
  0x29,
  0xff,
  0x0f, // AND #$0FFF
  0xc9,
  0x00,
  0x01, // CMP #$0100
  0x90,
  0x03, // BCC $C8C8
  0x4c,
  0x52,
  0xc9, // JMP $C952
]);

export const HOOKED_C8BC_PROLOGUE = new Uint8Array([
  0x5c,
  0x00,
  0xc1,
  0xe3, // JML $E3:C100
  0xea,
  0xea,
  0xea,
  0xea,
  0xea,
  0xea,
  0xea,
  0xea, // 8x NOP
]);

// 52-byte 65816 routine placed at $E3:C100 (PC $31C100), followed by 20x 16-bit words at $E3:C134.
// Remaps ONLY 0xDC..0xEF (strictly < 0xF0 so Bank $06 recursive word references 0xF0..0xFF never collide).
const COMPACT_LATIN_HANDLER_CODE = new Uint8Array([
  0x48, // $E3:C100: PHA
  0x29,
  0xff,
  0x0f, // $E3:C101: AND #$0FFF
  0xc9,
  0x00,
  0x01, // $E3:C104: CMP #$0100
  0xb0,
  0x22, // $E3:C107: BCS $C12B (.to_2byte)
  0xc9,
  0xdc,
  0x00, // $E3:C109: CMP #$00DC
  0x90,
  0x21, // $E3:C10C: BCC $C12F (.to_1byte)
  0xc9,
  0xf0,
  0x00, // $E3:C10E: CMP #$00F0
  0xb0,
  0x1c, // $E3:C111: BCS $C12F (.to_1byte)
  0xda, // $E3:C113: PHX
  0x38, // $E3:C114: SEC
  0xe9,
  0xdc,
  0x00, // $E3:C115: SBC #$00DC
  0x0a, // $E3:C118: ASL A
  0xaa, // $E3:C119: TAX
  0xa3,
  0x03, // $E3:C11A: LDA $03,S
  0x29,
  0x00,
  0xf0, // $E3:C11C: AND #$F000
  0x1f,
  0x34,
  0xc1,
  0xe3, // $E3:C11F: ORA.L $E3:C134,X
  0x83,
  0x03, // $E3:C123: STA $03,S
  0xfa, // $E3:C125: PLX
  0xa3,
  0x01, // $E3:C126: LDA $01,S
  0x29,
  0xff,
  0x0f, // $E3:C128: AND #$0FFF
  0x5c,
  0x52,
  0xc9,
  0x81, // $E3:C12B: JML $81:C952 (.to_2byte)
  0x5c,
  0xc8,
  0xc8,
  0x81, // $E3:C12F: JML $81:C8C8 (.to_1byte)
  0x00, // $E3:C133: pad to $E3:C134
]);

function bytesMatchAt(
  rom: Uint8Array,
  offset: number,
  expected: Uint8Array,
): boolean {
  if (offset + expected.length > rom.length) return false;
  for (let i = 0; i < expected.length; i += 1) {
    if (rom[offset + i] !== expected[i]) return false;
  }
  return true;
}

export function hasCompactLatinHook(rom: Uint8Array): boolean {
  return bytesMatchAt(rom, COMPACT_LATIN_HOOK_SITE_PC, HOOKED_C8BC_PROLOGUE);
}

function tryInstallCompactLatinHook(rom: Uint8Array): boolean {
  if (hasCompactLatinHook(rom)) {
    return true;
  }
  if (!bytesMatchAt(rom, COMPACT_LATIN_HOOK_SITE_PC, ORIGINAL_C8BC_PROLOGUE)) {
    return false;
  }

  const totalHandlerBytes =
    COMPACT_LATIN_HANDLER_CODE.length + COMPACT_LATIN_TABLE.length * 2;
  if (COMPACT_LATIN_HANDLER_PC + totalHandlerBytes > rom.length) {
    return false;
  }
  for (let i = 0; i < totalHandlerBytes; i += 1) {
    if (rom[COMPACT_LATIN_HANDLER_PC + i] !== 0x00) {
      return false;
    }
  }

  rom.set(HOOKED_C8BC_PROLOGUE, COMPACT_LATIN_HOOK_SITE_PC);
  rom.set(COMPACT_LATIN_HANDLER_CODE, COMPACT_LATIN_HANDLER_PC);

  const tableStart =
    COMPACT_LATIN_HANDLER_PC + COMPACT_LATIN_HANDLER_CODE.length;
  for (let i = 0; i < COMPACT_LATIN_TABLE.length; i += 1) {
    const word = COMPACT_LATIN_TABLE[i]?.targetWord ?? 0x0020;
    rom[tableStart + i * 2] = word & 0xff;
    rom[tableStart + i * 2 + 1] = (word >> 8) & 0xff;
  }

  return true;
}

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

function readUint16LE(rom: Uint8Array, offset: number): number {
  return (rom[offset] ?? 0) | ((rom[offset + 1] ?? 0) << 8);
}

function readNullTerminatedCopy(
  rom: Uint8Array,
  offset: number,
  maxScan = 512,
): Uint8Array {
  const limit = Math.min(rom.length, offset + maxScan);
  let end = offset;
  while (end < limit) {
    const b = rom[end] ?? 0;
    if (b === 0x00) {
      break;
    }
    if (b < 0x20 && end + 1 < limit) {
      end += 2;
    } else {
      end += 1;
    }
  }
  return rom.slice(offset, end);
}

function bytesKey(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('hex');
}

export class ToCv2InsertionAdapter implements InsertionAdapter {
  readonly name = 'to-cv2-native-inserter';
  readonly version = '0.4.0';

  insert(input: InsertionInput): InsertionResult {
    const rom = new Uint8Array(input.cv2RomBytes);

    // Prefer the native 1-byte static English VRAM font ($DA:8865 + $81:D6EB) whenever
    // the full ROM font tables are present: uses 0 dynamic kanji VRAM slots (preventing
    // 4-kanji slot overwrites in Shop / Unit Status / Equipment / Oracle menus) and
    // encodes every ASCII letter & punctuation mark as 1 byte with zero 65816 hooks.
    let staticFontEndPc = COMPRESSED_FREE_REGIONS[0]!.start;
    let staticLatinFontInstalled = false;
    let staticFontLog: string | null = null;
    if (canInstallStaticLatinFont(rom)) {
      const firstFree = COMPRESSED_FREE_REGIONS[0]!;
      const installed = installStaticLatinFont(
        rom,
        firstFree.start,
        firstFree.end,
      );
      if (installed) {
        staticLatinFontInstalled = true;
        staticFontEndPc = installed.targetPc + installed.compressedBytes;
        staticFontLog = `Installed ${installed.glyphCount}-glyph static 1-byte English VRAM font at 0x${installed.targetPc.toString(16)} (${installed.compressedBytes} compressed bytes, 0 dynamic kanji slots used).`;
      }
    }

    const compactLatinHookInstalled = staticLatinFontInstalled
      ? false
      : tryInstallCompactLatinHook(rom);
    const encodeText = staticLatinFontInstalled
      ? encodeStaticLatinToCv2Text
      : compactLatinHookInstalled
        ? encodeCompactLocalizedToCv2Text
        : encodeLocalizedToCv2Text;

    let insertedCount = 0;
    let bank06UpdatedCount = 0;
    let bank06RelocatedCount = 0;
    let cv2ExtendedUpdatedCount = 0;
    let compressedUpdatedCount = 0;
    const logs: string[] = [];
    const warnings: string[] = [];

    if (staticFontLog) {
      logs.push(staticFontLog);
    } else if (compactLatinHookInstalled) {
      logs.push(
        `Installed 20-slot <0xF0 single-byte Latin decoder hook ($81:C8BC -> $E3:C100, 0xDC..0xEF).`,
      );
    }

    // Separate CV2 fixed-stride, bank $06 master table, and Mode 4 compressed insertions
    const bank06Replacements = new Map<number, Uint8Array>();
    const compressedReplacements: Array<{
      readonly id: string;
      readonly pointerPc: number;
      readonly rawPayload: Uint8Array;
    }> = [];

    for (const record of input.entries) {
      const { source, translatedText } = record;
      const region = source.location.region;
      const isCompressed =
        source.location.compression === 'to_cv2_mode4' ||
        COMPRESSED_MODE4_REGIONS.has(region);

      const encoded = encodeText(translatedText, {
        allowNewline: isCompressed,
      });
      if (encoded.unknownChars.length > 0) {
        throw new InsertionError(
          'UNENCODABLE_CHARACTER',
          `Entry "${source.id}" contains character(s) unsupported by TO_CV2 encoding: ${Array.from(new Set(encoded.unknownChars)).join(', ')}.`,
        );
      }

      if (region in FIXED_STRIDE_REGIONS) {
        const offset = parseHexOffset(source.location.offsetHex);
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
        const tableIndex = source.location.tableIndex;
        if (
          tableIndex === undefined ||
          tableIndex < 0 ||
          tableIndex >= BANK06_PTR_COUNT
        ) {
          throw new InsertionError(
            'MISSING_POINTER_ADDRESS',
            `Bank $06 entry "${source.id}" has an invalid or missing tableIndex.`,
          );
        }
        bank06Replacements.set(tableIndex, encoded.bytes);
        bank06UpdatedCount += 1;
        insertedCount += 1;
        continue;
      }

      if (isCompressed) {
        if (!source.location.pointerAddressHex) {
          throw new InsertionError(
            'MISSING_POINTER_ADDRESS',
            `Compressed entry "${source.id}" is missing pointerAddressHex.`,
          );
        }
        const pointerPc = parseHexOffset(source.location.pointerAddressHex);
        if (pointerPc + 3 > rom.length) {
          throw new InsertionError(
            'ROM_BOUNDS_EXCEEDED',
            `Compressed entry "${source.id}" pointer address ${source.location.pointerAddressHex} exceeds ROM bounds.`,
          );
        }
        compressedReplacements.push({
          id: source.id,
          pointerPc,
          rawPayload: encoded.bytes,
        });
        compressedUpdatedCount += 1;
        insertedCount += 1;
        continue;
      }

      warnings.push(
        `Skipped entry "${source.id}" in unsupported insertion region "${region}".`,
      );
    }

    // Repack & deduplicate bank $06 master strings cleanly across verified safe regions
    if (bank06Replacements.size > 0) {
      const originalPayloads: Array<{
        readonly index: number;
        readonly originalPc: number;
        readonly bytes: Uint8Array;
      }> = [];

      for (let idx = 0; idx < BANK06_PTR_COUNT; idx += 1) {
        const ptrAddr = BANK06_PTR_TABLE_PC + idx * 2;
        const ptr16 = readUint16LE(rom, ptrAddr);
        const origPc =
          ptr16 >= 0x8000 ? BANK06_BASE_PC + (ptr16 - 0x8000) : 0x60030;
        const replacement = bank06Replacements.get(idx);
        const payload = replacement ?? readNullTerminatedCopy(rom, origPc);
        originalPayloads.push({
          index: idx,
          originalPc: origPc,
          bytes: payload,
        });
      }

      // Clear safe regions before repacking (never touching $060000-$060030 or $065C18-$065DBA)
      for (const region of BANK06_SAFE_REGIONS) {
        rom.fill(0xff, region.start, region.end);
      }

      const totalCapacity = BANK06_SAFE_REGIONS.reduce(
        (sum, r) => sum + (r.end - r.start),
        0,
      );

      let regionIdx = 0;
      let cursor = BANK06_SAFE_REGIONS[0]?.start ?? 0x60031;
      let usedBytes = 0;
      const dedupAddressByKey = new Map<string, number>();

      const allocateString = (
        payload: Uint8Array,
        indexForErr: number,
      ): number => {
        const key = bytesKey(payload);
        const existingPc = dedupAddressByKey.get(key);
        if (existingPc !== undefined) {
          return existingPc;
        }

        const needed = payload.length + 1;
        while (regionIdx < BANK06_SAFE_REGIONS.length) {
          const region = BANK06_SAFE_REGIONS[regionIdx];
          if (!region) break;
          if (cursor + needed <= region.end) {
            const pc = cursor;
            rom.set(payload, pc);
            rom[pc + payload.length] = 0x00;
            cursor += needed;
            usedBytes += needed;
            dedupAddressByKey.set(key, pc);
            return pc;
          }
          regionIdx += 1;
          const nextRegion = BANK06_SAFE_REGIONS[regionIdx];
          if (nextRegion) {
            cursor = nextRegion.start;
          }
        }

        throw new InsertionError(
          'BANK06_SPACE_EXHAUSTED',
          `Bank $06 repacked space exhausted at pointer index ${indexForErr} (need ${needed} bytes; used ${usedBytes}/${totalCapacity} bytes).`,
        );
      };

      for (const item of originalPayloads) {
        const targetPc =
          item.bytes.length === 0 && item.originalPc === 0x60030
            ? 0x60030
            : allocateString(item.bytes, item.index);
        if (
          targetPc !== item.originalPc &&
          bank06Replacements.has(item.index)
        ) {
          bank06RelocatedCount += 1;
        }
        const ptrAddr = BANK06_PTR_TABLE_PC + item.index * 2;
        const lorom16 = 0x8000 + (targetPc - BANK06_BASE_PC);
        rom[ptrAddr] = lorom16 & 0xff;
        rom[ptrAddr + 1] = (lorom16 >> 8) & 0xff;
      }

      logs.push(
        `Repacked bank $06 master table (${dedupAddressByKey.size} unique strings, ${usedBytes}/${totalCapacity} bytes used, ${totalCapacity - usedBytes} bytes free).`,
      );
    }

    // Compress and relocate Mode 4 entries into verified CV2 free space, strictly respecting 32 KiB LoROM bank boundaries
    if (compressedReplacements.length > 0) {
      if (!hasToCv2Mode4Dictionary(rom, TO_CV2_DICT_HEADER_PC)) {
        throw new InsertionError(
          'MISSING_MODE4_DICTIONARY',
          `Cannot insert Mode 4 compressed entries: ROM is missing valid Mode 4 dictionary at 0x${TO_CV2_DICT_HEADER_PC.toString(16)}.`,
        );
      }

      const lenBits = rom[TO_CV2_DICT_HEADER_PC + 1] ?? 3;
      const dictIndex: Mode4DictionaryIndex = buildMode4DictionaryIndex(
        rom.subarray(
          TO_CV2_DICT_DATA_PC,
          TO_CV2_DICT_DATA_PC + TO_CV2_DICT_SIZE,
        ),
        lenBits,
      );

      const replacedPointerPcs = new Set(
        compressedReplacements.map((item) => item.pointerPc),
      );
      const reclaimedRegions = collectReclaimableMode4Regions(
        rom,
        replacedPointerPcs,
      );

      // Split all primary and reclaimed regions cleanly along 32 KiB SNES LoROM bank boundaries
      // so no compressed stream ever crosses $xx:FFFF -> $(xx+1):8000, and pack with Best-Fit Decreasing.
      interface FreeSlot {
        cursor: number;
        readonly end: number;
        readonly isReclaimed: boolean;
      }

      const freeSlots: FreeSlot[] = [];
      const pushBankSplitSlots = (
        regions: ReadonlyArray<{
          readonly start: number;
          readonly end: number;
        }>,
        isReclaimed: boolean,
      ) => {
        for (const region of regions) {
          let cur = region.start;
          while (cur < region.end) {
            const bankEnd = Math.min(region.end, ((cur >> 15) + 1) << 15);
            if (bankEnd > cur) {
              freeSlots.push({ cursor: cur, end: bankEnd, isReclaimed });
            }
            cur = bankEnd;
          }
        }
      };

      const effectivePrimaryRegions = COMPRESSED_FREE_REGIONS.map((r, idx) =>
        idx === 0 && staticLatinFontInstalled
          ? { start: Math.max(r.start, staticFontEndPc), end: r.end }
          : r,
      );

      pushBankSplitSlots(effectivePrimaryRegions, false);
      pushBankSplitSlots(reclaimedRegions, true);

      const primaryCompressedCapacity = effectivePrimaryRegions.reduce(
        (sum, r) => sum + (r.end - r.start),
        0,
      );
      const reclaimedCapacity = reclaimedRegions.reduce(
        (sum, r) => sum + (r.end - r.start),
        0,
      );
      const totalCompressedCapacity =
        primaryCompressedCapacity + reclaimedCapacity;

      // Compress and deduplicate first, then allocate largest unique blobs first (Best-Fit Decreasing)
      const encodedBlobs = compressedReplacements.map((item) => {
        const blob = compressToCv2Mode4(item.rawPayload, dictIndex);
        return {
          ...item,
          blob,
          key: bytesKey(blob),
        };
      });

      const uniqueBlobMap = new Map<
        string,
        { readonly id: string; readonly blob: Uint8Array }
      >();
      for (const item of encodedBlobs) {
        if (!uniqueBlobMap.has(item.key)) {
          uniqueBlobMap.set(item.key, { id: item.id, blob: item.blob });
        }
      }

      const sortedUnique = Array.from(uniqueBlobMap.entries()).sort(
        (a, b) => b[1].blob.length - a[1].blob.length,
      );

      let usedPrimaryBytes = 0;
      let usedReclaimedBytes = 0;
      const dedupCompressedPc = new Map<string, number>();

      for (const [key, { id, blob }] of sortedUnique) {
        // Prefer primary 0x00 banks first (best-fit), falling back to reclaimed dead-blob slots (best-fit)
        let bestPrimaryIdx = -1;
        let bestPrimarySlack = Number.POSITIVE_INFINITY;
        let bestReclaimedIdx = -1;
        let bestReclaimedSlack = Number.POSITIVE_INFINITY;

        for (let i = 0; i < freeSlots.length; i += 1) {
          const slot = freeSlots[i];
          if (!slot) continue;
          const remaining = slot.end - slot.cursor;
          if (remaining < blob.length) continue;
          const slack = remaining - blob.length;
          if (!slot.isReclaimed) {
            if (slack < bestPrimarySlack) {
              bestPrimarySlack = slack;
              bestPrimaryIdx = i;
              if (slack === 0) break;
            }
          } else if (slack < bestReclaimedSlack) {
            bestReclaimedSlack = slack;
            bestReclaimedIdx = i;
          }
        }

        const chosenIdx =
          bestPrimaryIdx !== -1 ? bestPrimaryIdx : bestReclaimedIdx;
        if (chosenIdx === -1) {
          throw new InsertionError(
            'COMPRESSED_SPACE_EXHAUSTED',
            `CV2 compressed free space exhausted while relocating "${id}" (need ${blob.length} bytes; used ${usedPrimaryBytes + usedReclaimedBytes}/${totalCompressedCapacity} bytes).`,
          );
        }

        const chosen = freeSlots[chosenIdx]!;
        const targetPc = chosen.cursor;
        rom.set(blob, targetPc);
        chosen.cursor += blob.length;
        if (chosen.isReclaimed) {
          usedReclaimedBytes += blob.length;
        } else {
          usedPrimaryBytes += blob.length;
        }
        dedupCompressedPc.set(key, targetPc);
      }

      for (const item of encodedBlobs) {
        const targetPc = dedupCompressedPc.get(item.key)!;
        const bank = 0x80 | (targetPc >> 15);
        const addr = 0x8000 | (targetPc & 0x7fff);
        rom[item.pointerPc] = addr & 0xff;
        rom[item.pointerPc + 1] = (addr >> 8) & 0xff;
        rom[item.pointerPc + 2] = bank;
      }

      logs.push(
        `Relocated ${compressedReplacements.length} Mode 4 compressed entries (${dedupCompressedPc.size} unique blobs, ${usedPrimaryBytes}/${primaryCompressedCapacity} primary bytes + ${usedReclaimedBytes}/${reclaimedCapacity} reclaimed bytes).`,
      );
    }

    logs.push(
      `Inserted ${insertedCount} translated entries (${bank06UpdatedCount} bank $06 [${bank06RelocatedCount} relocated], ${cv2ExtendedUpdatedCount} CV2 extended, ${compressedUpdatedCount} Mode 4 compressed).`,
    );

    return {
      romBytes: rom,
      insertedCount,
      bank06UpdatedCount,
      bank06RelocatedCount,
      cv2ExtendedUpdatedCount,
      compressedUpdatedCount,
      compactLatinHookInstalled,
      staticLatinFontInstalled,
      logs,
      warnings,
    };
  }
}
