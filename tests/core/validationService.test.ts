import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createProject,
  getProjectSummary,
} from '../../src/core/projectService';
import {
  CURRENT_SCHEMA_VERSION,
  type LocaleProfile,
} from '../../src/core/schemas';
import { sha256Utf8, writeJsonAtomic } from '../../src/core/storage';
import {
  queryTranslationEntries,
  updateLocaleProfile,
} from '../../src/core/translationService';
import { runProjectValidation } from '../../src/core/validationService';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'to-cv2-validate-'));
  tempDirs.push(dir);
  return dir;
}

async function seedValidationProject(): Promise<string> {
  const root = await makeTempDir();
  await createProject({ projectDir: root, name: 'Validation Test' });

  await writeJsonAtomic(path.join(root, 'extracted', 'classes.json'), {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    category: 'classes',
    extractedAt: '2026-12-21T19:00:00.000Z',
    entries: [
      {
        id: 'classes.cv2.00cf',
        category: 'classes',
        origin: 'mod_cv2',
        sourceText: 'パラディン',
        location: { region: 'cv2_extended_class_names', offsetHex: '0x306240' },
        constraints: { maxBytes: 16 },
        sourceHash: sha256Utf8('classes.cv2.00cf|パラディン'),
      },
      {
        id: 'classes.cv2.00d0',
        category: 'classes',
        origin: 'mod_cv2',
        sourceText: '[VAR:PROTAGONIST]の騎士',
        location: { region: 'cv2_extended_class_names', offsetHex: '0x306251' },
        constraints: { maxBytes: 16, controlCodes: ['[VAR:PROTAGONIST]'] },
        sourceHash: sha256Utf8('classes.cv2.00d0|[VAR:PROTAGONIST]の騎士'),
      },
    ],
  });

  return root;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe('validationService', () => {
  it('separates blocking errors (control code mismatch, byte overflow, error status, invalid char) from warnings', async () => {
    const root = await seedValidationProject();

    await updateLocaleProfile(root, 'en', {
      characterTable: {
        profileName: 'ascii_test',
        allowedCharacters:
          'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 ',
      } as LocaleProfile['characterTable'],
    });

    await writeJsonAtomic(
      path.join(root, 'translations', 'en', 'classes.json'),
      {
        schemaVersion: CURRENT_SCHEMA_VERSION,
        locale: 'en',
        category: 'classes',
        entries: [
          {
            // Exceeds maxBytes=16 AND contains invalid char '$'
            entryId: 'classes.cv2.00cf',
            locale: 'en',
            translatedText: 'Super Ultra Mega Paladin $',
            status: 'error',
            updatedAt: '2026-12-21T19:05:00.000Z',
          },
          {
            // Missing required [VAR:PROTAGONIST] control code
            entryId: 'classes.cv2.00d0',
            locale: 'en',
            translatedText: 'Knight',
            status: 'translated',
            updatedAt: '2026-12-21T19:05:00.000Z',
          },
          {
            // Orphaned entry ID not present in extracted/
            entryId: 'classes.cv2.9999',
            locale: 'en',
            translatedText: 'Orphan',
            status: 'translated',
            updatedAt: '2026-12-21T19:05:00.000Z',
          },
        ],
      },
    );

    const report = await runProjectValidation(root, { locale: 'en' });
    expect(report.buildable).toBe(false);
    expect(report.blockingErrorCount).toBeGreaterThanOrEqual(4);
    expect(report.warningCount).toBeGreaterThanOrEqual(1);

    const codes = new Set(report.issues.map((i) => i.code));
    expect(codes.has('BYTE_LIMIT_EXCEEDED')).toBe(true);
    expect(codes.has('INVALID_CHARACTER')).toBe(true);
    expect(codes.has('ENTRY_MARKED_ERROR')).toBe(true);
    expect(codes.has('CONTROL_CODE_MISMATCH')).toBe(true);
    expect(codes.has('ORPHANED_TRANSLATION')).toBe(true);
  });

  it('marks a locale as buildable when there are zero blocking errors and only warnings', async () => {
    const root = await seedValidationProject();

    await writeJsonAtomic(
      path.join(root, 'translations', 'en', 'classes.json'),
      {
        schemaVersion: CURRENT_SCHEMA_VERSION,
        locale: 'en',
        category: 'classes',
        entries: [
          {
            // Fits in 16 bytes (Paladin = 7 full-width chars = 14 bytes in TO_CV2)
            entryId: 'classes.cv2.00cf',
            locale: 'en',
            translatedText: 'Ｐａｌａｄｉｎ',
            status: 'approved',
            sourceHashAtTranslation: sha256Utf8('classes.cv2.00cf|パラディン'),
            updatedAt: '2026-12-21T19:05:00.000Z',
          },
          {
            // Untranslated -> warning only, NOT blocking
            entryId: 'classes.cv2.00d0',
            locale: 'en',
            translatedText: null,
            status: 'untranslated',
            updatedAt: '2026-12-21T19:05:00.000Z',
          },
        ],
      },
    );

    const report = await runProjectValidation(root, { locale: 'en' });
    expect(report.blockingErrorCount).toBe(0);
    expect(report.warningCount).toBe(1);
    expect(report.buildable).toBe(true);
    expect(report.issues[0]?.code).toBe('MISSING_TRANSLATION');
    expect(report.issues[0]?.severity).toBe('warning');
  });

  it('reports malformed translation JSON files as blocking SCHEMA_INVALID errors without crashing', async () => {
    const root = await seedValidationProject();
    await fs.writeFile(
      path.join(root, 'translations', 'en', 'classes.json'),
      '{ broken json',
      'utf8',
    );

    const report = await runProjectValidation(root, { locale: 'en' });
    expect(report.buildable).toBe(false);
    expect(report.issues.some((i) => i.code === 'SCHEMA_INVALID')).toBe(true);
  });

  it('ignores stray non-category JSON files in translations/<locale>/ and validates fixed-stride byte limits using compact Latin encoding', async () => {
    const root = await seedValidationProject();

    // Stray exported files placed inside translations/en/ should be ignored cleanly across all core services
    await writeJsonAtomic(
      path.join(root, 'translations', 'en', 'glossary.json'),
      { schemaVersion: 1, terms: [] },
    );
    await writeJsonAtomic(
      path.join(root, 'translations', 'en', 'translations-en.json'),
      { locale: 'en', entries: [] },
    );

    await writeJsonAtomic(
      path.join(root, 'translations', 'en', 'classes.json'),
      {
        schemaVersion: CURRENT_SCHEMA_VERSION,
        locale: 'en',
        category: 'classes',
        entries: [
          {
            // "Black Knight" = 14 compact bytes <= 16 (would falsely fail under 2-byte-only 22B check)
            entryId: 'classes.cv2.00cf',
            locale: 'en',
            translatedText: 'Black Knight',
            status: 'translated',
            sourceHashAtTranslation: sha256Utf8('classes.cv2.00cf|パラディン'),
            updatedAt: '2026-12-21T19:05:00.000Z',
          },
          {
            // Truly overflows 16 compact bytes even with compact Latin
            entryId: 'classes.cv2.00d0',
            locale: 'en',
            translatedText: '[VAR:PROTAGONIST] Super Grand Knight',
            status: 'translated',
            sourceHashAtTranslation: sha256Utf8(
              'classes.cv2.00d0|[VAR:PROTAGONIST]の騎士',
            ),
            updatedAt: '2026-12-21T19:05:00.000Z',
          },
        ],
      },
    );

    const summary = await getProjectSummary(root);
    expect(summary.locales.en?.totalEntries).toBe(2);

    const queried = await queryTranslationEntries(root, { locale: 'en' });
    expect(queried.total).toBe(2);

    const report = await runProjectValidation(root, { locale: 'en' });
    expect(report.issues.some((i) => i.code === 'SCHEMA_INVALID')).toBe(false);
    expect(
      report.issues.some(
        (i) =>
          i.entryId === 'classes.cv2.00cf' && i.code === 'BYTE_LIMIT_EXCEEDED',
      ),
    ).toBe(false);
    expect(
      report.issues.some(
        (i) =>
          i.entryId === 'classes.cv2.00d0' && i.code === 'BYTE_LIMIT_EXCEEDED',
      ),
    ).toBe(true);
  });
});
