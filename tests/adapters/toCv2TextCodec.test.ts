import { describe, expect, it } from 'vitest';
import {
  COMPACT_LATIN_TABLE,
  decodeToCv2Bytes,
  decodeToCv2ScriptBytes,
  encodeCompactLocalizedToCv2Text,
  encodeLocalizedToCv2Text,
  encodeToCv2Text,
  extractControlCodes,
} from '../../src/adapters/toCv2TextCodec';

describe('toCv2TextCodec', () => {
  it('decodes and re-encodes Japanese katakana, kanji, full-width Latin, and digits losslessly', () => {
    // パラディン = A1 B9 97 73 C0
    const paladinBytes = new Uint8Array([0xa1, 0xb9, 0x97, 0x73, 0xc0]);
    expect(decodeToCv2Bytes(paladinBytes)).toBe('パラディン');
    expect(encodeToCv2Text('パラディン')).toEqual({
      bytes: paladinBytes,
      unknownChars: [],
    });

    // 『風』のカード = D6 03 71 D7 4E 7B C4 99
    const windCardBytes = new Uint8Array([
      0xd6, 0x03, 0x71, 0xd7, 0x4e, 0x7b, 0xc4, 0x99,
    ]);
    expect(decodeToCv2Bytes(windCardBytes)).toBe('『風』のカード');
    expect(encodeToCv2Text('『風』のカード')).toEqual({
      bytes: windCardBytes,
      unknownChars: [],
    });

    // Full-width Latin: ＡＢ = 01 27 01 28
    const latinBytes = new Uint8Array([0x01, 0x27, 0x01, 0x28]);
    expect(decodeToCv2Bytes(latinBytes)).toBe('ＡＢ');
    expect(encodeToCv2Text('ＡＢ')).toEqual({
      bytes: latinBytes,
      unknownChars: [],
    });
  });

  it('preserves named control codes and unknown hex tokens on round-trip', () => {
    const bytes = new Uint8Array([
      0x18,
      0x0d, // [VAR:PROTAGONIST]
      0x4e, // の
      0x18,
      0x0e, // [VAR:ORDER]
      0x01,
      0x13, // [ICON:HEART]
      0xfe, // unknown raw byte -> [FE]
    ]);

    const decoded = decodeToCv2Bytes(bytes);
    expect(decoded).toBe('[VAR:PROTAGONIST]の[VAR:ORDER][ICON:HEART][FE]');
    expect(extractControlCodes(decoded)).toEqual([
      '[VAR:PROTAGONIST]',
      '[VAR:ORDER]',
      '[ICON:HEART]',
      '[FE]',
    ]);

    const reencoded = encodeToCv2Text(decoded);
    expect(reencoded.unknownChars).toEqual([]);
    expect(reencoded.bytes).toEqual(bytes);
  });

  it('reports unmapped characters cleanly when encoding unsupported Unicode text', () => {
    const encoded = encodeToCv2Text('パラディン€');
    expect(encoded.unknownChars).toEqual(['€']);
    expect(encoded.bytes).toEqual(
      new Uint8Array([0xa1, 0xb9, 0x97, 0x73, 0xc0]),
    );
  });

  it('encodes English text compactly with 20 safe <0xF0 single-byte Latin slots (0xDC..0xEF) and decodes back cleanly', () => {
    expect(COMPACT_LATIN_TABLE).toHaveLength(20);
    // All compact Latin codes MUST be strictly < 0xF0 so recursive Bank $06 expansion (0xF0..0xFF) never collides!
    for (const slot of COMPACT_LATIN_TABLE) {
      expect(slot.singleByte).toBeGreaterThanOrEqual(0xdc);
      expect(slot.singleByte).toBeLessThan(0xf0);
    }

    const compact = encodeCompactLocalizedToCv2Text('Soldier');
    expect(compact.unknownChars).toEqual([]);
    // S, o, l, d, i, e, r are all in the top-20 <0xF0 compact slots -> 7 bytes!
    expect(compact.bytes.length).toBe(7);
    expect(decodeToCv2Bytes(compact.bytes, { decodeCompactLatin: true })).toBe(
      'Ｓｏｌｄｉｅｒ',
    );

    const mixed = encodeCompactLocalizedToCv2Text('Wizard');
    // W(2B) + i(1) + z(2B) + a(1) + r(1) + d(1) = 8 bytes
    expect(mixed.bytes.length).toBe(8);
    expect(decodeToCv2Bytes(mixed.bytes, { decodeCompactLatin: true })).toBe(
      'Ｗｉｚａｒｄ',
    );
  });

  it('decodes and encodes compressed script bytes with 0x16 newlines, control arities, and Bank $06 0xF0..0xFF word expansion', () => {
    // [10] <full-width space> 'はい' 0x16(newline) [11] <full-width space> [F6:FE -> bank06 word 1790 'いいえ'] [12] [15]
    const scriptBytes = new Uint8Array([
      0x10, 0x20, 0x4f, 0x24, 0x16, 0x11, 0x20, 0xf6, 0xfe, 0x12, 0x15,
    ]);
    const decoded = decodeToCv2ScriptBytes(scriptBytes, {
      resolveBank06Word: (idx) => (idx === 0x06fe ? 'いいえ' : undefined),
    });
    expect(decoded).toBe('[10]　はい\n[11]　いいえ[12][15]');
    expect(extractControlCodes(decoded)).toEqual([
      '[10]',
      '[11]',
      '[12]',
      '[15]',
    ]);

    const encodedEn = encodeLocalizedToCv2Text('[10] Yes\n[11] No[12][15]', {
      allowNewline: true,
    });
    expect(encodedEn.unknownChars).toEqual([]);
    expect(Array.from(encodedEn.bytes)).toContain(0x16);
    expect(decodeToCv2ScriptBytes(encodedEn.bytes)).toBe(
      '[10]　Ｙｅｓ\n[11]　Ｎｏ[12][15]',
    );
  });
});
