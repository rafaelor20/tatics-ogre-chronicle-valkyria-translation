import { TO_CV2_CHAR_TABLES } from './toCv2CharTable';
import { STATIC_LATIN_ENTRIES } from './toCv2StaticFont';

const NAMED_TWO_BYTE_TOKENS: ReadonlyArray<{
  readonly b0: number;
  readonly b1: number;
  readonly token: string;
}> = [
  { b0: 0x18, b1: 0x0d, token: '[VAR:PROTAGONIST]' },
  { b0: 0x18, b1: 0x0e, token: '[VAR:ORDER]' },
  { b0: 0x01, b1: 0x0e, token: '[ICON:SWEAT]' },
  { b0: 0x01, b1: 0x13, token: '[ICON:HEART]' },
  { b0: 0x01, b1: 0x1e, token: '[ICON:FLAG]' },
];

const TOKEN_TO_BYTES = new Map<string, readonly number[]>(
  NAMED_TWO_BYTE_TOKENS.map((item) => [item.token, [item.b0, item.b1]]),
);

const PREFIX_SET = new Set<number>(
  Object.keys(TO_CV2_CHAR_TABLES)
    .map((k) => Number(k))
    .filter((k) => k !== 0x00),
);

const CHAR_TO_BYTES: ReadonlyMap<string, readonly number[]> = (() => {
  const map = new Map<string, readonly number[]>();
  const prefixes = Object.keys(TO_CV2_CHAR_TABLES)
    .map((k) => Number(k))
    .sort((a, b) => a - b);

  for (const prefix of prefixes) {
    const table = TO_CV2_CHAR_TABLES[prefix];
    if (!table) continue;
    const codes = Object.keys(table)
      .map((k) => Number(k))
      .sort((a, b) => a - b);
    for (const code of codes) {
      const ch = table[code];
      if (ch && !map.has(ch)) {
        map.set(ch, prefix === 0x00 ? [code] : [prefix, code]);
      }
    }
  }
  return map;
})();

export const COMPACT_LATIN_START_CODE = 0xdc;
export const COMPACT_LATIN_END_EXCLUSIVE = 0xf0;

// 20 verified unused single-byte codes (0xDC..0xEF, strictly below 0xF0 so recursive
// Bank $06 word expansion 0xF0..0xFF in $81:BCD5 / $81:F654 never collides)
// remapped at runtime by the $81:C8BC -> $E3:C100 65816 hook to existing 2-byte full-width Latin glyphs ($01xx).
const COMPACT_LATIN_ASCII_CHARS = 'earointlshducmgySBCp';

export const COMPACT_LATIN_TABLE: ReadonlyArray<{
  readonly singleByte: number;
  readonly targetWord: number;
  readonly fullWidthChar: string;
}> = Array.from(COMPACT_LATIN_ASCII_CHARS, (asciiChar, idx) => {
  const code = asciiChar.charCodeAt(0);
  const isLower = code >= 0x61 && code <= 0x7a;
  return {
    singleByte: COMPACT_LATIN_START_CODE + idx,
    targetWord: isLower ? 0x0141 + (code - 0x61) : 0x0127 + (code - 0x41),
    fullWidthChar: String.fromCharCode(
      isLower ? 0xff41 + (code - 0x61) : 0xff21 + (code - 0x41),
    ),
  };
});

// Exact 2-byte control codes verified from the 65816 jump table at $81:F666 / $81:BCE8
const TWO_BYTE_SCRIPT_CONTROLS = new Set<number>([
  0x14, 0x18, 0x1a, 0x1b, 0x1c, 0x1d, 0x1e, 0x1f,
]);

const COMPACT_BYTE_TO_CHAR = new Map<number, string>(
  COMPACT_LATIN_TABLE.map((entry) => [entry.singleByte, entry.fullWidthChar]),
);

const FULLWIDTH_CHAR_TO_COMPACT_BYTE = new Map<string, number>(
  COMPACT_LATIN_TABLE.map((entry) => [entry.fullWidthChar, entry.singleByte]),
);

const STATIC_LATIN_BYTE_TO_CHAR = new Map<number, string>(
  STATIC_LATIN_ENTRIES.map((entry) => [entry.singleByte, entry.fullWidthChar]),
);

const FULLWIDTH_CHAR_TO_STATIC_LATIN_BYTE = new Map<string, number>(
  STATIC_LATIN_ENTRIES.map((entry) => [entry.fullWidthChar, entry.singleByte]),
);

const CONTROL_CODE_REGEX =
  /\[(?:VAR:[A-Z0-9_]+|ICON:[A-Z0-9_]+|[0-9A-Fa-f]{2}(?::[0-9A-Fa-f]{2})?)\]/g;

export interface EncodedToCv2Result {
  readonly bytes: Uint8Array;
  readonly unknownChars: string[];
}

export function decodeToCv2Bytes(
  bytes: Uint8Array,
  options?: {
    readonly decodeCompactLatin?: boolean;
    readonly decodeStaticLatin?: boolean;
  },
): string {
  const out: string[] = [];
  let i = 0;

  while (i < bytes.length) {
    const b0 = bytes[i] ?? 0;
    if (b0 === 0x00) {
      break;
    }

    if (i + 1 < bytes.length) {
      const b1 = bytes[i + 1] ?? 0;
      const named = NAMED_TWO_BYTE_TOKENS.find(
        (item) => item.b0 === b0 && item.b1 === b1,
      );
      if (named) {
        out.push(named.token);
        i += 2;
        continue;
      }

      if (b0 === 0x18) {
        out.push(`[18:${b1.toString(16).toUpperCase().padStart(2, '0')}]`);
        i += 2;
        continue;
      }

      if (PREFIX_SET.has(b0)) {
        const subTable = TO_CV2_CHAR_TABLES[b0];
        const ch = subTable?.[b1];
        if (ch !== undefined) {
          out.push(ch);
        } else {
          out.push(
            `[${b0.toString(16).toUpperCase().padStart(2, '0')}:${b1.toString(16).toUpperCase().padStart(2, '0')}]`,
          );
        }
        i += 2;
        continue;
      }
    }

    if (options?.decodeStaticLatin) {
      const staticChar = STATIC_LATIN_BYTE_TO_CHAR.get(b0);
      if (staticChar !== undefined) {
        out.push(staticChar);
        i += 1;
        continue;
      }
    }

    if (options?.decodeCompactLatin) {
      const compactChar = COMPACT_BYTE_TO_CHAR.get(b0);
      if (compactChar !== undefined) {
        out.push(compactChar);
        i += 1;
        continue;
      }
    }

    const baseTable = TO_CV2_CHAR_TABLES[0x00];
    const ch = baseTable?.[b0];
    if (ch !== undefined) {
      out.push(ch);
    } else {
      out.push(`[${b0.toString(16).toUpperCase().padStart(2, '0')}]`);
    }
    i += 1;
  }

  return out.join('');
}

export interface EncodeToCv2Options {
  readonly allowNewline?: boolean;
}

export interface DecodeToCv2ScriptOptions {
  readonly decodeCompactLatin?: boolean;
  readonly decodeStaticLatin?: boolean;
  readonly resolveBank06Word?: (index: number) => string | undefined;
}

/**
 * Decodes Tactics Ogre compressed script/menu/help byte streams according to the
 * 65816 text interpreter at $81:BCD5 / $81:F63E:
 * - 0x00: end of string
 * - 0x01..0x0F: 2-byte character/kanji/icon code
 * - 0x16: single-byte newline ('\n')
 * - 0x10, 0x11, 0x12, 0x13, 0x15, 0x19: 1-byte control tokens
 * - 0x14, 0x18, 0x1A..0x1F: 2-byte control tokens
 * - 0x20..0xEF: 1-byte character (or compact Latin slot 0xDC..0xEF when enabled)
 * - 0xF0..0xFF: 2-byte Bank $06 inline word reference ((b0 - 0xF0) << 8) | b1
 */
export function decodeToCv2ScriptBytes(
  bytes: Uint8Array,
  options?: DecodeToCv2ScriptOptions,
): string {
  const out: string[] = [];
  let i = 0;

  while (i < bytes.length) {
    const b0 = bytes[i] ?? 0;
    if (b0 === 0x00) {
      break;
    }

    if (b0 >= 0xf0 && i + 1 < bytes.length) {
      const b1 = bytes[i + 1] ?? 0;
      const bank06Idx = ((b0 - 0xf0) << 8) | b1;
      const expanded = options?.resolveBank06Word?.(bank06Idx);
      if (expanded !== undefined && expanded.length > 0) {
        out.push(expanded);
      } else {
        out.push(
          `[${b0.toString(16).toUpperCase().padStart(2, '0')}:${b1.toString(16).toUpperCase().padStart(2, '0')}]`,
        );
      }
      i += 2;
      continue;
    }

    if (b0 === 0x16) {
      out.push('\n');
      i += 1;
      continue;
    }

    if (TWO_BYTE_SCRIPT_CONTROLS.has(b0) && i + 1 < bytes.length) {
      const b1 = bytes[i + 1] ?? 0;
      const named = NAMED_TWO_BYTE_TOKENS.find(
        (item) => item.b0 === b0 && item.b1 === b1,
      );
      if (named) {
        out.push(named.token);
      } else {
        out.push(
          `[${b0.toString(16).toUpperCase().padStart(2, '0')}:${b1.toString(16).toUpperCase().padStart(2, '0')}]`,
        );
      }
      i += 2;
      continue;
    }

    if (b0 >= 0x01 && b0 <= 0x0f && i + 1 < bytes.length) {
      const b1 = bytes[i + 1] ?? 0;
      const named = NAMED_TWO_BYTE_TOKENS.find(
        (item) => item.b0 === b0 && item.b1 === b1,
      );
      if (named) {
        out.push(named.token);
        i += 2;
        continue;
      }
      const subTable = TO_CV2_CHAR_TABLES[b0];
      const ch = subTable?.[b1];
      if (ch !== undefined) {
        out.push(ch);
      } else {
        out.push(
          `[${b0.toString(16).toUpperCase().padStart(2, '0')}:${b1.toString(16).toUpperCase().padStart(2, '0')}]`,
        );
      }
      i += 2;
      continue;
    }

    if (b0 < 0x20) {
      out.push(`[${b0.toString(16).toUpperCase().padStart(2, '0')}]`);
      i += 1;
      continue;
    }

    if (options?.decodeStaticLatin) {
      const staticChar = STATIC_LATIN_BYTE_TO_CHAR.get(b0);
      if (staticChar !== undefined) {
        out.push(staticChar);
        i += 1;
        continue;
      }
    }

    if (options?.decodeCompactLatin) {
      const compactChar = COMPACT_BYTE_TO_CHAR.get(b0);
      if (compactChar !== undefined) {
        out.push(compactChar);
        i += 1;
        continue;
      }
    }

    const baseTable = TO_CV2_CHAR_TABLES[0x00];
    const ch = baseTable?.[b0];
    if (ch !== undefined) {
      out.push(ch);
    } else {
      out.push(`[${b0.toString(16).toUpperCase().padStart(2, '0')}]`);
    }
    i += 1;
  }

  return out.join('');
}

export function encodeToCv2Text(
  text: string,
  options?: EncodeToCv2Options,
): EncodedToCv2Result {
  const out: number[] = [];
  const unknownChars: string[] = [];
  let i = 0;

  while (i < text.length) {
    if (options?.allowNewline && text[i] === '\n') {
      out.push(0x16);
      i += 1;
      continue;
    }

    if (text[i] === '[') {
      const closeIdx = text.indexOf(']', i + 1);
      if (closeIdx !== -1) {
        const token = text.slice(i, closeIdx + 1);
        const namedBytes = TOKEN_TO_BYTES.get(token);
        if (namedBytes) {
          out.push(...namedBytes);
          i = closeIdx + 1;
          continue;
        }
        const pairMatch = /^\[([0-9A-Fa-f]{2}):([0-9A-Fa-f]{2})\]$/.exec(token);
        if (pairMatch && pairMatch[1] && pairMatch[2]) {
          out.push(
            Number.parseInt(pairMatch[1], 16),
            Number.parseInt(pairMatch[2], 16),
          );
          i = closeIdx + 1;
          continue;
        }
        const singleMatch = /^\[([0-9A-Fa-f]{2})\]$/.exec(token);
        if (singleMatch && singleMatch[1]) {
          out.push(Number.parseInt(singleMatch[1], 16));
          i = closeIdx + 1;
          continue;
        }
      }
    }

    const codePoint = text.codePointAt(i);
    if (codePoint === undefined) break;
    const ch = String.fromCodePoint(codePoint);
    const mapped = CHAR_TO_BYTES.get(ch);
    if (mapped) {
      out.push(...mapped);
    } else {
      unknownChars.push(ch);
    }
    i += ch.length;
  }

  return {
    bytes: new Uint8Array(out),
    unknownChars,
  };
}

export function extractControlCodes(text: string): string[] {
  const matches = text.match(CONTROL_CODE_REGEX);
  return matches ? [...matches] : [];
}

const ASCII_TO_FULLWIDTH: Readonly<Record<string, string>> = {
  ' ': '　',
  '.': '．',
  ',': '，',
  ':': '：',
  ';': '；',
  '?': '？',
  '!': '！',
  _: '＿',
  '%': '％',
  '+': '＋',
  '-': '－',
  '=': '＝',
  '(': '（',
  ')': '）',
  '/': '／',
  '~': '～',
};

export function normalizeAsciiToToCv2FullWidth(text: string): string {
  const out: string[] = [];
  let i = 0;
  while (i < text.length) {
    if (text[i] === '[') {
      const closeIdx = text.indexOf(']', i + 1);
      if (closeIdx !== -1) {
        const token = text.slice(i, closeIdx + 1);
        if (
          TOKEN_TO_BYTES.has(token) ||
          /^\[[0-9A-Fa-f]{2}(?::[0-9A-Fa-f]{2})?\]$/.test(token)
        ) {
          out.push(token);
          i = closeIdx + 1;
          continue;
        }
      }
    }

    const ch = text[i] ?? '';
    const code = ch.charCodeAt(0);
    if (code >= 0x41 && code <= 0x5a) {
      out.push(String.fromCharCode(code - 0x41 + 0xff21)); // A-Z -> Ａ-Ｚ
    } else if (code >= 0x61 && code <= 0x7a) {
      out.push(String.fromCharCode(code - 0x61 + 0xff41)); // a-z -> ａ-ｚ
    } else if (code >= 0x30 && code <= 0x39) {
      out.push(String.fromCharCode(code - 0x30 + 0xff10)); // 0-9 -> ０-９
    } else if (ASCII_TO_FULLWIDTH[ch]) {
      out.push(ASCII_TO_FULLWIDTH[ch]);
    } else {
      out.push(ch);
    }
    i += 1;
  }
  return out.join('');
}

export function encodeLocalizedToCv2Text(
  text: string,
  options?: EncodeToCv2Options,
): EncodedToCv2Result {
  return encodeToCv2Text(normalizeAsciiToToCv2FullWidth(text), options);
}

export function encodeCompactLocalizedToCv2Text(
  text: string,
  options?: EncodeToCv2Options,
): EncodedToCv2Result {
  const normalized = normalizeAsciiToToCv2FullWidth(text);
  const out: number[] = [];
  const unknownChars: string[] = [];
  let i = 0;

  while (i < normalized.length) {
    if (options?.allowNewline && normalized[i] === '\n') {
      out.push(0x16);
      i += 1;
      continue;
    }

    if (normalized[i] === '[') {
      const closeIdx = normalized.indexOf(']', i + 1);
      if (closeIdx !== -1) {
        const token = normalized.slice(i, closeIdx + 1);
        const namedBytes = TOKEN_TO_BYTES.get(token);
        if (namedBytes) {
          out.push(...namedBytes);
          i = closeIdx + 1;
          continue;
        }
        const pairMatch = /^\[([0-9A-Fa-f]{2}):([0-9A-Fa-f]{2})\]$/.exec(token);
        if (pairMatch && pairMatch[1] && pairMatch[2]) {
          out.push(
            Number.parseInt(pairMatch[1], 16),
            Number.parseInt(pairMatch[2], 16),
          );
          i = closeIdx + 1;
          continue;
        }
        const singleMatch = /^\[([0-9A-Fa-f]{2})\]$/.exec(token);
        if (singleMatch && singleMatch[1]) {
          out.push(Number.parseInt(singleMatch[1], 16));
          i = closeIdx + 1;
          continue;
        }
      }
    }

    const codePoint = normalized.codePointAt(i);
    if (codePoint === undefined) break;
    const ch = String.fromCodePoint(codePoint);
    const compactByte = FULLWIDTH_CHAR_TO_COMPACT_BYTE.get(ch);
    if (compactByte !== undefined) {
      out.push(compactByte);
    } else {
      const mapped = CHAR_TO_BYTES.get(ch);
      if (mapped) {
        out.push(...mapped);
      } else {
        unknownChars.push(ch);
      }
    }
    i += ch.length;
  }

  return {
    bytes: new Uint8Array(out),
    unknownChars,
  };
}

/**
 * Encodes localized text using the 70-character static 1-byte English VRAM font
 * (0x21..0x67, skipping 0x4E), so all ASCII letters, digits, spaces, and punctuation
 * (including '.') encode to 1 byte and consume ZERO dynamic kanji VRAM slots.
 */
export function encodeStaticLatinToCv2Text(
  text: string,
  options?: EncodeToCv2Options,
): EncodedToCv2Result {
  const normalized = normalizeAsciiToToCv2FullWidth(text);
  const out: number[] = [];
  const unknownChars: string[] = [];
  let i = 0;

  while (i < normalized.length) {
    if (options?.allowNewline && normalized[i] === '\n') {
      out.push(0x16);
      i += 1;
      continue;
    }

    if (normalized[i] === '[') {
      const closeIdx = normalized.indexOf(']', i + 1);
      if (closeIdx !== -1) {
        const token = normalized.slice(i, closeIdx + 1);
        const namedBytes = TOKEN_TO_BYTES.get(token);
        if (namedBytes) {
          out.push(...namedBytes);
          i = closeIdx + 1;
          continue;
        }
        const pairMatch = /^\[([0-9A-Fa-f]{2}):([0-9A-Fa-f]{2})\]$/.exec(token);
        if (pairMatch && pairMatch[1] && pairMatch[2]) {
          out.push(
            Number.parseInt(pairMatch[1], 16),
            Number.parseInt(pairMatch[2], 16),
          );
          i = closeIdx + 1;
          continue;
        }
        const singleMatch = /^\[([0-9A-Fa-f]{2})\]$/.exec(token);
        if (singleMatch && singleMatch[1]) {
          out.push(Number.parseInt(singleMatch[1], 16));
          i = closeIdx + 1;
          continue;
        }
      }
    }

    const codePoint = normalized.codePointAt(i);
    if (codePoint === undefined) break;
    const ch = String.fromCodePoint(codePoint);
    const staticByte = FULLWIDTH_CHAR_TO_STATIC_LATIN_BYTE.get(ch);
    if (staticByte !== undefined) {
      out.push(staticByte);
    } else {
      const mapped = CHAR_TO_BYTES.get(ch);
      if (mapped) {
        out.push(...mapped);
      } else {
        unknownChars.push(ch);
      }
    }
    i += ch.length;
  }

  return {
    bytes: new Uint8Array(out),
    unknownChars,
  };
}
