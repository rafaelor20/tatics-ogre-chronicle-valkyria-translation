import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CURRENT_SCHEMA_VERSION,
  GlossaryFileSchema,
  LocaleProfileSchema,
  ProjectSchema,
} from '../../src/core/schemas';
import {
  ProjectServiceError,
  createProject,
  getProjectSummary,
  openProject,
  updateProjectSettings,
} from '../../src/core/projectService';
import { readJsonFile, writeJsonAtomic } from '../../src/core/storage';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'to-cv2-project-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe('projectService', () => {
  it('creates a new project with default English locale, glossary, directories, and JSON schemas', async () => {
    const root = await makeTempDir();

    const created = await createProject({
      projectDir: root,
      name: 'Chronicle Valkyria EN',
    });

    expect(created.name).toBe('Chronicle Valkyria EN');
    expect(created.locales).toEqual(['en']);
    expect(created.defaultLocale).toBe('en');
    expect(created.targetGame).toEqual({
      game: 'Tactics Ogre (SNES v1.2)',
      mod: 'Chronicle Valkyria 1.66 (TO_CV2_v166)',
    });

    const projectFromDisk = await readJsonFile(
      path.join(root, 'project.json'),
      ProjectSchema,
    );
    expect(projectFromDisk).toEqual(created);

    const localeProfile = await readJsonFile(
      path.join(root, 'translations', 'en', 'locale.json'),
      LocaleProfileSchema,
    );
    expect(localeProfile.locale).toBe('en');
    expect(localeProfile.displayName).toBe('English');

    const glossary = await readJsonFile(
      path.join(root, 'metadata', 'glossary.json'),
      GlossaryFileSchema,
    );
    expect(glossary.terms).toEqual([]);

    for (const dirName of [
      'extracted',
      'translations/en',
      'metadata',
      'schemas',
      'builds',
      'patches',
    ]) {
      const stat = await fs.stat(path.join(root, dirName));
      expect(stat.isDirectory()).toBe(true);
    }

    const schemaFiles = await fs.readdir(path.join(root, 'schemas'));
    expect(schemaFiles.sort()).toEqual([
      'build-manifest.schema.json',
      'extracted-category.schema.json',
      'glossary.schema.json',
      'locale-profile.schema.json',
      'project.schema.json',
      'translation-category.schema.json',
    ]);
  });

  it('refuses to overwrite an existing project when createProject is called again', async () => {
    const root = await makeTempDir();
    await createProject({ projectDir: root, name: 'First Project' });

    await expect(
      createProject({ projectDir: root, name: 'Second Project' }),
    ).rejects.toThrow(ProjectServiceError);
  });

  it('opens an existing project without mutating files on disk', async () => {
    const root = await makeTempDir();
    const created = await createProject({
      projectDir: root,
      name: 'Read-Only Open Check',
    });

    const rawBefore = await fs.readFile(
      path.join(root, 'project.json'),
      'utf8',
    );
    const opened = await openProject(root);
    const rawAfter = await fs.readFile(path.join(root, 'project.json'), 'utf8');

    expect(opened).toEqual(created);
    expect(rawAfter).toBe(rawBefore);
  });

  it('computes project summary counts across extracted entries, translations, and glossary', async () => {
    const root = await makeTempDir();
    await createProject({ projectDir: root, name: 'Summary Project' });

    const sha =
      'e5f123142d3239da71be8cee1891f92b8074dea8324186562c5ff3144fa76cd3';

    await writeJsonAtomic(path.join(root, 'extracted', 'classes.json'), {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      category: 'classes',
      extractedAt: '2026-12-21T17:10:00.000Z',
      entries: [
        {
          id: 'classes.cv2.00cf',
          category: 'classes',
          origin: 'mod_cv2',
          sourceText: 'パラディン',
          location: {
            region: 'cv2_extended_class_names',
            offsetHex: '0x306240',
          },
          sourceHash: sha,
        },
        {
          id: 'classes.cv2.00d0',
          category: 'classes',
          origin: 'mod_cv2',
          sourceText: 'ブラックナイト',
          location: {
            region: 'cv2_extended_class_names',
            offsetHex: '0x306251',
          },
          sourceHash: sha,
        },
      ],
    });

    await writeJsonAtomic(
      path.join(root, 'translations', 'en', 'classes.json'),
      {
        schemaVersion: CURRENT_SCHEMA_VERSION,
        locale: 'en',
        category: 'classes',
        entries: [
          {
            entryId: 'classes.cv2.00cf',
            locale: 'en',
            translatedText: 'Paladin',
            status: 'approved',
            updatedAt: '2026-12-21T17:12:00.000Z',
          },
          {
            entryId: 'classes.cv2.00d0',
            locale: 'en',
            translatedText: null,
            status: 'untranslated',
            updatedAt: '2026-12-21T17:12:00.000Z',
          },
        ],
      },
    );

    await writeJsonAtomic(path.join(root, 'metadata', 'glossary.json'), {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      terms: [
        {
          id: 'term.paladin',
          sourceTerm: 'パラディン',
          translations: { en: ['Paladin'] },
          doNotTranslate: false,
        },
      ],
    });

    const summary = await getProjectSummary(root);

    expect(summary.projectDir).toBe(path.resolve(root));
    expect(summary.sourceVerification).toEqual({
      baseRomVerified: false,
      modPatchVerified: false,
    });
    expect(summary.extractedCategoryCount).toBe(1);
    expect(summary.extractedEntryCount).toBe(2);
    expect(summary.glossaryTermCount).toBe(1);
    expect(summary.locales.en).toEqual({
      totalEntries: 2,
      statusCounts: {
        untranslated: 1,
        translated: 0,
        in_review: 0,
        approved: 1,
        error: 0,
      },
    });
  });

  it('updates project settings atomically with a backup snapshot and rejects invalid settings', async () => {
    const root = await makeTempDir();
    await createProject({ projectDir: root, name: 'Original Name' });

    const updated = await updateProjectSettings(root, {
      name: 'Renamed Project',
      toolConfig: {
        patchFormats: ['bps', 'ips'],
        patchTargetMode: 'clean_base_rom',
      },
      externalApps: [
        {
          id: 'vscode',
          name: 'VS Code',
          executablePath: '/usr/bin/code',
          argsTemplate: ['{file}'],
        },
      ],
    });

    expect(updated.name).toBe('Renamed Project');
    expect(updated.toolConfig.patchFormats).toEqual(['bps', 'ips']);
    expect(updated.toolConfig.patchTargetMode).toBe('clean_base_rom');
    expect(updated.externalApps).toHaveLength(1);

    const backups = await fs.readdir(path.join(root, '.workbench', 'backups'));
    expect(backups.length).toBe(1);

    await expect(
      updateProjectSettings(root, { defaultLocale: 'ja' }),
    ).rejects.toThrow(ProjectServiceError);
  });
});
