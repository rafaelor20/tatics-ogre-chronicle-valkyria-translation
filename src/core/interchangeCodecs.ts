import {
  TranslationStatusSchema,
  type TextCategory,
  type TranslationStatus,
} from './schemas';

export class InterchangeError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'InterchangeError';
    this.code = code;
  }
}

export interface InterchangeRecord {
  readonly entryId: string;
  readonly category?: TextCategory;
  readonly sourceText?: string;
  readonly translatedText: string | null;
  readonly status?: TranslationStatus;
  readonly notes?: string;
  readonly maxBytes?: number;
  readonly controlCodes?: string[];
}

export interface ParsedInterchangeResult {
  readonly records: InterchangeRecord[];
  readonly warnings: string[];
}

const KNOWN_JSON_ENTRY_KEYS = new Set([
  'entryId',
  'id',
  'category',
  'locale',
  'sourceText',
  'translatedText',
  'status',
  'notes',
  'context',
  'constraints',
  'maxBytes',
  'controlCodes',
  'sourceHashAtTranslation',
  'updatedAt',
  'updatedBy',
]);

const CSV_HEADERS = [
  'entryId',
  'category',
  'sourceText',
  'translatedText',
  'status',
  'notes',
  'maxBytes',
  'controlCodes',
] as const;

function escapeCsvCell(value: string): string {
  if (
    value.includes(',') ||
    value.includes('"') ||
    value.includes('\n') ||
    value.includes('\r')
  ) {
    return `"${value.replaceAll('"', '""')}"`;
  }
  return value;
}

export function serializeCsvInterchange(
  records: readonly InterchangeRecord[],
): string {
  const lines: string[] = [CSV_HEADERS.join(',')];
  for (const record of records) {
    const row = [
      record.entryId,
      record.category ?? '',
      record.sourceText ?? '',
      record.translatedText ?? '',
      record.status ?? 'untranslated',
      record.notes ?? '',
      record.maxBytes !== undefined ? String(record.maxBytes) : '',
      record.controlCodes ? record.controlCodes.join(' ') : '',
    ];
    lines.push(row.map((cell) => escapeCsvCell(cell)).join(','));
  }
  return `${lines.join('\n')}\n`;
}

function parseCsvRows(rawText: string): string[][] {
  const text = rawText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i] ?? '';
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') {
        i += 1;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (inQuotes) {
    throw new InterchangeError(
      'INVALID_CSV',
      'Unterminated quoted field in CSV file.',
    );
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter(
    (r) => !(r.length === 1 && (r[0] ?? '').trim().length === 0),
  );
}

export function parseCsvInterchange(rawText: string): ParsedInterchangeResult {
  const rows = parseCsvRows(rawText);
  if (rows.length === 0) {
    throw new InterchangeError('INVALID_CSV', 'CSV file is empty.');
  }

  const headerRow = (rows[0] ?? []).map((h) => h.trim());
  const idIdx = headerRow.indexOf('entryId');
  const transIdx = headerRow.indexOf('translatedText');
  if (idIdx === -1 || transIdx === -1) {
    throw new InterchangeError(
      'INVALID_CSV_HEADERS',
      'CSV file must include "entryId" and "translatedText" header columns.',
    );
  }

  const statusIdx = headerRow.indexOf('status');
  const notesIdx = headerRow.indexOf('notes');
  const warnings: string[] = [];

  for (const col of headerRow) {
    if (col && !(CSV_HEADERS as readonly string[]).includes(col)) {
      warnings.push(`Unknown CSV column ignored: "${col}".`);
    }
  }

  const records: InterchangeRecord[] = [];
  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i] ?? [];
    const entryId = (row[idIdx] ?? '').trim();
    if (!entryId) {
      warnings.push(`Row ${i + 1}: skipped record with blank entryId.`);
      continue;
    }
    const rawTrans = row[transIdx] ?? '';
    const translatedText = rawTrans.length > 0 ? rawTrans : null;

    let status: TranslationStatus | undefined;
    if (statusIdx !== -1) {
      const rawStatus = (row[statusIdx] ?? '').trim();
      if (rawStatus) {
        const parsedStatus = TranslationStatusSchema.safeParse(rawStatus);
        if (parsedStatus.success) {
          status = parsedStatus.data;
        } else {
          warnings.push(
            `Row ${i + 1} (${entryId}): unrecognized status "${rawStatus}".`,
          );
        }
      }
    }

    const notes =
      notesIdx !== -1 && (row[notesIdx] ?? '').length > 0
        ? row[notesIdx]
        : undefined;

    records.push({
      entryId,
      translatedText,
      status,
      notes,
    });
  }

  return { records, warnings };
}

function escapeXml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function unescapeXml(text: string): string {
  return text
    .replaceAll('&apos;', "'")
    .replaceAll('&quot;', '"')
    .replaceAll('&gt;', '>')
    .replaceAll('&lt;', '<')
    .replaceAll('&amp;', '&');
}

function statusToXliffState(status: TranslationStatus | undefined): string {
  switch (status) {
    case 'approved':
      return 'final';
    case 'in_review':
      return 'needs-review-translation';
    case 'translated':
      return 'translated';
    case 'error':
      return 'needs-adaptation';
    default:
      return 'new';
  }
}

function xliffStateToStatus(state: string | undefined): TranslationStatus {
  switch (state) {
    case 'final':
    case 'signed-off':
      return 'approved';
    case 'needs-review-translation':
    case 'needs-review-l10n':
      return 'in_review';
    case 'translated':
      return 'translated';
    case 'needs-adaptation':
      return 'error';
    default:
      return 'untranslated';
  }
}

export function serializeXliffInterchange(input: {
  readonly locale: string;
  readonly records: readonly InterchangeRecord[];
}): string {
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2">',
    `  <file source-language="ja" target-language="${escapeXml(input.locale)}" datatype="plaintext" original="tactics-ogre-cv2">`,
    '    <body>',
  ];

  for (const record of input.records) {
    const resnameAttr = record.category
      ? ` resname="${escapeXml(record.category)}"`
      : '';
    lines.push(
      `      <trans-unit id="${escapeXml(record.entryId)}"${resnameAttr}>`,
    );
    lines.push(
      `        <source>${escapeXml(record.sourceText ?? '')}</source>`,
    );
    lines.push(
      `        <target state="${statusToXliffState(record.status)}">${escapeXml(record.translatedText ?? '')}</target>`,
    );
    if (record.notes) {
      lines.push(
        `        <note from="translator">${escapeXml(record.notes)}</note>`,
      );
    }
    if (record.maxBytes !== undefined) {
      lines.push(
        `        <note from="constraint">maxBytes=${record.maxBytes}</note>`,
      );
    }
    lines.push('      </trans-unit>');
  }

  lines.push('    </body>');
  lines.push('  </file>');
  lines.push('</xliff>');
  return `${lines.join('\n')}\n`;
}

export function parseXliffInterchange(rawXml: string): ParsedInterchangeResult {
  if (!/<xliff\b/i.test(rawXml)) {
    throw new InterchangeError(
      'INVALID_XLIFF',
      'File does not contain a valid <xliff> root element.',
    );
  }

  const records: InterchangeRecord[] = [];
  const warnings: string[] = [];

  const unitRegex = /<trans-unit\b([^>]*)>([\s\S]*?)<\/trans-unit>/gi;
  let match: RegExpExecArray | null;

  while ((match = unitRegex.exec(rawXml)) !== null) {
    const attrs = match[1] ?? '';
    const body = match[2] ?? '';

    const idMatch = /\bid="([^"]+)"/.exec(attrs);
    if (!idMatch?.[1]) {
      warnings.push('Skipped <trans-unit> without an id attribute.');
      continue;
    }
    const entryId = unescapeXml(idMatch[1]).trim();

    const targetMatch = /<target\b([^>]*)>([\s\S]*?)<\/target>/i.exec(body);
    const targetAttrs = targetMatch?.[1] ?? '';
    const rawTargetText = targetMatch?.[2] ? unescapeXml(targetMatch[2]) : '';
    const translatedText = rawTargetText.length > 0 ? rawTargetText : null;

    const stateMatch = /\bstate="([^"]+)"/.exec(targetAttrs);
    const status = stateMatch?.[1]
      ? xliffStateToStatus(stateMatch[1])
      : translatedText
        ? 'translated'
        : 'untranslated';

    const noteMatch =
      /<note\b[^>]*from="translator"[^>]*>([\s\S]*?)<\/note>/i.exec(body);
    const notes = noteMatch?.[1] ? unescapeXml(noteMatch[1]) : undefined;

    records.push({
      entryId,
      translatedText,
      status,
      notes,
    });
  }

  return { records, warnings };
}

export function parseJsonInterchange(rawJson: string): ParsedInterchangeResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new InterchangeError(
      'INVALID_JSON',
      'Import file contains malformed JSON syntax.',
    );
  }

  let rawEntries: unknown[];
  if (Array.isArray(parsed)) {
    rawEntries = parsed;
  } else if (
    parsed !== null &&
    typeof parsed === 'object' &&
    'entries' in parsed &&
    Array.isArray((parsed as { entries: unknown }).entries)
  ) {
    rawEntries = (parsed as { entries: unknown[] }).entries;
  } else {
    throw new InterchangeError(
      'INVALID_JSON_STRUCTURE',
      'JSON import must be an array of entries or an object containing an "entries" array.',
    );
  }

  const records: InterchangeRecord[] = [];
  const warnings: string[] = [];

  for (const [index, item] of rawEntries.entries()) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      warnings.push(`Entry #${index + 1}: skipped non-object record.`);
      continue;
    }

    const obj = item as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
      if (!KNOWN_JSON_ENTRY_KEYS.has(key)) {
        warnings.push(
          `Entry #${index + 1}: unknown field "${key}" will be ignored.`,
        );
      }
    }

    const rawId = obj.entryId ?? obj.id;
    if (typeof rawId !== 'string' || rawId.trim().length === 0) {
      warnings.push(`Entry #${index + 1}: skipped record missing entryId.`);
      continue;
    }
    const entryId = rawId.trim();

    let translatedText: string | null = null;
    if (typeof obj.translatedText === 'string') {
      translatedText =
        obj.translatedText.length > 0 ? obj.translatedText : null;
    } else if (
      obj.translatedText !== null &&
      obj.translatedText !== undefined
    ) {
      warnings.push(`Entry "${entryId}": non-string translatedText ignored.`);
      continue;
    }

    let status: TranslationStatus | undefined;
    if (typeof obj.status === 'string' && obj.status.trim().length > 0) {
      const parsedStatus = TranslationStatusSchema.safeParse(obj.status.trim());
      if (parsedStatus.success) {
        status = parsedStatus.data;
      } else {
        warnings.push(
          `Entry "${entryId}": unrecognized status "${obj.status}".`,
        );
      }
    }

    const notes =
      typeof obj.notes === 'string' && obj.notes.length > 0
        ? obj.notes
        : undefined;

    records.push({
      entryId,
      translatedText,
      status,
      notes,
    });
  }

  return { records, warnings };
}
