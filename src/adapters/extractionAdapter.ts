import type {
  SourceTextEntry,
  TextCategory,
  TextOrigin,
} from '../core/schemas';
import { sha256Utf8 } from '../core/storage';
import { hasCompactLatinHook } from './insertionAdapter';
import {
  decompressToCv2Mode4,
  hasToCv2Mode4Dictionary,
} from './toCv2Compression';
import { hasStaticLatinFont } from './toCv2StaticFont';
import {
  decodeToCv2Bytes,
  decodeToCv2ScriptBytes,
  extractControlCodes,
} from './toCv2TextCodec';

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
const A3_PTR_TABLE_PC = 0x118000; // $A3:8000 master compressed pointer table
const A3_TEXT_TABLE_COUNT = 5622; // 0..5621: all valid Mode 4 menus, prompts, help, shop, prologue, report & story dialogue
const MIN_BASE_ROM_SIZE = 3 * 1024 * 1024;
const MIN_CV2_ROM_SIZE = 4 * 1024 * 1024;

interface CompressedPointerTableSpec {
  readonly region: string;
  readonly idPrefix: string;
  readonly category: TextCategory;
  readonly startOffset: number;
  readonly count: number;
}

const CV2_COMPRESSED_HELP_TABLES: readonly CompressedPointerTableSpec[] = [
  {
    region: 'cv2_extended_class_help',
    idPrefix: 'help_text.cv2_class',
    category: 'help_text',
    startOffset: 0x300c20,
    count: 47, // 0..46
  },
  {
    region: 'cv2_extended_item_help',
    idPrefix: 'help_text.cv2_item',
    category: 'help_text',
    startOffset: 0x31a0a3,
    count: 39, // 0..38 (skipping 00:0000 slots -> 36 entries)
  },
  {
    region: 'cv2_extended_cc_help',
    idPrefix: 'help_text.cv2_cc',
    category: 'help_text',
    startOffset: 0x39e200,
    count: 101, // 0..100 (skipping 00:0000 slots -> 99 entries)
  },
];

const A3_MENU_INDICES = new Set<number>([
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 22, 23, 24, 28, 29, 30, 31, 32, 40,
  41, 42, 43, 44, 45, 172,
]);

function classifyA3Index(index: number): TextCategory {
  if ((index >= 33 && index <= 38) || (index >= 48 && index <= 65)) {
    return 'events';
  }
  if (A3_MENU_INDICES.has(index)) {
    return 'menus';
  }
  if (index <= 194) {
    return 'messages';
  }
  if (index <= 921) {
    return 'help_text';
  }
  if (index <= 980) {
    return 'messages';
  }
  // 981..5621: prologue, battle status messages, oracle/tutorial, class encyclopedia, Warren Report, story dialogue
  if (index <= 1146) {
    return 'events';
  }
  if (index <= 1199) {
    return 'messages';
  }
  if (index <= 1214) {
    return 'dialogue';
  }
  if (index <= 1310) {
    return 'help_text';
  }
  if (index <= 1339) {
    return 'messages';
  }
  if (index <= 1474) {
    return 'dialogue';
  }
  if (index <= 1846) {
    return 'events';
  }
  return 'dialogue';
}

function readLoromPtr24ToPc(rom: Uint8Array, ptrPc: number): number | null {
  if (ptrPc + 3 > rom.length) return null;
  const lo = rom[ptrPc] ?? 0;
  const hi = rom[ptrPc + 1] ?? 0;
  const bank = rom[ptrPc + 2] ?? 0;
  const addr = lo | (hi << 8);
  if (bank < 0x80 || addr < 0x8000) return null;
  const pc = ((bank & 0x7f) << 15) | (addr & 0x7fff);
  return pc + 2 <= rom.length ? pc : null;
}

function createBank06WordResolver(
  rom: Uint8Array,
  decodeCompactLatin: boolean,
  decodeStaticLatin: boolean,
): (index: number) => string | undefined {
  const cache = new Map<number, string>();
  return (index: number): string | undefined => {
    if (index < 0 || index >= BANK06_PTR_COUNT) return undefined;
    const cached = cache.get(index);
    if (cached !== undefined) return cached;
    const ptr16 = readUint16LE(rom, BANK06_PTR_TABLE_PC + index * 2);
    if (ptr16 < 0x8000) return undefined;
    const pcOffset = BANK06_BASE_PC + (ptr16 - 0x8000);
    const slice = readNullTerminatedSlice(rom, pcOffset, 256);
    const decoded = decodeToCv2Bytes(slice, {
      decodeCompactLatin,
      decodeStaticLatin,
    });
    cache.set(index, decoded);
    return decoded;
  };
}

interface FixedStrideTableSpec {
  readonly region: string;
  readonly idPrefix: string;
  readonly category: TextCategory;
  readonly startOffset: number;
  readonly stride: number;
  readonly firstId: number;
  readonly count: number;
}

const CV2_FIXED_STRIDE_TABLES: readonly FixedStrideTableSpec[] = [
  {
    region: 'cv2_extended_class_names',
    idPrefix: 'classes.cv2',
    category: 'classes',
    startOffset: 0x306240,
    stride: 17,
    firstId: 0xcf,
    count: 48, // 0xCF..0xFE
  },
  {
    region: 'cv2_extended_item_names',
    idPrefix: 'items.cv2',
    category: 'items',
    startOffset: 0x306590,
    stride: 16,
    firstId: 0xd9,
    count: 39, // 0xD9..0xFF
  },
  {
    region: 'cv2_extended_sp_names',
    idPrefix: 'skills_sp.cv2',
    category: 'skills_sp',
    startOffset: 0x30a220,
    stride: 17,
    firstId: 0x96,
    count: 99, // 0x96..0xF8
  },
  {
    region: 'cv2_extended_movement_names',
    idPrefix: 'menus.cv2_move',
    category: 'menus',
    startOffset: 0x317390,
    stride: 16,
    firstId: 0x00,
    count: 40, // 0x00..0x27 ($E2:F390..$E2:F60F: Slow/Light/Fly/Warp + terrain combos)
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
  readonly version = '0.4.0';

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
    const decodeStaticLatin = hasStaticLatinFont(cv2RomBytes);
    const decodeCompactLatin =
      !decodeStaticLatin && hasCompactLatinHook(cv2RomBytes);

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
      const sourceText = decodeToCv2Bytes(cv2Slice, {
        decodeCompactLatin,
        decodeStaticLatin,
      });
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
        const sourceText = decodeToCv2Bytes(slice, {
          decodeCompactLatin,
          decodeStaticLatin,
        });
        if (sourceText.length === 0) {
          continue;
        }

        const id = `${spec.idPrefix}.${slotId.toString(16).padStart(4, '0')}`;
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

    if (hasToCv2Mode4Dictionary(cv2RomBytes)) {
      const resolveCv2Bank06 = createBank06WordResolver(
        cv2RomBytes,
        decodeCompactLatin,
        decodeStaticLatin,
      );
      const baseHasMode4 = hasToCv2Mode4Dictionary(baseRomBytes);
      const resolveBaseBank06 = baseHasMode4
        ? createBank06WordResolver(baseRomBytes, false, false)
        : undefined;

      let a3Extracted = 0;
      let a3ModifiedByCv2 = 0;

      for (let index = 0; index < A3_TEXT_TABLE_COUNT; index += 1) {
        const ptrAddr = A3_PTR_TABLE_PC + index * 3;
        const cv2Pc = readLoromPtr24ToPc(cv2RomBytes, ptrAddr);
        if (cv2Pc === null) {
          continue;
        }

        let decompressed: Uint8Array;
        try {
          decompressed = decompressToCv2Mode4(cv2RomBytes, cv2Pc).bytes;
        } catch {
          continue;
        }
        if (decompressed.length === 0) {
          continue;
        }

        const sourceText = decodeToCv2ScriptBytes(decompressed, {
          decodeCompactLatin,
          decodeStaticLatin,
          resolveBank06Word: resolveCv2Bank06,
        });
        if (sourceText.length === 0) {
          continue;
        }

        let origin: TextOrigin = 'vanilla';
        if (baseHasMode4) {
          const basePc = readLoromPtr24ToPc(baseRomBytes, ptrAddr);
          if (basePc !== null) {
            try {
              const baseDecomp = decompressToCv2Mode4(
                baseRomBytes,
                basePc,
              ).bytes;
              const baseText = decodeToCv2ScriptBytes(baseDecomp, {
                resolveBank06Word: resolveBaseBank06,
              });
              if (baseText !== sourceText) {
                origin = 'mod_modified';
                a3ModifiedByCv2 += 1;
              }
            } catch {
              origin = 'mod_modified';
              a3ModifiedByCv2 += 1;
            }
          } else {
            origin = 'mod_modified';
            a3ModifiedByCv2 += 1;
          }
        }

        const category = classifyA3Index(index);
        const id = `${category}.a3.${String(index).padStart(4, '0')}`;
        const offsetHex = formatHex(cv2Pc);
        const controlCodes = extractControlCodes(sourceText);
        const region =
          index <= 980
            ? 'a3_compressed_system_text'
            : 'a3_compressed_story_text';
        // Dialogue bubbles decompress into a 512-byte ($0200) WRAM buffer at $0045,X.
        // Cap entries whose original payload fits under 480 bytes to prevent WRAM overflow corruption.
        const dialogueMaxBytes = decompressed.length <= 480 ? 480 : undefined;

        entries.push({
          id,
          category,
          origin,
          sourceText,
          location: {
            region,
            offsetHex,
            pointerAddressHex: formatHex(ptrAddr),
            tableIndex: index,
            compression: 'to_cv2_mode4',
            encodingProfile: 'to_cv2_jp',
          },
          constraints:
            dialogueMaxBytes !== undefined || controlCodes.length > 0
              ? {
                  ...(dialogueMaxBytes !== undefined
                    ? { maxBytes: dialogueMaxBytes }
                    : {}),
                  ...(controlCodes.length > 0 ? { controlCodes } : {}),
                }
              : undefined,
          sourceHash: computeEntrySourceHash(
            sourceText,
            region,
            offsetHex,
            index,
          ),
        });
        a3Extracted += 1;
      }

      logs.push(
        `Extracted ${a3Extracted} compressed entries from $A3:8000 [0..${A3_TEXT_TABLE_COUNT - 1}] (${a3ModifiedByCv2} modified by CV2 1.66).`,
      );

      for (const spec of CV2_COMPRESSED_HELP_TABLES) {
        let tableCount = 0;
        for (let idx = 0; idx < spec.count; idx += 1) {
          const ptrAddr = spec.startOffset + idx * 3;
          const cv2Pc = readLoromPtr24ToPc(cv2RomBytes, ptrAddr);
          if (cv2Pc === null) {
            continue;
          }
          let decompressed: Uint8Array;
          try {
            decompressed = decompressToCv2Mode4(cv2RomBytes, cv2Pc).bytes;
          } catch {
            continue;
          }
          if (decompressed.length === 0) {
            continue;
          }
          const sourceText = decodeToCv2ScriptBytes(decompressed, {
            decodeCompactLatin,
            decodeStaticLatin,
            resolveBank06Word: resolveCv2Bank06,
          });
          if (sourceText.length === 0) {
            continue;
          }

          const id = `${spec.idPrefix}.${idx.toString(16).padStart(4, '0')}`;
          const offsetHex = formatHex(cv2Pc);
          const controlCodes = extractControlCodes(sourceText);

          entries.push({
            id,
            category: spec.category,
            origin: 'mod_cv2',
            sourceText,
            location: {
              region: spec.region,
              offsetHex,
              pointerAddressHex: formatHex(ptrAddr),
              tableIndex: idx,
              compression: 'to_cv2_mode4',
              encodingProfile: 'to_cv2_jp',
            },
            constraints: controlCodes.length > 0 ? { controlCodes } : undefined,
            sourceHash: computeEntrySourceHash(
              sourceText,
              spec.region,
              offsetHex,
              idx,
            ),
          });
          tableCount += 1;
        }

        logs.push(
          `Extracted ${tableCount} compressed entries from ${spec.region} (${formatHex(spec.startOffset)}).`,
        );
      }

      warnings.push(
        'All verified bank $06, CV2 fixed-stride, $A3:8000 [0..5621] (menus, prompts, help, shop, prologue, Warren Report, and story dialogue), and CV2 extended compressed help tables are included in this extraction pass.',
      );
    } else {
      warnings.push(
        'Mode 4 static dictionary ($A1:D400) was not detected in the ROM image; compressed menus and help descriptions were skipped.',
      );
    }

    entries.sort((a, b) => a.id.localeCompare(b.id));

    return { entries, warnings, logs };
  }
}
