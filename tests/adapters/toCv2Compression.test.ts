import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyIpsPatch } from '../../src/adapters/patchAdapter';
import {
  CompressionError,
  TO_CV2_DICT_DATA_PC,
  TO_CV2_DICT_HEADER_PC,
  TO_CV2_DICT_SIZE,
  compressToCv2Mode4,
  decompressToCv2Mode4,
  hasToCv2Mode4Dictionary,
} from '../../src/adapters/toCv2Compression';

function makeSyntheticDictRom(dictSeed: Uint8Array): Uint8Array {
  const rom = new Uint8Array(TO_CV2_DICT_DATA_PC + TO_CV2_DICT_SIZE + 0x1000);
  rom[TO_CV2_DICT_HEADER_PC] = 0x04;
  rom[TO_CV2_DICT_HEADER_PC + 1] = 0x03;
  rom.set(dictSeed, TO_CV2_DICT_DATA_PC);
  return rom;
}

describe('toCv2Compression (Mode 4 static-dictionary LZSS)', () => {
  it('detects valid Mode 4 dictionary headers and rejects zero-filled ROMs', () => {
    const empty = new Uint8Array(4 * 1024 * 1024);
    expect(hasToCv2Mode4Dictionary(empty)).toBe(false);

    const valid = makeSyntheticDictRom(new Uint8Array([1, 2, 3, 4]));
    expect(hasToCv2Mode4Dictionary(valid)).toBe(true);
  });

  it('compresses and decompresses payloads with dictionary matches and literals bit-exact', () => {
    const dict = new Uint8Array(TO_CV2_DICT_SIZE);
    const phrase = new TextEncoder().encode('Before Playing Start Game ');
    dict.set(phrase, 0x0123);

    const rom = makeSyntheticDictRom(dict);
    const payload = new TextEncoder().encode(
      'Before Playing Start Game -> Before Playing!',
    );

    const compressed = compressToCv2Mode4(payload, dict);
    // Dictionary matches should make compressed output smaller than raw payload
    expect(compressed.length).toBeLessThan(payload.length);

    const targetPc = TO_CV2_DICT_DATA_PC + TO_CV2_DICT_SIZE + 0x100;
    rom.set(compressed, targetPc);

    const decompressed = decompressToCv2Mode4(rom, targetPc);
    expect(decompressed.bytes).toEqual(payload);
    expect(decompressed.compressedLength).toBe(compressed.length);
  });

  it('handles payloads with no dictionary matches (literal-only) and short lengths cleanly', () => {
    const dict = new Uint8Array(TO_CV2_DICT_SIZE);
    const rom = makeSyntheticDictRom(dict);

    for (const payload of [
      new Uint8Array([0x20]),
      new Uint8Array([0x10, 0x20, 0x16, 0x11, 0x12, 0x15]),
      new Uint8Array(Array.from({ length: 19 }, (_, i) => 0x30 + i)),
    ]) {
      const compressed = compressToCv2Mode4(payload, dict);
      const targetPc = TO_CV2_DICT_DATA_PC + TO_CV2_DICT_SIZE + 0x200;
      rom.set(compressed, targetPc);
      const out = decompressToCv2Mode4(rom, targetPc);
      expect(out.bytes).toEqual(payload);
      expect(out.compressedLength).toBe(compressed.length);
    }
  });

  it('throws CompressionError on invalid dictionary header or truncated stream', () => {
    const badRom = new Uint8Array(TO_CV2_DICT_DATA_PC + TO_CV2_DICT_SIZE + 32);
    expect(() =>
      decompressToCv2Mode4(badRom, TO_CV2_DICT_DATA_PC + TO_CV2_DICT_SIZE),
    ).toThrow(CompressionError);

    const validRom = makeSyntheticDictRom(new Uint8Array([0x41, 0x42, 0x43]));
    const endPc = validRom.length - 3;
    validRom[endPc] = 0x20;
    validRom[endPc + 1] = 0x00;
    validRom[endPc + 2] = 0xff;
    expect(() => decompressToCv2Mode4(validRom, endPc)).toThrow(
      CompressionError,
    );
  });

  const realBase = path.resolve(
    'translation-project/source/original-rom/Tactics Ogre - Let Us Cling Together (J) (V1.2).sfc',
  );
  const realIps = path.resolve(
    'translation-project/source/mod/TO_CV2_v166_repacked/TO_CV2_v166.ips',
  );

  it.skipIf(!fsSync.existsSync(realBase) || !fsSync.existsSync(realIps))(
    'decompresses real ROM entry [0044] ($271E0A) and CV2 help ($39E500) and round-trips re-compression',
    async () => {
      const baseBytes = await fs.readFile(realBase);
      const ipsBytes = await fs.readFile(realIps);
      const cv2Rom = applyIpsPatch(baseBytes, ipsBytes);

      expect(hasToCv2Mode4Dictionary(cv2Rom)).toBe(true);
      const dict = cv2Rom.subarray(
        TO_CV2_DICT_DATA_PC,
        TO_CV2_DICT_DATA_PC + TO_CV2_DICT_SIZE,
      );

      // Entry [0044] = "Before Playing / Start Game" 2nd menu
      const entry44 = decompressToCv2Mode4(cv2Rom, 0x271e0a);
      expect(entry44.bytes.length).toBe(23);
      expect(entry44.bytes[0]).toBe(0x10);
      expect(entry44.bytes[entry44.bytes.length - 1]).toBe(0x15);

      // Re-compress and verify bit-exact round-trip
      const recompressed = compressToCv2Mode4(entry44.bytes, dict);
      const scratchRom = new Uint8Array(cv2Rom);
      scratchRom.set(recompressed, 0x34a400);
      const roundTripped = decompressToCv2Mode4(scratchRom, 0x34a400);
      expect(roundTripped.bytes).toEqual(entry44.bytes);

      // CV2 extended Paladin help at $39E500
      const cv2Help0 = decompressToCv2Mode4(cv2Rom, 0x39e500);
      expect(cv2Help0.bytes.length).toBe(97);
    },
  );
});
