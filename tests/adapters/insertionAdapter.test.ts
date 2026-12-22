import { describe, expect, it } from 'vitest';
import { ToCv2ExtractionAdapter } from '../../src/adapters/extractionAdapter';
import {
  COMPACT_LATIN_HANDLER_PC,
  COMPACT_LATIN_HOOK_SITE_PC,
  HOOKED_C8BC_PROLOGUE,
  InsertionError,
  ORIGINAL_C8BC_PROLOGUE,
  ToCv2InsertionAdapter,
  hasCompactLatinHook,
} from '../../src/adapters/insertionAdapter';
import {
  TO_CV2_DICT_DATA_PC,
  TO_CV2_DICT_HEADER_PC,
  compressToCv2Mode4,
} from '../../src/adapters/toCv2Compression';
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

  it('installs the 65816 compact Latin decoder hook, deduplicates bank $06, and preserves $060000 code & $065C18 tutorial bytes', () => {
    const { baseRomBytes, cv2RomBytes } = makeTestRoms();
    // Place authentic $81:C8BC prologue and sentinel bytes in protected bank $06 ranges
    cv2RomBytes.set(ORIGINAL_C8BC_PROLOGUE, COMPACT_LATIN_HOOK_SITE_PC);
    cv2RomBytes.set([0xa0, 0x00, 0x00, 0x6b], 0x60000);
    cv2RomBytes.set([0xde, 0xad, 0xbe, 0xef], 0x65c18);

    const extractor = new ToCv2ExtractionAdapter();
    const extracted = extractor.extract({ baseRomBytes, cv2RomBytes });
    const byId = new Map(extracted.entries.map((e) => [e.id, e]));

    const inserter = new ToCv2InsertionAdapter();
    const inserted = inserter.insert({
      cv2RomBytes,
      entries: [
        { source: byId.get('classes.bank06.1204')!, translatedText: 'Soldier' },
        {
          source: byId.get('classes.cv2.00cf')!,
          translatedText: 'Black Knight',
        },
      ],
    });

    expect(inserted.compactLatinHookInstalled).toBe(true);
    expect(hasCompactLatinHook(inserted.romBytes)).toBe(true);
    expect(
      inserted.romBytes.subarray(
        COMPACT_LATIN_HOOK_SITE_PC,
        COMPACT_LATIN_HOOK_SITE_PC + HOOKED_C8BC_PROLOGUE.length,
      ),
    ).toEqual(HOOKED_C8BC_PROLOGUE);
    // Handler written at $31C100
    expect(inserted.romBytes[COMPACT_LATIN_HANDLER_PC]).toBe(0x48);

    // Protected regions ($060000 code and $065C18 tutorials) untouched!
    expect(Array.from(inserted.romBytes.subarray(0x60000, 0x60004))).toEqual([
      0xa0, 0x00, 0x00, 0x6b,
    ]);
    expect(Array.from(inserted.romBytes.subarray(0x65c18, 0x65c1c))).toEqual([
      0xde, 0xad, 0xbe, 0xef,
    ]);

    // Extractor auto-detects compact hook and decodes full "Black Knight" (12 chars -> 13 bytes <= 16!)
    const reextracted = extractor.extract({
      baseRomBytes,
      cv2RomBytes: inserted.romBytes,
    });
    const reById = new Map(reextracted.entries.map((e) => [e.id, e]));
    expect(reById.get('classes.bank06.1204')?.sourceText).toBe(
      'Ｓｏｌｄｉｅｒ',
    );
    expect(reById.get('classes.cv2.00cf')?.sourceText).toBe(
      'Ｂｌａｃｋ　Ｋｎｉｇｈｔ',
    );
  });

  it('extracts, re-compresses, relocates, and round-trips Mode 4 compressed menus ($A3:8000) and CV2 help ($300C20)', () => {
    const { baseRomBytes, cv2RomBytes } = makeTestRoms();
    cv2RomBytes.set(ORIGINAL_C8BC_PROLOGUE, COMPACT_LATIN_HOOK_SITE_PC);

    // Seed Mode 4 static dictionary header at $A1:D400 (PC 0x10D400)
    baseRomBytes[TO_CV2_DICT_HEADER_PC] = 0x04;
    baseRomBytes[TO_CV2_DICT_HEADER_PC + 1] = 0x03;
    cv2RomBytes[TO_CV2_DICT_HEADER_PC] = 0x04;
    cv2RomBytes[TO_CV2_DICT_HEADER_PC + 1] = 0x03;

    // Seed $A3:8000 entry 44 ("Before Playing / Start Game")
    const menu44Raw = encodeToCv2Text(
      '[10]　プレイする前に\n[10]　ゲームをはじめる[12][15]',
      { allowNewline: true },
    ).bytes;
    const menu44Blob = compressToCv2Mode4(menu44Raw);
    const origPc = 0x271e0a;
    baseRomBytes.set(menu44Blob, origPc);
    cv2RomBytes.set(menu44Blob, origPc);
    const writePtr24 = (rom: Uint8Array, ptrPc: number, targetPc: number) => {
      const bank = 0x80 | (targetPc >> 15);
      const addr = 0x8000 | (targetPc & 0x7fff);
      rom[ptrPc] = addr & 0xff;
      rom[ptrPc + 1] = (addr >> 8) & 0xff;
      rom[ptrPc + 2] = bank;
    };
    writePtr24(baseRomBytes, 0x118000 + 44 * 3, origPc);
    writePtr24(cv2RomBytes, 0x118000 + 44 * 3, origPc);

    // Seed CV2 extended class help slot 0 at $300C20 -> $39E500
    const help0Raw = encodeToCv2Text('パラディン\n聖騎士', {
      allowNewline: true,
    }).bytes;
    const help0Blob = compressToCv2Mode4(help0Raw);
    cv2RomBytes.set(help0Blob, 0x39e500);
    writePtr24(cv2RomBytes, 0x300c20, 0x39e500);

    const extractor = new ToCv2ExtractionAdapter();
    const extracted = extractor.extract({ baseRomBytes, cv2RomBytes });
    const byId = new Map(extracted.entries.map((e) => [e.id, e]));

    const menu44 = byId.get('menus.a3.0044');
    const help0 = byId.get('help_text.cv2_class.0000');
    expect(menu44).toMatchObject({
      category: 'menus',
      origin: 'vanilla',
      sourceText: '[10]　プレイする前に\n[10]　ゲームをはじめる[12][15]',
      location: { compression: 'to_cv2_mode4' },
    });
    expect(help0).toMatchObject({
      category: 'help_text',
      origin: 'mod_cv2',
      sourceText: 'パラディン\n聖騎士',
      location: { compression: 'to_cv2_mode4' },
    });

    const inserter = new ToCv2InsertionAdapter();
    const inserted = inserter.insert({
      cv2RomBytes,
      entries: [
        {
          source: menu44!,
          translatedText: '[10] Before Playing\n[10] Start Game[12][15]',
        },
        {
          source: help0!,
          translatedText: 'Paladin\nHoly Knight',
        },
      ],
    });
    expect(inserted.compressedUpdatedCount).toBe(2);

    // Verify dictionary untouched & re-extraction round-trips cleanly
    expect(inserted.romBytes[TO_CV2_DICT_DATA_PC]).toBe(0);
    const reextracted = extractor.extract({
      baseRomBytes,
      cv2RomBytes: inserted.romBytes,
    });
    const reById = new Map(reextracted.entries.map((e) => [e.id, e]));
    expect(reById.get('menus.a3.0044')?.sourceText).toBe(
      '[10]　Ｂｅｆｏｒｅ　Ｐｌａｙｉｎｇ\n[10]　Ｓｔａｒｔ　Ｇａｍｅ[12][15]',
    );
    expect(reById.get('help_text.cv2_class.0000')?.sourceText).toBe(
      'Ｐａｌａｄｉｎ\nＨｏｌｙ　Ｋｎｉｇｈｔ',
    );
  });

  it('preserves shared Mode 4 blobs referenced by unreplaced pointers while reclaiming unreferenced replaced blobs', () => {
    const { baseRomBytes, cv2RomBytes } = makeTestRoms();
    cv2RomBytes.set(ORIGINAL_C8BC_PROLOGUE, COMPACT_LATIN_HOOK_SITE_PC);
    baseRomBytes[TO_CV2_DICT_HEADER_PC] = 0x04;
    baseRomBytes[TO_CV2_DICT_HEADER_PC + 1] = 0x03;
    cv2RomBytes[TO_CV2_DICT_HEADER_PC] = 0x04;
    cv2RomBytes[TO_CV2_DICT_HEADER_PC + 1] = 0x03;

    const writePtr24 = (rom: Uint8Array, ptrPc: number, targetPc: number) => {
      const bank = 0x80 | (targetPc >> 15);
      const addr = 0x8000 | (targetPc & 0x7fff);
      rom[ptrPc] = addr & 0xff;
      rom[ptrPc + 1] = (addr >> 8) & 0xff;
      rom[ptrPc + 2] = bank;
    };

    // Two $A3:8000 pointers (44 and 45) pointing to the SAME original Japanese blob at $271E0A
    const sharedBlob = compressToCv2Mode4(
      encodeToCv2Text('共有テキスト').bytes,
    );
    baseRomBytes.set(sharedBlob, 0x271e0a);
    cv2RomBytes.set(sharedBlob, 0x271e0a);
    writePtr24(baseRomBytes, 0x118000 + 44 * 3, 0x271e0a);
    writePtr24(cv2RomBytes, 0x118000 + 44 * 3, 0x271e0a);
    writePtr24(baseRomBytes, 0x118000 + 45 * 3, 0x271e0a);
    writePtr24(cv2RomBytes, 0x118000 + 45 * 3, 0x271e0a);

    const extractor = new ToCv2ExtractionAdapter();
    const extracted = extractor.extract({ baseRomBytes, cv2RomBytes });
    const entry44 = extracted.entries.find((e) => e.id === 'menus.a3.0044')!;

    // Replace ONLY entry 44; entry 45 still references $271E0A -> must NOT reclaim or clobber $271E0A!
    const inserter = new ToCv2InsertionAdapter();
    const inserted = inserter.insert({
      cv2RomBytes,
      entries: [{ source: entry44, translatedText: 'Updated Menu' }],
    });

    const reextracted = extractor.extract({
      baseRomBytes,
      cv2RomBytes: inserted.romBytes,
    });
    const reById = new Map(reextracted.entries.map((e) => [e.id, e]));
    expect(reById.get('menus.a3.0044')?.sourceText).toBe(
      'Ｕｐｄａｔｅｄ　Ｍｅｎｕ',
    );
    expect(reById.get('menus.a3.0045')?.sourceText).toBe('共有テキスト');
  });
});
