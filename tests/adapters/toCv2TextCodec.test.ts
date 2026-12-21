import { describe, expect, it } from 'vitest';
import {
  decodeToCv2Bytes,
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
});
