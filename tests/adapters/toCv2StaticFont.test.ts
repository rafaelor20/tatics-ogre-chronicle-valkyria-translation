import { describe, expect, it } from 'vitest';
import {
  STATIC_FONT_CALLER_PCS,
  STATIC_FONT_ORIG_PC,
  STATIC_FONT_PTR_TABLE_PCS,
  STATIC_FONT_SHEET_BYTES,
  STATIC_LATIN_ENTRIES,
  STATIC_TILE_TABLE_PC,
  compressToCv2F9B8,
  decompressToCv2F9B8,
  decompressToCv2Mode1,
  hasStaticLatinFont,
  installStaticLatinFont,
} from '../../src/adapters/toCv2StaticFont';
import {
  decodeToCv2Bytes,
  decodeToCv2ScriptBytes,
  encodeStaticLatinToCv2Text,
} from '../../src/adapters/toCv2TextCodec';

function buildSyntheticFontRom(): Uint8Array {
  const rom = new Uint8Array(4 * 1024 * 1024);

  // Set up two $DA:8865 code callers (a2 65 88 a9 da) and two DMA descriptor pointers (65 88 da)
  for (const callerPc of STATIC_FONT_CALLER_PCS) {
    rom[callerPc] = 0xa2;
    rom[callerPc + 1] = 0x65;
    rom[callerPc + 2] = 0x88;
    rom[callerPc + 3] = 0xa9;
    rom[callerPc + 4] = 0xda;
  }
  for (const ptrPc of STATIC_FONT_PTR_TABLE_PCS) {
    rom[ptrPc] = 0x65;
    rom[ptrPc + 1] = 0x88;
    rom[ptrPc + 2] = 0xda;
  }

  // Build synthetic $81:D6EB tile table for codes 0x20..0xDB
  // Assign distinct tiles in 0x2A0..0x3DF for 0x21..0xAF so >= 140 freeable tiles exist
  let nextTile = 0x2a1;
  for (let code = 0x20; code <= 0xdb; code += 1) {
    const pc = STATIC_TILE_TABLE_PC + (code - 0x20) * 4;
    let t0 = 0x03ee;
    let t1 = 0x03ee;
    if (code === 0x20) {
      t0 = 0x03ee;
      t1 = 0x03ee;
    } else if (code === 0x4e) {
      t0 = 0x22a0;
      t1 = 0x22b0;
    } else if (code >= 0xc1 && code <= 0xdb) {
      t0 = 0x2240 + (code - 0xc1);
      t1 = 0x2250 + (code - 0xc1);
    } else if (nextTile + 1 < 0x3e0) {
      t0 = 0x2000 | nextTile;
      t1 = 0x2000 | (nextTile + 1);
      nextTile += 2;
    }
    rom[pc] = t0 & 0xff;
    rom[pc + 1] = (t0 >> 8) & 0xff;
    rom[pc + 2] = t1 & 0xff;
    rom[pc + 3] = (t1 >> 8) & 0xff;
  }

  // Put compressed static font sheet (0x1600 bytes) at $DA:8865 (PC 0x2D0865)
  const rawSheet = new Uint8Array(STATIC_FONT_SHEET_BYTES);
  for (let i = 0; i < rawSheet.length; i += 1) {
    rawSheet[i] = (i * 17) & 0xff;
  }
  const compressedSheet = compressToCv2F9B8(rawSheet);
  rom.set(compressedSheet, STATIC_FONT_ORIG_PC);

  // Put Mode 1 font dictionary at $A4:EFED (PC 0x126FED): mode=1, lenBits=4, outLen=32
  const dictPc = 0x126fed;
  rom[dictPc] = 0x01;
  rom[dictPc + 1] = 0x04;
  rom[dictPc + 2] = 32;
  rom[dictPc + 3] = 0;

  // Put Mode 1 literal glyphs for indices 0x00..0x5A at $B2:8000 (PC 0x190000) and pointers at $A3:C1B5 (PC 0x11C1B5)
  const ptrBase = 0x11c1b5;
  let glyphPc = 0x190000;
  for (let idx = 0; idx <= 0x5a; idx += 1) {
    const bank = 0x80 | (glyphPc >> 15);
    const addr = 0x8000 | (glyphPc & 0x7fff);
    rom[ptrBase + idx * 3] = addr & 0xff;
    rom[ptrBase + idx * 3 + 1] = (addr >> 8) & 0xff;
    rom[ptrBase + idx * 3 + 2] = bank;

    // 32 literal bytes = 4 groups of (0xFF flag byte + 8 literal bytes) = 36 bytes
    for (let g = 0; g < 4; g += 1) {
      rom[glyphPc] = 0xff;
      glyphPc += 1;
      for (let b = 0; b < 8; b += 1) {
        rom[glyphPc] = (idx ^ (g * 31 + b)) & 0xff;
        glyphPc += 1;
      }
    }
  }

  return rom;
}

describe('toCv2StaticFont', () => {
  it('round-trips $81:F9B8 LZSS compression across zeros, repeats, and literals', () => {
    const input = new Uint8Array(2048);
    // Zero run
    input.fill(0x00, 0, 120);
    // Repeating tile pattern
    for (let i = 120; i < 600; i += 1) {
      input[i] = (i % 13) * 19;
    }
    // Pseudo-random literals
    let seed = 0x1234;
    for (let i = 600; i < input.length; i += 1) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      input[i] = (seed >> 16) & 0xff;
    }

    const compressed = compressToCv2F9B8(input);
    expect(compressed.length).toBeLessThan(input.length);
    const { bytes, compressedLength } = decompressToCv2F9B8(compressed, 0);
    expect(compressedLength).toBe(compressed.length);
    expect(bytes).toEqual(input);
  });

  it('decompresses Mode 1 32-byte glyphs cleanly', () => {
    const rom = buildSyntheticFontRom();
    const glyphA = decompressToCv2Mode1(rom, 0x190000 + 0x27 * 36, 0x126fed);
    expect(glyphA.length).toBe(32);
    expect(glyphA[0]).toBe(0x27 ^ 0);
    expect(glyphA[31]).toBe(0x27 ^ (3 * 31 + 7));
  });

  it('installs static 1-byte English VRAM font without colliding with kept tiles', () => {
    const rom = buildSyntheticFontRom();
    expect(hasStaticLatinFont(rom)).toBe(false);

    const installed = installStaticLatinFont(rom, 0x34a400, 0x34ffff);
    expect(installed).not.toBeNull();
    expect(installed?.glyphCount).toBe(STATIC_LATIN_ENTRIES.length);
    expect(hasStaticLatinFont(rom)).toBe(true);

    // Verify all 70 entries point to unique non-overlapping tiles in 0x2A0..0x3DF
    const usedTiles = new Set<number>();
    for (const entry of STATIC_LATIN_ENTRIES) {
      const pc = STATIC_TILE_TABLE_PC + (entry.singleByte - 0x20) * 4;
      const t0 = (rom[pc] ?? 0) | ((rom[pc + 1] ?? 0) << 8);
      const t1 = (rom[pc + 2] ?? 0) | ((rom[pc + 3] ?? 0) << 8);
      expect(t0 & 0x2000).toBe(0x2000);
      expect(t1 & 0x2000).toBe(0x2000);
      usedTiles.add(t0 & 0x03ff);
      usedTiles.add(t1 & 0x03ff);
    }
    expect(usedTiles.size).toBe(STATIC_LATIN_ENTRIES.length * 2);

    // Verify kept 0x4E (の) tile was NOT overwritten
    expect(usedTiles.has(0x2a0)).toBe(false);
    expect(usedTiles.has(0x2b0)).toBe(false);

    // Verify the relocated compressed font decompresses cleanly to 0x1600 bytes
    const decomp = decompressToCv2F9B8(rom, installed!.targetPc);
    expect(decomp.bytes.length).toBe(STATIC_FONT_SHEET_BYTES);
    expect(decomp.compressedLength).toBe(installed!.compressedBytes);
  });

  it('encodes all ASCII letters, digits, and punctuation (including period) as 1 byte with zero nulls', () => {
    const sample = 'Tower Shield: +10% (Cure Leaf.)';
    const encoded = encodeStaticLatinToCv2Text(sample);
    expect(encoded.unknownChars).toEqual([]);
    expect(encoded.bytes.length).toBe(sample.length);
    expect(encoded.bytes.includes(0x00)).toBe(false);

    const decoded = decodeToCv2Bytes(encoded.bytes, {
      decodeStaticLatin: true,
    });
    expect(decoded).toBe(
      'Ｔｏｗｅｒ　Ｓｈｉｅｌｄ：　＋１０％　（Ｃｕｒｅ　Ｌｅａｆ．）',
    );

    const scriptSample = '[10] Hello, world!\nNext line.[12][15]';
    const scriptEnc = encodeStaticLatinToCv2Text(scriptSample, {
      allowNewline: true,
    });
    expect(scriptEnc.unknownChars).toEqual([]);
    expect(
      decodeToCv2ScriptBytes(scriptEnc.bytes, { decodeStaticLatin: true }),
    ).toBe('[10]　Ｈｅｌｌｏ，　ｗｏｒｌｄ！\nＮｅｘｔ　ｌｉｎｅ．[12][15]');
  });
});
