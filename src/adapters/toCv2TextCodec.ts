import { TO_CV2_CHAR_TABLES } from './toCv2CharTable';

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

const CONTROL_CODE_REGEX =
  /\[(?:VAR:[A-Z0-9_]+|ICON:[A-Z0-9_]+|[0-9A-Fa-f]{2}(?::[0-9A-Fa-f]{2})?)\]/g;

export interface EncodedToCv2Result {
  readonly bytes: Uint8Array;
  readonly unknownChars: string[];
}

export function decodeToCv2Bytes(bytes: Uint8Array): string {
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

export function encodeToCv2Text(text: string): EncodedToCv2Result {
  const out: number[] = [];
  const unknownChars: string[] = [];
  let i = 0;

  while (i < text.length) {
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

export function encodeLocalizedToCv2Text(text: string): EncodedToCv2Result {
  return encodeToCv2Text(normalizeAsciiToToCv2FullWidth(text));
}
