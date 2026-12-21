import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createProject } from '../../src/core/projectService';
import {
  CURRENT_SCHEMA_VERSION,
  TranslationCategoryFileSchema,
} from '../../src/core/schemas';
import { readJsonFile, writeJsonAtomic } from '../../src/core/storage';
import {
  ProjectSyncTracker,
  detectExternalSyncDiff,
  resolveFileConflict,
  scanProjectFiles,
} from '../../src/core/syncService';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'to-cv2-sync-'));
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

describe('syncService', () => {
  it('scans valid project files and detects clean external edits vs. dirty conflicts', async () => {
    const root = await makeTempDir();
    await createProject({ projectDir: root, name: 'Sync Project' });

    const transRel = 'translations/en/classes.json';
    const transAbs = path.join(root, transRel);
    await writeJsonAtomic(transAbs, {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      locale: 'en',
      category: 'classes',
      entries: [
        {
          entryId: 'classes.cv2.00cf',
          locale: 'en',
          translatedText: 'Paladin',
          status: 'translated',
          updatedAt: '2026-12-21T18:00:00.000Z',
        },
      ],
    });

    const scan1 = await scanProjectFiles(root);
    expect(scan1.invalidFiles).toEqual([]);
    expect(scan1.validFiles[transRel]).toBeDefined();

    // Simulate external edit in VS Code
    await writeJsonAtomic(transAbs, {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      locale: 'en',
      category: 'classes',
      entries: [
        {
          entryId: 'classes.cv2.00cf',
          locale: 'en',
          translatedText: 'Holy Paladin',
          status: 'in_review',
          updatedAt: '2026-12-21T18:05:00.000Z',
        },
      ],
    });

    const scan2 = await scanProjectFiles(root);

    // Case A: No unsaved in-app edits -> clean reload
    const cleanDiff = detectExternalSyncDiff(scan1.validFiles, scan2, []);
    expect(cleanDiff.reloadedFiles).toEqual([transRel]);
    expect(cleanDiff.conflicts).toEqual([]);

    // Case B: File has unsaved in-app edits -> conflict flagged, NOT silently overwritten
    const conflictDiff = detectExternalSyncDiff(scan1.validFiles, scan2, [
      transRel,
    ]);
    expect(conflictDiff.conflicts).toEqual([transRel]);
    expect(conflictDiff.reloadedFiles).toEqual([]);
  });

  it('reports malformed external JSON and schema violations without crashing or overwriting disk file', async () => {
    const root = await makeTempDir();
    await createProject({ projectDir: root, name: 'Broken External Edit' });

    const glossaryAbs = path.join(root, 'metadata', 'glossary.json');
    const brokenRaw = '{ "schemaVersion": 1, "terms": [ BROKEN';
    await fs.writeFile(glossaryAbs, brokenRaw, 'utf8');

    const scan = await scanProjectFiles(root);
    expect(scan.invalidFiles).toHaveLength(1);
    expect(scan.invalidFiles[0]?.relativePath).toBe('metadata/glossary.json');
    expect(scan.invalidFiles[0]?.code).toBe('INVALID_JSON');

    // Disk file must remain untouched
    expect(await fs.readFile(glossaryAbs, 'utf8')).toBe(brokenRaw);
  });

  it('resolves conflicts by reloading from disk or backing up disk copy before keeping local edits', async () => {
    const root = await makeTempDir();
    await createProject({ projectDir: root, name: 'Conflict Resolve' });

    const transRel = 'translations/en/classes.json';
    const transAbs = path.join(root, transRel);
    const diskDoc = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      locale: 'en',
      category: 'classes' as const,
      entries: [
        {
          entryId: 'classes.cv2.00cf',
          locale: 'en',
          translatedText: 'External Version',
          status: 'translated' as const,
          updatedAt: '2026-12-21T18:05:00.000Z',
        },
      ],
    };
    await writeJsonAtomic(transAbs, diskDoc);

    // Reload from disk keeps disk content untouched
    const reloaded = await resolveFileConflict(root, {
      relativePath: transRel,
      resolution: 'reload_disk',
    });
    expect(reloaded.resolution).toBe('reload_disk');
    const afterReload = await readJsonFile(
      transAbs,
      TranslationCategoryFileSchema,
    );
    expect(afterReload.entries[0]?.translatedText).toBe('External Version');

    // Keep local backs up external copy first, then writes local content atomically
    const localDoc = {
      ...diskDoc,
      entries: [
        {
          entryId: 'classes.cv2.00cf',
          locale: 'en',
          translatedText: 'Local In-App Version',
          status: 'approved' as const,
          updatedAt: '2026-12-21T18:06:00.000Z',
        },
      ],
    };
    const kept = await resolveFileConflict(root, {
      relativePath: transRel,
      resolution: 'keep_local',
      localData: localDoc,
    });
    expect(kept.resolution).toBe('keep_local');
    expect(kept.backupDir).toBeTruthy();

    const afterKeep = await readJsonFile(
      transAbs,
      TranslationCategoryFileSchema,
    );
    expect(afterKeep.entries[0]?.translatedText).toBe('Local In-App Version');

    const backedUp = await readJsonFile(
      path.join(kept.backupDir ?? '', transRel),
      TranslationCategoryFileSchema,
    );
    expect(backedUp.entries[0]?.translatedText).toBe('External Version');
  });

  it('tracks live external filesystem changes via ProjectSyncTracker', async () => {
    const root = await makeTempDir();
    await createProject({ projectDir: root, name: 'Live Watcher Test' });

    const tracker = new ProjectSyncTracker(root);
    await tracker.initialize();

    const glossaryAbs = path.join(root, 'metadata', 'glossary.json');
    await writeJsonAtomic(glossaryAbs, {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      terms: [
        {
          id: 'term.denim',
          sourceTerm: 'デニム',
          translations: { en: ['Denam'] },
          doNotTranslate: false,
        },
      ],
    });

    const diff = await tracker.checkNow([]);
    expect(diff.reloadedFiles).toContain('metadata/glossary.json');
    expect(diff.invalidFiles).toEqual([]);

    // After accepting snapshot, subsequent check reports zero changes
    const diff2 = await tracker.checkNow([]);
    expect(diff2.reloadedFiles).toEqual([]);
    expect(diff2.conflicts).toEqual([]);

    await tracker.stop();
  });
});
