export class CompressionError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'CompressionError';
    this.code = code;
  }
}

// Verified Tactics Ogre (J) v1.2 / TO_CV2 v1.66 Mode 4 static dictionary at $A1:D400 (PC 0x10D400)
// Header bytes: [0x04 (mode 4), 0x03 (length bit count -> lengths 3..10, 13-bit dict offset 0..8191)]
export const TO_CV2_DICT_HEADER_PC = 0x10d400;
export const TO_CV2_DICT_DATA_PC = 0x10d402;
export const TO_CV2_DICT_SIZE = 0x2000;
export const TO_CV2_MODE4_ID = 0x04;
export const TO_CV2_DEFAULT_LEN_BITS = 0x03;

export interface Mode4DecompressResult {
  readonly bytes: Uint8Array;
  readonly compressedLength: number;
}

export function hasToCv2Mode4Dictionary(
  rom: Uint8Array,
  dictHeaderPc = TO_CV2_DICT_HEADER_PC,
): boolean {
  if (dictHeaderPc + 2 + TO_CV2_DICT_SIZE > rom.length) {
    return false;
  }
  const mode = rom[dictHeaderPc];
  const lenBits = rom[dictHeaderPc + 1];
  return (
    mode === TO_CV2_MODE4_ID &&
    lenBits !== undefined &&
    lenBits >= 1 &&
    lenBits <= 6
  );
}

/**
 * Exact implementation of the 65816 Mode 4 decompressor at $81:F79F -> $81:F860.
 *
 * Stream format:
 * - uint16 LE uncompressedLength
 * - Repeating groups of 1 flag byte (MSB-first, up to 8 items):
 *   - bit 1: literal byte copied from compressed stream
 *   - bit 0: 2-byte static dictionary reference (b0, b1):
 *       length = (b0 >> (8 - lenBits)) + 3
 *       offset = ((b0 & (0xFF >> lenBits)) << 8) | b1
 *       copies `length` bytes from `dictionary[offset .. offset + length]`
 */
export function decompressToCv2Mode4(
  rom: Uint8Array,
  pcOffset: number,
  dictHeaderPc = TO_CV2_DICT_HEADER_PC,
): Mode4DecompressResult {
  if (!hasToCv2Mode4Dictionary(rom, dictHeaderPc)) {
    throw new CompressionError(
      'INVALID_DICTIONARY_HEADER',
      `Missing or invalid Mode 4 dictionary header at 0x${dictHeaderPc.toString(16)}.`,
    );
  }
  if (pcOffset < 0 || pcOffset + 2 > rom.length) {
    throw new CompressionError(
      'OFFSET_OUT_OF_BOUNDS',
      `Mode 4 stream offset 0x${pcOffset.toString(16)} is out of ROM bounds.`,
    );
  }

  const lenBits = rom[dictHeaderPc + 1] ?? TO_CV2_DEFAULT_LEN_BITS;
  const offMask = 0xff >> lenBits;
  const lenShift = 8 - lenBits;
  const dictBase = dictHeaderPc + 2;
  const dictSize = (offMask + 1) << 8;

  const uncompressedLength =
    (rom[pcOffset] ?? 0) | ((rom[pcOffset + 1] ?? 0) << 8);
  if (uncompressedLength === 0) {
    return { bytes: new Uint8Array(0), compressedLength: 2 };
  }
  if (uncompressedLength > 16384) {
    throw new CompressionError(
      'UNREASONABLE_UNCOMPRESSED_LENGTH',
      `Mode 4 stream at 0x${pcOffset.toString(16)} declared uncompressed length ${uncompressedLength}.`,
    );
  }

  const out = new Uint8Array(uncompressedLength);
  let outPos = 0;
  let src = pcOffset + 2;

  while (outPos < uncompressedLength) {
    if (src >= rom.length) {
      throw new CompressionError(
        'TRUNCATED_STREAM',
        `Mode 4 stream at 0x${pcOffset.toString(16)} truncated before flag byte.`,
      );
    }
    const flags = rom[src] ?? 0;
    src += 1;

    for (let bit = 0; bit < 8 && outPos < uncompressedLength; bit += 1) {
      if ((flags & (0x80 >> bit)) !== 0) {
        // Bit 1: literal byte
        if (src >= rom.length) {
          throw new CompressionError(
            'TRUNCATED_STREAM',
            `Mode 4 stream at 0x${pcOffset.toString(16)} truncated on literal byte.`,
          );
        }
        out[outPos] = rom[src] ?? 0;
        src += 1;
        outPos += 1;
      } else {
        // Bit 0: 2-byte static dictionary reference
        if (src + 1 >= rom.length) {
          throw new CompressionError(
            'TRUNCATED_STREAM',
            `Mode 4 stream at 0x${pcOffset.toString(16)} truncated on dictionary reference.`,
          );
        }
        const b0 = rom[src] ?? 0;
        const b1 = rom[src + 1] ?? 0;
        src += 2;

        const length = (b0 >> lenShift) + 3;
        const dictOff = ((b0 & offMask) << 8) | b1;

        if (outPos + length > uncompressedLength) {
          throw new CompressionError(
            'OUTPUT_LENGTH_OVERFLOW',
            `Mode 4 dictionary copy at 0x${pcOffset.toString(16)} overflows declared length ${uncompressedLength}.`,
          );
        }
        if (
          dictOff + length > dictSize ||
          dictBase + dictOff + length > rom.length
        ) {
          throw new CompressionError(
            'DICTIONARY_OUT_OF_BOUNDS',
            `Mode 4 dictionary reference 0x${dictOff.toString(16)} (+${length}) exceeds dictionary bounds.`,
          );
        }
        for (let k = 0; k < length; k += 1) {
          out[outPos + k] = rom[dictBase + dictOff + k] ?? 0;
        }
        outPos += length;
      }
    }
  }

  return {
    bytes: out,
    compressedLength: src - pcOffset,
  };
}

export interface Mode4DictionaryIndex {
  readonly dictionary: Uint8Array;
  readonly lenBits: number;
  readonly maxMatchLen: number;
  readonly trigramPositions: Map<number, number[]>;
}

export function buildMode4DictionaryIndex(
  dictionary: Uint8Array,
  lenBits = TO_CV2_DEFAULT_LEN_BITS,
): Mode4DictionaryIndex {
  const maxOffset = ((0xff >> lenBits) + 1) << 8;
  const usableDict =
    dictionary.length > maxOffset
      ? dictionary.subarray(0, maxOffset)
      : dictionary;
  const maxMatchLen = (1 << lenBits) + 2;
  const trigramPositions = new Map<number, number[]>();

  for (let i = 0; i + 3 <= usableDict.length; i += 1) {
    const key =
      ((usableDict[i] ?? 0) << 16) |
      ((usableDict[i + 1] ?? 0) << 8) |
      (usableDict[i + 2] ?? 0);
    const list = trigramPositions.get(key);
    if (list) {
      if (list.length < 32) {
        list.push(i);
      }
    } else {
      trigramPositions.set(key, [i]);
    }
  }

  return {
    dictionary: usableDict,
    lenBits,
    maxMatchLen,
    trigramPositions,
  };
}

/**
 * Compresses an arbitrary payload into Tactics Ogre Mode 4 static-dictionary LZSS format.
 * Compatible with the native 65816 decompressor at $81:F860.
 */
export function compressToCv2Mode4(
  payload: Uint8Array,
  dictionaryOrIndex?: Uint8Array | Mode4DictionaryIndex,
  lenBits = TO_CV2_DEFAULT_LEN_BITS,
): Uint8Array {
  if (payload.length > 0xffff) {
    throw new CompressionError(
      'PAYLOAD_TOO_LARGE',
      `Mode 4 payload length ${payload.length} exceeds 16-bit header maximum (65535).`,
    );
  }

  const index: Mode4DictionaryIndex | null =
    dictionaryOrIndex === undefined
      ? null
      : dictionaryOrIndex instanceof Uint8Array
        ? buildMode4DictionaryIndex(dictionaryOrIndex, lenBits)
        : dictionaryOrIndex;

  const effectiveLenBits = index?.lenBits ?? lenBits;
  const lenShift = 8 - effectiveLenBits;
  const offMask = 0xff >> effectiveLenBits;
  const maxMatchLen = index?.maxMatchLen ?? (1 << effectiveLenBits) + 2;

  const out: number[] = [payload.length & 0xff, (payload.length >> 8) & 0xff];

  let pos = 0;
  while (pos < payload.length) {
    const flagIndex = out.length;
    out.push(0x00);
    let flags = 0;

    for (let bit = 0; bit < 8 && pos < payload.length; bit += 1) {
      let bestLen = 0;
      let bestOff = 0;

      if (index && pos + 3 <= payload.length) {
        const key =
          ((payload[pos] ?? 0) << 16) |
          ((payload[pos + 1] ?? 0) << 8) |
          (payload[pos + 2] ?? 0);
        const candidates = index.trigramPositions.get(key);
        if (candidates) {
          const limit = Math.min(maxMatchLen, payload.length - pos);
          for (const candOff of candidates) {
            if (candOff + 3 > index.dictionary.length) continue;
            let len = 3;
            while (
              len < limit &&
              candOff + len < index.dictionary.length &&
              index.dictionary[candOff + len] === payload[pos + len]
            ) {
              len += 1;
            }
            if (len > bestLen) {
              bestLen = len;
              bestOff = candOff;
              if (bestLen === limit) break;
            }
          }
        }
      }

      if (bestLen >= 3) {
        // Bit 0: dictionary reference
        const b0 =
          (((bestLen - 3) << lenShift) | ((bestOff >> 8) & offMask)) & 0xff;
        const b1 = bestOff & 0xff;
        out.push(b0, b1);
        pos += bestLen;
      } else {
        // Bit 1: literal byte
        flags |= 0x80 >> bit;
        out.push(payload[pos] ?? 0);
        pos += 1;
      }
    }

    out[flagIndex] = flags;
  }

  return new Uint8Array(out);
}
