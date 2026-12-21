import { describe, expect, it } from 'vitest';
import { ToCv2ExtractionAdapter } from '../../src/adapters/extractionAdapter';
import {
  InsertionError,
  ToCv2InsertionAdapter,
} from '../../src/adapters/insertionAdapter';
import {
  decodeToCv2Bytes,
  encodeToCv2Text,
} from '../../src/adapters/toCv2TextCodec';

function writeNullTerminated(rom: Uint8Array, off: number, text: string): void {
  const { bytes } = encodeToCv2Text(text);
  rom.set(bytes, off);
  rom[off + bytes.length] = 0x00;
}

function writeBank06Pointer(rom: Uint8Array, idx: number, pc: number): void {
  const ptrAddr = 0x640c7 + idx * 2;
  const lorom16 = 0x8000 + (pc & 0x7fff);
  rom[ptrAddr] = lorom16 & 0xff;
  rom[ptrAddr + 1] = (lorom16 >> 8) & 0xff;
}

function makeTestRoms() {
  const baseRomBytes = new Uint8Array(3 * 1024 * 1024);
  const cv2RomBytes = new Uint8Array(4 * 1024 * 1024);
  cv2RomBytes.fill(0xff, 0x65dbb, 0x67fc0);

  for (let i = 0; i < 2510; i += 1) {
    writeBank06Pointer(baseRomBytes, i, 0x60030);
    writeBank06Pointer(cv2RomBytes, i, 0x60030);
  }

  // Bank 06 short entry (5 bytes) that we'll replace with a longer string -> relocates into $065DBB+
  writeNullTerminated(baseRomBytes, 0x61b81, 'ソルジャー');
  writeNullTerminated(cv2RomBytes, 0x61b81, 'ソルジャー');
  writeBank06Pointer(baseRomBytes, 1204, 0x61b81);
  writeBank06Pointer(cv2RomBytes, 1204, 0x61b81);

  // CV2 fixed-stride class name at $306240 (17-byte slot -> maxBytes 16)
  writeNullTerminated(cv2RomBytes, 0x306240, 'パラディン');

  return { baseRomBytes, cv2RomBytes };
}

describe('ToCv2InsertionAdapter', () => {
  it('inserts translated bank $06 (with relocation) and CV2 fixed-stride entries and round-trips through extractor', () => {
    const { baseRomBytes, cv2RomBytes } = makeTestRoms();
    const extractor = new ToCv2ExtractionAdapter();
    const extracted = extractor.extract({ baseRomBytes, cv2RomBytes });

    const byId = new Map(extracted.entries.map((e) => [e.id, e]));
    const soldier = byId.get('classes.bank06.1204');
    const paladin = byId.get('classes.cv2.00cf');
    expect(soldier).toBeDefined();
    expect(paladin).toBeDefined();

    const inserter = new ToCv2InsertionAdapter();
    const inserted = inserter.insert({
      cv2RomBytes,
      entries: [
        { source: soldier!, translatedText: 'Soldier' },
        { source: paladin!, translatedText: 'Paladin' },
      ],
    });

    expect(inserted.insertedCount).toBe(2);
    expect(inserted.bank06UpdatedCount).toBe(1);
    expect(inserted.cv2ExtendedUpdatedCount).toBe(1);

    // Verify original buffer was not mutated
    expect(decodeToCv2Bytes(cv2RomBytes.subarray(0x306240, 0x306250))).toBe(
      'パラディン',
    );

    // Re-extract from compiled ROM to confirm exact inserted full-width English text
    const reextracted = extractor.extract({
      baseRomBytes,
      cv2RomBytes: inserted.romBytes,
    });
    const reById = new Map(reextracted.entries.map((e) => [e.id, e]));
    expect(reById.get('classes.bank06.1204')?.sourceText).toBe(
      'Ｓｏｌｄｉｅｒ',
    );
    expect(reById.get('classes.cv2.00cf')?.sourceText).toBe('Ｐａｌａｄｉｎ');
  });

  it('rejects fixed-stride byte overflow and unencodable characters cleanly', () => {
    const { baseRomBytes, cv2RomBytes } = makeTestRoms();
    const extractor = new ToCv2ExtractionAdapter();
    const paladin = extractor
      .extract({ baseRomBytes, cv2RomBytes })
      .entries.find((e) => e.id === 'classes.cv2.00cf')!;

    const inserter = new ToCv2InsertionAdapter();

    // 10 Latin chars -> 20 bytes > 16 maxBytes
    expect(() =>
      inserter.insert({
        cv2RomBytes,
        entries: [{ source: paladin, translatedText: 'GrandPaladin' }],
      }),
    ).toThrow(InsertionError);

    // Unmapped Unicode char
    expect(() =>
      inserter.insert({
        cv2RomBytes,
        entries: [{ source: paladin, translatedText: 'P€l' }],
      }),
    ).toThrow(InsertionError);
  });
});
