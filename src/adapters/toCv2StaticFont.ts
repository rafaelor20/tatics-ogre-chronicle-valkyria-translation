export interface StaticLatinEntry {
  readonly singleByte: number;
  readonly sourceGlyphIndex: number; // Index in $A3:C1B5 (i.e. $01xx - $0100)
  readonly fullWidthChar: string;
}

// Verified ROM locations in Tactics Ogre (J) v1.2 + TO_CV2 v1.66
export const STATIC_TILE_TABLE_PC = 0x00d6eb; // $81:D6EB (4 bytes/code for 0x20..0xDB)
export const STATIC_FONT_ORIG_PC = 0x2d0865; // $DA:8865 (compressed 0x1600-byte static 2bpp font -> VRAM $6500, tiles 0x2A0..0x3FF)
export const STATIC_FONT_BASE_TILE = 0x2a0;
export const STATIC_FONT_SHEET_BYTES = 0x1600; // 352 2bpp tiles (16 bytes each)
export const FONT_PTR_TABLE_PC = 0x11c1b5; // $A3:C1B5 (24-bit pointers to Mode 1 32-byte 8x16 glyphs)
export const FONT_MODE1_DICT_PC = 0x126fed; // $A4:EFED (Mode 1 font dictionary: 01 04 20 00 ...)

// All four ROM references that load $DA:8865 into VRAM $6500:
// - Two code callers (LDX #$8865; LDA #$DA -> a2 65 88 a9 da)
// - Two 24-bit DMA descriptor table pointers ($9B:9C52 & $9B:9C6D -> 65 88 da)
export const STATIC_FONT_CALLER_PCS: readonly number[] = [0x0db77b, 0x0f4e76];
export const STATIC_FONT_PTR_TABLE_PCS: readonly number[] = [
  0x0d9c52, 0x0d9c6d,
];

const ORIGINAL_DA8865_CALL = new Uint8Array([0xa2, 0x65, 0x88, 0xa9, 0xda]);
const ORIGINAL_DA8865_PTR = new Uint8Array([0x65, 0x88, 0xda]);

// 70 safe 1-byte codes in 0x21..0x67 (skipping 0x4E = の, strictly < 0xB0 so zero special
// handling in $81:C8E0 and strictly < 0xF0 so zero collision with Bank $06 word refs 0xF0..0xFF).
const STATIC_LATIN_SPECS: ReadonlyArray<{
  readonly sourceGlyphIndex: number;
  readonly fullWidthChar: string;
}> = [
  // A..Z ($0127..$0140)
  ...Array.from({ length: 26 }, (_, i) => ({
    sourceGlyphIndex: 0x27 + i,
    fullWidthChar: String.fromCharCode(0xff21 + i),
  })),
  // a..z ($0141..$015A)
  ...Array.from({ length: 26 }, (_, i) => ({
    sourceGlyphIndex: 0x41 + i,
    fullWidthChar: String.fromCharCode(0xff41 + i),
  })),
  // Punctuation & symbols ($0100..$011C) — notably '.' ($0100) becomes 1 byte with NO 0x00 byte!
  { sourceGlyphIndex: 0x00, fullWidthChar: '．' },
  { sourceGlyphIndex: 0x01, fullWidthChar: '，' },
  { sourceGlyphIndex: 0x02, fullWidthChar: '・' },
  { sourceGlyphIndex: 0x03, fullWidthChar: '：' },
  { sourceGlyphIndex: 0x04, fullWidthChar: '；' },
  { sourceGlyphIndex: 0x05, fullWidthChar: '？' },
  { sourceGlyphIndex: 0x06, fullWidthChar: '！' },
  { sourceGlyphIndex: 0x07, fullWidthChar: '＿' },
  { sourceGlyphIndex: 0x08, fullWidthChar: '％' },
  { sourceGlyphIndex: 0x09, fullWidthChar: '―' },
  { sourceGlyphIndex: 0x0a, fullWidthChar: '～' },
  { sourceGlyphIndex: 0x0c, fullWidthChar: '…' },
  { sourceGlyphIndex: 0x14, fullWidthChar: '＋' },
  { sourceGlyphIndex: 0x15, fullWidthChar: '－' },
  { sourceGlyphIndex: 0x17, fullWidthChar: '×' },
  { sourceGlyphIndex: 0x19, fullWidthChar: '＝' },
  { sourceGlyphIndex: 0x1b, fullWidthChar: '（' },
  { sourceGlyphIndex: 0x1c, fullWidthChar: '）' },
];

export const STATIC_LATIN_ENTRIES: readonly StaticLatinEntry[] = (() => {
  const entries: StaticLatinEntry[] = [];
  let code = 0x21;
  for (const spec of STATIC_LATIN_SPECS) {
    if (code === 0x4e) {
      code += 1; // Keep 0x4E ('の') untouched
    }
    entries.push({
      singleByte: code,
      sourceGlyphIndex: spec.sourceGlyphIndex,
      fullWidthChar: spec.fullWidthChar,
    });
    code += 1;
  }
  return entries;
})();

export interface F9B8DecompressResult {
  readonly bytes: Uint8Array;
  readonly compressedLength: number;
}

/**
 * Exact implementation of the 65816 LZSS decompressor at $81:F9B8.
 */
export function decompressToCv2F9B8(
  rom: Uint8Array,
  pcOffset: number,
): F9B8DecompressResult {
  if (pcOffset < 0 || pcOffset + 2 > rom.length) {
    throw new Error(
      `F9B8 stream offset 0x${pcOffset.toString(16)} out of ROM bounds.`,
    );
  }
  const outLen = (rom[pcOffset] ?? 0) | ((rom[pcOffset + 1] ?? 0) << 8);
  const out = new Uint8Array(outLen);
  let outPos = 0;
  let p = pcOffset + 2;

  while (outPos < outLen) {
    if (p >= rom.length) {
      throw new Error(
        `F9B8 stream at 0x${pcOffset.toString(16)} truncated at byte ${outPos}/${outLen}.`,
      );
    }
    const cmd = rom[p] ?? 0;
    if ((cmd & 0x80) !== 0) {
      const length = ((cmd & 0x78) >> 3) + 3;
      const b1 = rom[p + 1] ?? 0;
      const dist = (((cmd & 0x07) << 8) | b1) + 1;
      p += 2;
      for (let i = 0; i < length && outPos < outLen; i += 1) {
        out[outPos] = out[outPos - dist] ?? 0;
        outPos += 1;
      }
    } else if (cmd === 0x00) {
      p = ((p >> 15) + 1) << 15;
    } else if ((cmd & 0x40) !== 0) {
      const length = (cmd & 0x3f) + 1;
      p += 1;
      for (let i = 0; i < length && outPos < outLen; i += 1) {
        out[outPos] = rom[p] ?? 0;
        p += 1;
        outPos += 1;
      }
    } else if ((cmd & 0x20) !== 0) {
      const length = (cmd & 0x1f) + 2;
      p += 1;
      for (let i = 0; i < length && outPos < outLen; i += 1) {
        out[outPos] = 0x00;
        outPos += 1;
      }
    } else {
      const b1 = rom[p + 1] ?? 0;
      const b2 = rom[p + 2] ?? 0;
      p += 3;
      const length = ((cmd & 0x0f) | ((b1 & 0xc0) >> 2)) + 4;
      const dist = (((b1 & 0x3f) << 8) | b2) + 1;
      for (let i = 0; i < length && outPos < outLen; i += 1) {
        out[outPos] = out[outPos - dist] ?? 0;
        outPos += 1;
      }
    }
  }

  return {
    bytes: out,
    compressedLength: p - pcOffset,
  };
}

/**
 * Lossless compressor compatible with the native 65816 $81:F9B8 LZSS decompressor.
 * Produces compact streams (~3.4-4.0 KiB for the 5.6 KiB static font sheet)
 * using zero-fills, 2-byte short backreferences (dist <= 2048, len 3..18), and literal runs.
 */
export function compressToCv2F9B8(payload: Uint8Array): Uint8Array {
  const out: number[] = [payload.length & 0xff, (payload.length >> 8) & 0xff];
  const literalBuf: number[] = [];

  const flushLiterals = () => {
    let offset = 0;
    while (offset < literalBuf.length) {
      const chunkLen = Math.min(64, literalBuf.length - offset);
      out.push(0x40 | (chunkLen - 1));
      for (let i = 0; i < chunkLen; i += 1) {
        out.push(literalBuf[offset + i] ?? 0);
      }
      offset += chunkLen;
    }
    literalBuf.length = 0;
  };

  let pos = 0;
  while (pos < payload.length) {
    // 1. Check zero run (2..33 bytes -> 1-byte command 0x20..0x3F)
    let zeroLen = 0;
    while (
      pos + zeroLen < payload.length &&
      zeroLen < 33 &&
      payload[pos + zeroLen] === 0x00
    ) {
      zeroLen += 1;
    }

    // 2. Check short backreference (3..18 bytes, dist 1..2048 -> 2-byte command 0x80..0xFF)
    let bestLen = 0;
    let bestDist = 0;
    const windowStart = Math.max(0, pos - 2048);
    const maxLen = Math.min(18, payload.length - pos);
    if (maxLen >= 3) {
      const b0 = payload[pos] ?? 0;
      const b1 = payload[pos + 1] ?? 0;
      const b2 = payload[pos + 2] ?? 0;
      for (let cand = pos - 1; cand >= windowStart; cand -= 1) {
        if (
          payload[cand] === b0 &&
          payload[cand + 1] === b1 &&
          payload[cand + 2] === b2
        ) {
          let len = 3;
          while (len < maxLen && payload[cand + len] === payload[pos + len]) {
            len += 1;
          }
          if (len > bestLen) {
            bestLen = len;
            bestDist = pos - cand;
            if (bestLen === maxLen) break;
          }
        }
      }
    }

    if (zeroLen >= 2 && zeroLen >= bestLen) {
      flushLiterals();
      out.push(0x20 | (zeroLen - 2));
      pos += zeroLen;
    } else if (bestLen >= 3) {
      flushLiterals();
      const d = bestDist - 1;
      const cmd = 0x80 | (((bestLen - 3) & 0x0f) << 3) | ((d >> 8) & 0x07);
      out.push(cmd, d & 0xff);
      pos += bestLen;
    } else {
      literalBuf.push(payload[pos] ?? 0);
      pos += 1;
      if (literalBuf.length === 64) {
        flushLiterals();
      }
    }
  }

  flushLiterals();
  return new Uint8Array(out);
}

/**
 * Exact implementation of the 65816 Mode 1 decompressor ($81:F87D) used for
 * 32-byte 8x16 2bpp glyphs at $A3:C1B5 with dictionary $A4:EFED.
 */
export function decompressToCv2Mode1(
  rom: Uint8Array,
  startPc: number,
  dictHeaderPc = FONT_MODE1_DICT_PC,
): Uint8Array {
  if (dictHeaderPc + 4 > rom.length || rom[dictHeaderPc] !== 0x01) {
    throw new Error(
      `Invalid Mode 1 dictionary header at 0x${dictHeaderPc.toString(16)}.`,
    );
  }
  const lenBits = rom[dictHeaderPc + 1] ?? 4;
  const outLen =
    (rom[dictHeaderPc + 2] ?? 0) | ((rom[dictHeaderPc + 3] ?? 0) << 8);
  const dictBase = dictHeaderPc + 4;
  const lenShift = 8 - lenBits;
  const offMask = 0xff >> lenBits;

  const out = new Uint8Array(outLen);
  let outPos = 0;
  let src = startPc;

  while (outPos < outLen) {
    const flags = rom[src] ?? 0;
    src += 1;
    for (let bit = 0; bit < 8 && outPos < outLen; bit += 1) {
      if ((flags & (0x80 >> bit)) !== 0) {
        out[outPos] = rom[src] ?? 0;
        src += 1;
        outPos += 1;
      } else {
        const b0 = rom[src] ?? 0;
        const b1 = rom[src + 1] ?? 0;
        src += 2;
        const length = (b0 >> lenShift) + 3;
        const dictOff = ((b0 & offMask) << 8) | b1;
        for (let k = 0; k < length && outPos < outLen; k += 1) {
          out[outPos] = rom[dictBase + dictOff + k] ?? 0;
          outPos += 1;
        }
      }
    }
  }

  return out;
}

function readLoromPtr24(rom: Uint8Array, ptrPc: number): number | null {
  if (ptrPc < 0 || ptrPc + 3 > rom.length) return null;
  const addr = (rom[ptrPc] ?? 0) | ((rom[ptrPc + 1] ?? 0) << 8);
  const bank = rom[ptrPc + 2] ?? 0;
  if (bank < 0x80 || addr < 0x8000) return null;
  const pc = ((bank & 0x7f) << 15) | (addr & 0x7fff);
  return pc < rom.length ? pc : null;
}

function matchesBytes(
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

function readFontCallerTargetPc(
  rom: Uint8Array,
  callerPc: number,
): number | null {
  if (callerPc + 5 > rom.length) return null;
  if (rom[callerPc] !== 0xa2 || rom[callerPc + 3] !== 0xa9) return null;
  const addr = (rom[callerPc + 1] ?? 0) | ((rom[callerPc + 2] ?? 0) << 8);
  const bank = rom[callerPc + 4] ?? 0;
  if (bank < 0x80 || addr < 0x8000) return null;
  const pc = ((bank & 0x7f) << 15) | (addr & 0x7fff);
  return pc < rom.length ? pc : null;
}

/**
 * Returns true if the ROM already has the static 1-byte English VRAM font installed
 * (all four $DA:8865 loaders redirected to the patched font sheet).
 */
export function hasStaticLatinFont(rom: Uint8Array): boolean {
  const targets: number[] = [];
  for (const pc of STATIC_FONT_CALLER_PCS) {
    const t = readFontCallerTargetPc(rom, pc);
    if (t === null) return false;
    targets.push(t);
  }
  for (const pc of STATIC_FONT_PTR_TABLE_PCS) {
    const t = readLoromPtr24(rom, pc);
    if (t === null) return false;
    targets.push(t);
  }
  const target0 = targets[0]!;
  if (target0 === STATIC_FONT_ORIG_PC || !targets.every((t) => t === target0)) {
    return false;
  }
  // Verify the relocated block has the expected 0x1600 uncompressed header
  if (target0 + 2 > rom.length) return false;
  const ulen = (rom[target0] ?? 0) | ((rom[target0 + 1] ?? 0) << 8);
  return ulen === STATIC_FONT_SHEET_BYTES;
}

export function canInstallStaticLatinFont(rom: Uint8Array): boolean {
  if (hasStaticLatinFont(rom)) return true;
  if (FONT_MODE1_DICT_PC + 4 > rom.length || rom[FONT_MODE1_DICT_PC] !== 0x01) {
    return false;
  }
  if (
    !STATIC_FONT_CALLER_PCS.every((pc) =>
      matchesBytes(rom, pc, ORIGINAL_DA8865_CALL),
    ) ||
    !STATIC_FONT_PTR_TABLE_PCS.every((pc) =>
      matchesBytes(rom, pc, ORIGINAL_DA8865_PTR),
    )
  ) {
    return false;
  }
  if (STATIC_FONT_ORIG_PC + 2 > rom.length) return false;
  const ulen =
    (rom[STATIC_FONT_ORIG_PC] ?? 0) |
    ((rom[STATIC_FONT_ORIG_PC + 1] ?? 0) << 8);
  return ulen === STATIC_FONT_SHEET_BYTES;
}

export interface StaticLatinFontInstallResult {
  readonly targetPc: number;
  readonly compressedBytes: number;
  readonly glyphCount: number;
}

/**
 * Copies the game's own 70 native 8x16 2bpp English & punctuation glyphs from $A3:C1B5
 * into unused static 1-byte VRAM slots in the $DA:8865 BG3 font sheet, updates $81:D6EB,
 * recompresses with $81:F9B8 LZSS into [allocStartPc, allocEndPc), and updates both callers.
 *
 * Eliminates all dynamic kanji VRAM pool collisions (Cure 軽歩af / Cure Mag / ToweL eatC /
 * CyprR obeS / DomiPeac) and encodes all English characters as 1 byte with zero 65816 hooks.
 */
export function installStaticLatinFont(
  rom: Uint8Array,
  allocStartPc: number,
  allocEndPc: number,
): StaticLatinFontInstallResult | null {
  if (!canInstallStaticLatinFont(rom)) {
    return null;
  }
  if (hasStaticLatinFont(rom)) {
    const existingPc = readFontCallerTargetPc(rom, STATIC_FONT_CALLER_PCS[0]!)!;
    const { compressedLength } = decompressToCv2F9B8(rom, existingPc);
    return {
      targetPc: existingPc,
      compressedBytes: compressedLength,
      glyphCount: STATIC_LATIN_ENTRIES.length,
    };
  }

  // 1. Decompress original 0x1600-byte static font sheet ($DA:8865 -> tiles 0x2A0..0x3FF)
  const sheet = new Uint8Array(
    decompressToCv2F9B8(rom, STATIC_FONT_ORIG_PC).bytes,
  );
  if (sheet.length !== STATIC_FONT_SHEET_BYTES) {
    return null;
  }

  // 2. Collect all reserved tiles used by kept codes (space 0x20, の 0x4E, 0xC1..0xDB, borders 0x3E0..0x3FF)
  const reservedTiles = new Set<number>();
  for (let t = 0x3e0; t <= 0x3ff; t += 1) {
    reservedTiles.add(t);
  }
  const keptCodes: number[] = [0x20, 0x4e];
  for (let c = 0xc1; c <= 0xdb; c += 1) {
    keptCodes.push(c);
  }
  for (const code of keptCodes) {
    const pc = STATIC_TILE_TABLE_PC + (code - 0x20) * 4;
    const t0 = ((rom[pc] ?? 0) | ((rom[pc + 1] ?? 0) << 8)) & 0x03ff;
    const t1 = ((rom[pc + 2] ?? 0) | ((rom[pc + 3] ?? 0) << 8)) & 0x03ff;
    reservedTiles.add(t0);
    reservedTiles.add(t1);
  }

  // 3. Gather dedicated freeable tiles inside 0x2A0..0x3DF
  const freeTiles: number[] = [];
  for (let t = STATIC_FONT_BASE_TILE; t < 0x3e0; t += 1) {
    if (!reservedTiles.has(t)) {
      freeTiles.push(t);
    }
  }
  if (freeTiles.length < STATIC_LATIN_ENTRIES.length * 2) {
    return null;
  }

  // 4. Decompress each native 32-byte 8x16 glyph from $A3:C1B5, place into 2 dedicated tiles, and patch $81:D6EB
  let freeCursor = 0;
  for (const entry of STATIC_LATIN_ENTRIES) {
    const glyphPc = readLoromPtr24(
      rom,
      FONT_PTR_TABLE_PC + entry.sourceGlyphIndex * 3,
    );
    if (glyphPc === null) {
      return null;
    }
    const glyph32 = decompressToCv2Mode1(rom, glyphPc, FONT_MODE1_DICT_PC);
    if (glyph32.length !== 32) {
      return null;
    }

    const topTile = freeTiles[freeCursor]!;
    const botTile = freeTiles[freeCursor + 1]!;
    freeCursor += 2;

    const topOff = (topTile - STATIC_FONT_BASE_TILE) * 16;
    const botOff = (botTile - STATIC_FONT_BASE_TILE) * 16;
    sheet.set(glyph32.subarray(0, 16), topOff);
    sheet.set(glyph32.subarray(16, 32), botOff);

    const tblPc = STATIC_TILE_TABLE_PC + (entry.singleByte - 0x20) * 4;
    const topWord = 0x2000 | topTile;
    const botWord = 0x2000 | botTile;
    rom[tblPc] = topWord & 0xff;
    rom[tblPc + 1] = (topWord >> 8) & 0xff;
    rom[tblPc + 2] = botWord & 0xff;
    rom[tblPc + 3] = (botWord >> 8) & 0xff;
  }

  // 5. Recompress sheet with $81:F9B8 LZSS and place cleanly inside a single 32 KiB bank
  const compressed = compressToCv2F9B8(sheet);
  const bankEnd = Math.min(allocEndPc, ((allocStartPc >> 15) + 1) << 15);
  if (allocStartPc + compressed.length > bankEnd) {
    return null;
  }

  rom.set(compressed, allocStartPc);

  const bank = 0x80 | (allocStartPc >> 15);
  const addr = 0x8000 | (allocStartPc & 0x7fff);
  for (const callerPc of STATIC_FONT_CALLER_PCS) {
    rom[callerPc] = 0xa2;
    rom[callerPc + 1] = addr & 0xff;
    rom[callerPc + 2] = (addr >> 8) & 0xff;
    rom[callerPc + 3] = 0xa9;
    rom[callerPc + 4] = bank;
  }
  for (const ptrPc of STATIC_FONT_PTR_TABLE_PCS) {
    rom[ptrPc] = addr & 0xff;
    rom[ptrPc + 1] = (addr >> 8) & 0xff;
    rom[ptrPc + 2] = bank;
  }

  return {
    targetPc: allocStartPc,
    compressedBytes: compressed.length,
    glyphCount: STATIC_LATIN_ENTRIES.length,
  };
}
