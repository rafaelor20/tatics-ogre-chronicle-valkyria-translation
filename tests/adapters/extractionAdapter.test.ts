import { describe, expect, it } from 'vitest';
import {
  ExtractionError,
  ToCv2ExtractionAdapter,
} from '../../src/adapters/extractionAdapter';
import { encodeToCv2Text } from '../../src/adapters/toCv2TextCodec';

function writeNullTerminated(
  rom: Uint8Array,
  offset: number,
  text: string,
): void {
  const { bytes } = encodeToCv2Text(text);
  rom.set(bytes, offset);
  rom[offset + bytes.length] = 0x00;
}

function writeBank06Pointer(
  rom: Uint8Array,
  index: number,
  targetPcOffset: number,
): void {
  const ptrAddr = 0x640c7 + index * 2;
  const lorom16 = 0x8000 + (targetPcOffset & 0x7fff);
  rom[ptrAddr] = lorom16 & 0xff;
  rom[ptrAddr + 1] = (lorom16 >> 8) & 0xff;
}

function makeSyntheticExtractionRoms(): {
  baseRomBytes: Uint8Array;
  cv2RomBytes: Uint8Array;
} {
  const baseRomBytes = new Uint8Array(3 * 1024 * 1024);
  const cv2RomBytes = new Uint8Array(4 * 1024 * 1024);

  // Initialize all 2510 bank06 pointers to a shared empty string at 0x60030
  for (let i = 0; i < 2510; i += 1) {
    writeBank06Pointer(baseRomBytes, i, 0x60030);
    writeBank06Pointer(cv2RomBytes, i, 0x60030);
  }

  // Entry 1 (item, unchanged vanilla): ショートソード
  writeNullTerminated(baseRomBytes, 0x60039, 'ショートソード');
  writeNullTerminated(cv2RomBytes, 0x60039, 'ショートソード');
  writeBank06Pointer(baseRomBytes, 1, 0x60039);
  writeBank06Pointer(cv2RomBytes, 1, 0x60039);

  // Entry 7 (item, modified by CV2): 風属性の剣 -> バルダークロー
  writeNullTerminated(baseRomBytes, 0x60067, '風属性の剣');
  writeNullTerminated(cv2RomBytes, 0x60067, 'バルダークロー');
  writeBank06Pointer(baseRomBytes, 7, 0x60067);
  writeBank06Pointer(cv2RomBytes, 7, 0x60067);

  // Entry 1204 (class, vanilla): ソルジャー
  writeNullTerminated(baseRomBytes, 0x61b81, 'ソルジャー');
  writeNullTerminated(cv2RomBytes, 0x61b81, 'ソルジャー');
  writeBank06Pointer(baseRomBytes, 1204, 0x61b81);
  writeBank06Pointer(cv2RomBytes, 1204, 0x61b81);

  // CV2 Extended class 0xCF at $306240: パラディン
  writeNullTerminated(cv2RomBytes, 0x306240, 'パラディン');

  // CV2 Extended item 0xD9 at $306590: 『名誉』のカード
  writeNullTerminated(cv2RomBytes, 0x306590, '『名誉』のカード');

  // CV2 Extended SP 0x96 at $30A220: 属性変化
  writeNullTerminated(cv2RomBytes, 0x30a220, '属性変化');

  return { baseRomBytes, cv2RomBytes };
}

describe('ToCv2ExtractionAdapter', () => {
  it('extracts vanilla, CV2-modified, and CV2-extended entries with deterministic IDs and metadata', () => {
    const { baseRomBytes, cv2RomBytes } = makeSyntheticExtractionRoms();
    const adapter = new ToCv2ExtractionAdapter();

    const result1 = adapter.extract({ baseRomBytes, cv2RomBytes });
    const result2 = adapter.extract({ baseRomBytes, cv2RomBytes });

    // Deterministic across runs
    expect(result1.entries).toEqual(result2.entries);

    const byId = new Map(result1.entries.map((entry) => [entry.id, entry]));

    expect(byId.get('items.bank06.0001')).toMatchObject({
      category: 'items',
      origin: 'vanilla',
      sourceText: 'ショートソード',
      location: {
        region: 'bank06_master_strings',
        offsetHex: '0x60039',
        pointerAddressHex: '0x640c9',
        tableIndex: 1,
      },
    });

    expect(byId.get('items.bank06.0007')).toMatchObject({
      category: 'items',
      origin: 'mod_modified',
      sourceText: 'バルダークロー',
    });

    expect(byId.get('classes.bank06.1204')).toMatchObject({
      category: 'classes',
      origin: 'vanilla',
      sourceText: 'ソルジャー',
    });

    expect(byId.get('classes.cv2.00cf')).toMatchObject({
      category: 'classes',
      origin: 'mod_cv2',
      sourceText: 'パラディン',
      constraints: { maxBytes: 16 },
      location: {
        region: 'cv2_extended_class_names',
        offsetHex: '0x306240',
        tableIndex: 0xcf,
      },
    });

    expect(byId.get('items.cv2.00d9')).toMatchObject({
      category: 'items',
      origin: 'mod_cv2',
      sourceText: '『名誉』のカード',
      constraints: { maxBytes: 15 },
    });

    expect(byId.get('skills_sp.cv2.0096')).toMatchObject({
      category: 'skills_sp',
      origin: 'mod_cv2',
      sourceText: '属性変化',
      constraints: { maxBytes: 16 },
    });
  });

  it('rejects truncated or unpatched ROMs cleanly with ExtractionError', () => {
    const adapter = new ToCv2ExtractionAdapter();
    expect(() =>
      adapter.extract({
        baseRomBytes: new Uint8Array(1024),
        cv2RomBytes: new Uint8Array(1024),
      }),
    ).toThrow(ExtractionError);
  });
});
