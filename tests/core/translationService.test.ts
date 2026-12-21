import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createProject } from '../../src/core/projectService';
import {
  CURRENT_SCHEMA_VERSION,
  LocaleProfileSchema,
  TranslationCategoryFileSchema,
} from '../../src/core/schemas';
import {
  readJsonFile,
  sha256Utf8,
  writeJsonAtomic,
} from '../../src/core/storage';
import {
  TranslationServiceError,
  addLocale,
  getLocaleProfile,
  listLocales,
  queryTranslationEntries,
  saveTranslationEntry,
  updateLocaleProfile,
} from '../../src/core/translationService';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'to-cv2-trans-'));
  tempDirs.push(dir);
  return dir;
}

async function seedProjectWithExtracted(): Promise<string> {
  const root = await makeTempDir();
  await createProject({ projectDir: root, name: 'Multilingual Test' });

  await writeJsonAtomic(path.join(root, 'extracted', 'classes.json'), {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    category: 'classes',
    extractedAt: '2026-12-21T17:50:00.000Z',
    entries: [
      {
        id: 'classes.bank06.1204',
        category: 'classes',
        origin: 'vanilla',
        sourceText: 'ソルジャー',
        location: { region: 'bank06_master_strings', offsetHex: '0x61b81' },
        sourceHash: sha256Utf8('classes.bank06.1204|ソルジャー'),
      },
      {
        id: 'classes.cv2.00cf',
        category: 'classes',
        origin: 'mod_cv2',
        sourceText: 'パラディン',
        location: { region: 'cv2_extended_class_names', offsetHex: '0x306240' },
        constraints: { maxBytes: 16 },
        sourceHash: sha256Utf8('classes.cv2.00cf|パラディン'),
      },
    ],
  });

  await writeJsonAtomic(path.join(root, 'translations', 'en', 'classes.json'), {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    locale: 'en',
    category: 'classes',
    entries: [
      {
        entryId: 'classes.bank06.1204',
        locale: 'en',
        translatedText: 'Soldier',
        status: 'approved',
        sourceHashAtTranslation: sha256Utf8('classes.bank06.1204|ソルジャー'),
        updatedAt: '2026-12-21T17:51:00.000Z',
        updatedBy: 'manual',
      },
      {
        entryId: 'classes.cv2.00cf',
        locale: 'en',
        translatedText: null,
        status: 'untranslated',
        updatedAt: '2026-12-21T17:51:00.000Z',
        updatedBy: 'extraction',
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

describe('translationService', () => {
  it('adds a new locale without duplicating extracted/ source files and rejects duplicates', async () => {
    const root = await seedProjectWithExtracted();

    const profile = await addLocale(root, {
      locale: 'pt-BR',
      displayName: 'Português (Brasil)',
    });
    expect(profile.locale).toBe('pt-BR');
    expect(profile.displayName).toBe('Português (Brasil)');

    const locales = await listLocales(root);
    expect(locales.map((l) => l.locale)).toEqual(['en', 'pt-BR']);

    // Extracted directory remains untouched (single source of truth)
    expect(await fs.readdir(path.join(root, 'extracted'))).toEqual([
      'classes.json',
    ]);

    // Translation stubs created for new locale linked by stable entryId
    const ptClasses = await readJsonFile(
      path.join(root, 'translations', 'pt-BR', 'classes.json'),
      TranslationCategoryFileSchema,
    );
    expect(ptClasses.entries.map((e) => e.entryId)).toEqual([
      'classes.bank06.1204',
      'classes.cv2.00cf',
    ]);
    expect(ptClasses.entries.every((e) => e.status === 'untranslated')).toBe(
      true,
    );

    await expect(
      addLocale(root, { locale: 'pt-BR', displayName: 'Duplicate' }),
    ).rejects.toThrow(TranslationServiceError);
  });

  it('queries and filters joined entries by locale, origin, status, and search text', async () => {
    const root = await seedProjectWithExtracted();

    const allEn = await queryTranslationEntries(root, { locale: 'en' });
    expect(allEn.total).toBe(2);
    expect(allEn.statusCounts.approved).toBe(1);
    expect(allEn.statusCounts.untranslated).toBe(1);

    const onlyCv2 = await queryTranslationEntries(root, {
      locale: 'en',
      origin: 'mod_cv2',
    });
    expect(onlyCv2.total).toBe(1);
    expect(onlyCv2.items[0]?.entryId).toBe('classes.cv2.00cf');
    expect(onlyCv2.items[0]?.source?.sourceText).toBe('パラディン');

    const bySearch = await queryTranslationEntries(root, {
      locale: 'en',
      search: 'soldier',
    });
    expect(bySearch.total).toBe(1);
    expect(bySearch.items[0]?.entryId).toBe('classes.bank06.1204');
  });

  it('saves manual entry edits atomically and records sourceHashAtTranslation', async () => {
    const root = await seedProjectWithExtracted();

    const saved = await saveTranslationEntry(root, {
      locale: 'en',
      category: 'classes',
      entryId: 'classes.cv2.00cf',
      translatedText: 'Paladin',
      status: 'translated',
      notes: 'Matches CV2 readme',
    });

    expect(saved.translatedText).toBe('Paladin');
    expect(saved.status).toBe('translated');
    expect(saved.notes).toBe('Matches CV2 readme');
    expect(saved.updatedBy).toBe('manual');
    expect(saved.sourceHashAtTranslation).toBe(
      sha256Utf8('classes.cv2.00cf|パラディン'),
    );

    const persisted = await readJsonFile(
      path.join(root, 'translations', 'en', 'classes.json'),
      TranslationCategoryFileSchema,
    );
    const found = persisted.entries.find(
      (e) => e.entryId === 'classes.cv2.00cf',
    );
    expect(found?.translatedText).toBe('Paladin');
  });

  it('reads and updates locale technical profiles atomically with backup snapshots', async () => {
    const root = await seedProjectWithExtracted();

    const current = await getLocaleProfile(root, 'en');
    expect(current.displayName).toBe('English');

    const updated = await updateLocaleProfile(root, 'en', {
      characterTable: {
        profileName: 'to_cv2_en_vwf',
        allowedCharacters: 'A-Za-z0-9 .,!?:;-',
        notes: 'ASCII half-width table',
      },
      textLimits: {
        defaultMaxBytes: 16,
        defaultMaxCharsPerLine: 28,
        defaultMaxLines: 3,
      },
    });

    expect(updated.characterTable.profileName).toBe('to_cv2_en_vwf');
    expect(updated.textLimits.defaultMaxBytes).toBe(16);

    const onDisk = await readJsonFile(
      path.join(root, 'translations', 'en', 'locale.json'),
      LocaleProfileSchema,
    );
    expect(onDisk).toEqual(updated);
  });
});
