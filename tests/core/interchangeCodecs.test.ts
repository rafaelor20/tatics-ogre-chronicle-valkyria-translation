import { describe, expect, it } from 'vitest';
import {
  InterchangeError,
  parseCsvInterchange,
  parseJsonInterchange,
  parseXliffInterchange,
  serializeCsvInterchange,
  serializeXliffInterchange,
  type InterchangeRecord,
} from '../../src/core/interchangeCodecs';

const SAMPLE_RECORDS: InterchangeRecord[] = [
  {
    entryId: 'classes.cv2.00cf',
    category: 'classes',
    sourceText: 'パラディン',
    translatedText: 'Paladin',
    status: 'translated',
    notes: 'Matches CV2, "official" class name',
    maxBytes: 16,
    controlCodes: [],
  },
  {
    entryId: 'events.bank06.2200',
    category: 'events',
    sourceText: '[VAR:PROTAGONIST]の\n物語',
    translatedText: '[VAR:PROTAGONIST] & <Order>\nStory',
    status: 'in_review',
    notes: 'Line break & XML chars',
    controlCodes: ['[VAR:PROTAGONIST]'],
  },
];

describe('interchangeCodecs', () => {
  it('round-trips RFC 4180 CSV with quotes, commas, and embedded newlines', () => {
    const csv = serializeCsvInterchange(SAMPLE_RECORDS);
    const parsed = parseCsvInterchange(csv);

    expect(parsed.records).toHaveLength(2);
    expect(parsed.records[0]).toMatchObject({
      entryId: 'classes.cv2.00cf',
      translatedText: 'Paladin',
      status: 'translated',
      notes: 'Matches CV2, "official" class name',
    });
    expect(parsed.records[1]).toMatchObject({
      entryId: 'events.bank06.2200',
      translatedText: '[VAR:PROTAGONIST] & <Order>\nStory',
      status: 'in_review',
    });
  });

  it('round-trips XLIFF 1.2 with XML escaping, state mapping, and notes', () => {
    const xliff = serializeXliffInterchange({
      locale: 'en',
      records: SAMPLE_RECORDS,
    });
    expect(xliff).toContain('<xliff version="1.2"');
    expect(xliff).toContain('&amp; &lt;Order&gt;');

    const parsed = parseXliffInterchange(xliff);
    expect(parsed.records).toHaveLength(2);
    expect(parsed.records[0]).toMatchObject({
      entryId: 'classes.cv2.00cf',
      translatedText: 'Paladin',
      status: 'translated',
    });
    expect(parsed.records[1]).toMatchObject({
      entryId: 'events.bank06.2200',
      translatedText: '[VAR:PROTAGONIST] & <Order>\nStory',
      status: 'in_review',
    });
  });

  it('parses JSON export bundles, plain entry arrays, and flags unknown fields cleanly', () => {
    const json = JSON.stringify({
      schemaVersion: 1,
      locale: 'en',
      entries: [
        {
          entryId: 'classes.cv2.00cf',
          translatedText: 'Holy Paladin',
          status: 'approved',
          extraUnexpectedField: 'ignored-but-flagged',
        },
      ],
    });

    const parsed = parseJsonInterchange(json);
    expect(parsed.records).toHaveLength(1);
    expect(parsed.records[0]?.translatedText).toBe('Holy Paladin');
    expect(parsed.records[0]?.status).toBe('approved');
    expect(
      parsed.warnings.some((w) => w.includes('extraUnexpectedField')),
    ).toBe(true);

    expect(() => parseJsonInterchange('{ broken')).toThrow(InterchangeError);
    expect(() => parseCsvInterchange('wrong,headers\n1,2\n')).toThrow(
      InterchangeError,
    );
    expect(() => parseXliffInterchange('<not-xliff/>')).toThrow(
      InterchangeError,
    );
  });
});
