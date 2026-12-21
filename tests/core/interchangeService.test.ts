import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { upsertGlossaryTerm } from '../../src/core/glossaryService';
import {
  applyTranslationImport,
  generateExportPackage,
  previewTranslationImport,
} from '../../src/core/interchangeService';
import { createProject } from '../../src/core/projectService';
import {
  CURRENT_SCHEMA_VERSION,
  TranslationCategoryFileSchema,
} from '../../src/core/schemas';
import {
  readJsonFile,
  sha256Utf8,
  writeJsonAtomic,
} from '../../src/core/storage';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'to-cv2-interchange-'));
  tempDirs.push(dir);
  return dir;
}

async function seedProject(): Promise<string> {
  const root = await makeTempDir();
  await createProject({ projectDir: root, name: 'Interchange Project' });

  await writeJsonAtomic(path.join(root, 'extracted', 'classes.json'), {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    category: 'classes',
    extractedAt: '2026-12-21T18:00:00.000Z',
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
        sourceText: 'ブラックナイト',
        location: { region: 'cv2_extended_class_names', offsetHex: '0x306251' },
        constraints: { maxBytes: 16 },
        sourceHash: sha256Utf8('classes.cv2.00d0|ブラックナイト'),
      },
    ],
  });

  await writeJsonAtomic(path.join(root, 'translations', 'en', 'classes.json'), {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    locale: 'en',
    category: 'classes',
    entries: [
      {
        entryId: 'classes.cv2.00cf',
        locale: 'en',
        translatedText: 'Paladin',
        status: 'approved',
        updatedAt: '2026-12-21T18:00:00.000Z',
        updatedBy: 'manual',
      },
      {
        entryId: 'classes.cv2.00d0',
        locale: 'en',
        translatedText: null,
        status: 'untranslated',
        updatedAt: '2026-12-21T18:00:00.000Z',
        updatedBy: 'extraction',
      },
    ],
  });

  await upsertGlossaryTerm(root, {
    id: 'term.knight',
    sourceTerm: 'ナイト',
    category: 'class',
    translations: { en: ['Knight'] },
    doNotTranslate: false,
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

describe('interchangeService', () => {
  it('exports self-contained JSON, CSV, and XLIFF packages with glossary and instructions', async () => {
    const projectDir = await seedProject();

    for (const format of ['json_package', 'csv', 'xliff'] as const) {
      const outDir = await makeTempDir();
      const result = await generateExportPackage(projectDir, {
        locale: 'en',
        format,
        outputDir: outDir,
        status: 'untranslated',
      });

      expect(result.entryCount).toBe(1);
      expect(result.glossaryCount).toBe(1);
      expect(result.filesWritten).toContain('README_INSTRUCTIONS.md');
      expect(result.filesWritten).toContain('glossary.json');

      const instructions = await fs.readFile(
        path.join(outDir, 'README_INSTRUCTIONS.md'),
        'utf8',
      );
      expect(instructions).toContain('Tactics Ogre');
      expect(instructions).toContain('entryId');
    }
  });

  it('previews imports flagging conflicts, unknown IDs, and duplicates without mutating files, then applies with backup', async () => {
    const projectDir = await seedProject();
    const importDir = await makeTempDir();

    // Craft an external JSON import containing:
    // - 1 conflicting update (00cf already has "Paladin")
    // - 1 clean new translation (00d0 was null)
    // - 1 unknown ID (classes.cv2.9999)
    // - 1 duplicate ID pair (classes.cv2.dup)
    const importPath = path.join(importDir, 'ai-response.json');
    await fs.writeFile(
      importPath,
      JSON.stringify({
        entries: [
          {
            entryId: 'classes.cv2.00cf',
            translatedText: 'Holy Paladin',
            status: 'translated',
          },
          {
            entryId: 'classes.cv2.00d0',
            translatedText: 'Black Knight',
            status: 'translated',
          },
          {
            entryId: 'classes.cv2.9999',
            translatedText: 'Ghost Class',
            status: 'translated',
          },
          {
            entryId: 'classes.cv2.dup',
            translatedText: 'First',
          },
          {
            entryId: 'classes.cv2.dup',
            translatedText: 'Second',
          },
        ],
      }),
      'utf8',
    );

    const preview = await previewTranslationImport(projectDir, {
      locale: 'en',
      filePath: importPath,
    });

    expect(preview.updates).toHaveLength(2);
    expect(preview.conflictCount).toBe(1);
    expect(preview.unknownIds).toEqual(['classes.cv2.9999']);
    expect(preview.duplicateIds).toEqual(['classes.cv2.dup']);

    // Preview must NOT have modified translations/en/classes.json
    const beforeApply = await readJsonFile(
      path.join(projectDir, 'translations', 'en', 'classes.json'),
      TranslationCategoryFileSchema,
    );
    expect(
      beforeApply.entries.find((e) => e.entryId === 'classes.cv2.00d0')
        ?.translatedText,
    ).toBeNull();

    // Apply with overwriteConflicts: false -> applies clean update only and creates backup
    const appliedNoOverwrite = await applyTranslationImport(projectDir, {
      locale: 'en',
      filePath: importPath,
      overwriteConflicts: false,
    });
    expect(appliedNoOverwrite.appliedCount).toBe(1);
    expect(appliedNoOverwrite.skippedConflicts).toBe(1);
    expect(appliedNoOverwrite.backupDir).toBeTruthy();

    const afterSafeApply = await readJsonFile(
      path.join(projectDir, 'translations', 'en', 'classes.json'),
      TranslationCategoryFileSchema,
    );
    expect(
      afterSafeApply.entries.find((e) => e.entryId === 'classes.cv2.00cf')
        ?.translatedText,
    ).toBe('Paladin');
    expect(
      afterSafeApply.entries.find((e) => e.entryId === 'classes.cv2.00d0')
        ?.translatedText,
    ).toBe('Black Knight');
    expect(
      afterSafeApply.entries.find((e) => e.entryId === 'classes.cv2.00d0')
        ?.updatedBy,
    ).toBe('import:json');

    // Apply with overwriteConflicts: true -> overwrites conflicting 00cf
    const appliedOverwrite = await applyTranslationImport(projectDir, {
      locale: 'en',
      filePath: importPath,
      overwriteConflicts: true,
    });
    expect(appliedOverwrite.appliedCount).toBe(1);
    expect(appliedOverwrite.skippedConflicts).toBe(0);

    const afterOverwrite = await readJsonFile(
      path.join(projectDir, 'translations', 'en', 'classes.json'),
      TranslationCategoryFileSchema,
    );
    expect(
      afterOverwrite.entries.find((e) => e.entryId === 'classes.cv2.00cf')
        ?.translatedText,
    ).toBe('Holy Paladin');
  });

  it('round-trips CSV and XLIFF exports back through preview and apply', async () => {
    const projectDir = await seedProject();

    // CSV round-trip
    const csvDir = await makeTempDir();
    await generateExportPackage(projectDir, {
      locale: 'en',
      format: 'csv',
      outputDir: csvDir,
      status: 'untranslated',
    });
    const csvFile = path.join(csvDir, 'translations-en.csv');
    const csvRaw = await fs.readFile(csvFile, 'utf8');
    await fs.writeFile(
      csvFile,
      csvRaw.replace(',,untranslated,', ',Dark Knight,translated,'),
      'utf8',
    );

    const csvApplied = await applyTranslationImport(projectDir, {
      locale: 'en',
      filePath: csvFile,
      overwriteConflicts: false,
    });
    expect(csvApplied.appliedCount).toBe(1);

    // XLIFF round-trip updating the same entry
    const xlfDir = await makeTempDir();
    await generateExportPackage(projectDir, {
      locale: 'en',
      format: 'xliff',
      outputDir: xlfDir,
    });
    const xlfFile = path.join(xlfDir, 'translations-en.xlf');
    const xlfRaw = await fs.readFile(xlfFile, 'utf8');
    await fs.writeFile(
      xlfFile,
      xlfRaw.replace('>Dark Knight<', '>Black Knight<'),
      'utf8',
    );

    const xlfApplied = await applyTranslationImport(projectDir, {
      locale: 'en',
      filePath: xlfFile,
      overwriteConflicts: true,
    });
    expect(xlfApplied.appliedCount).toBe(1);

    const finalDoc = await readJsonFile(
      path.join(projectDir, 'translations', 'en', 'classes.json'),
      TranslationCategoryFileSchema,
    );
    expect(
      finalDoc.entries.find((e) => e.entryId === 'classes.cv2.00d0')
        ?.translatedText,
    ).toBe('Black Knight');
  });
});
