import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ExtractionError,
  type ExtractionAdapter,
} from '../../src/adapters/extractionAdapter';
import { createIpsPatch } from '../../src/adapters/patchAdapter';
import {
  EXPECTED_BASE_ROM,
  recalculateSnesLoRomChecksum,
} from '../../src/adapters/romInspector';
import {
  getExtractionStatus,
  runProjectExtraction,
} from '../../src/core/extractionService';
import { createProject } from '../../src/core/projectService';
import {
  CURRENT_SCHEMA_VERSION,
  ExtractedCategoryFileSchema,
  TranslationCategoryFileSchema,
  type SourceTextEntry,
} from '../../src/core/schemas';
import {
  registerBaseRom,
  registerModPatch,
} from '../../src/core/sourceVerificationService';
import {
  readJsonFile,
  sha256Utf8,
  writeJsonAtomic,
} from '../../src/core/storage';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'to-cv2-extract-'));
  tempDirs.push(dir);
  return dir;
}

async function setupVerifiedProject(): Promise<{
  projectDir: string;
}> {
  const projectDir = await makeTempDir();
  const sourceDir = await makeTempDir();
  await createProject({ projectDir, name: 'Extract Test Project' });

  const rom = new Uint8Array(EXPECTED_BASE_ROM.sizeBytes);
  const h = 0x7fc0;
  for (let i = 0; i < EXPECTED_BASE_ROM.title.length; i += 1) {
    rom[h + i] = EXPECTED_BASE_ROM.title.charCodeAt(i);
  }
  rom[h + 0x15] = EXPECTED_BASE_ROM.mapMode;
  rom[h + 0x16] = 0x02;
  rom[h + 0x17] = 0x0c;
  rom[h + 0x18] = 0x03;
  rom[h + 0x19] = EXPECTED_BASE_ROM.country;
  rom[h + 0x1b] = EXPECTED_BASE_ROM.version;
  const validRom = recalculateSnesLoRomChecksum(rom);
  const romSha = crypto.createHash('sha256').update(validRom).digest('hex');
  const romPath = path.join(sourceDir, 'base.sfc');
  await fs.writeFile(romPath, validRom);

  const expanded = new Uint8Array(4 * 1024 * 1024);
  expanded.set(validRom);
  const ips = createIpsPatch(validRom, expanded);
  const ipsSha = crypto.createHash('sha256').update(ips).digest('hex');
  const ipsPath = path.join(sourceDir, 'TO_CV2_v166.ips');
  await fs.writeFile(ipsPath, ips);

  await registerBaseRom(projectDir, romPath, { expectedSha256: romSha });
  await registerModPatch(projectDir, ipsPath, { expectedSha256: ipsSha });

  return { projectDir };
}

function makeStubEntry(
  id: string,
  category: SourceTextEntry['category'],
  sourceText: string,
): SourceTextEntry {
  return {
    id,
    category,
    origin: 'mod_cv2',
    sourceText,
    location: {
      region: 'stub_region',
      offsetHex: '0x306240',
    },
    sourceHash: sha256Utf8(`${id}|${sourceText}`),
  };
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe('extractionService', () => {
  it('refuses extraction when source ROM and mod patch are not verified', async () => {
    const projectDir = await makeTempDir();
    await createProject({ projectDir, name: 'Unverified Project' });

    await expect(runProjectExtraction(projectDir)).rejects.toThrow(
      ExtractionError,
    );
  });

  it('extracts categorized JSON files, seeds default locale stubs, and preserves existing translations on re-extraction', async () => {
    const { projectDir } = await setupVerifiedProject();

    const firstEntries: SourceTextEntry[] = [
      makeStubEntry('classes.cv2.00cf', 'classes', 'パラディン'),
      makeStubEntry('classes.cv2.00d0', 'classes', 'ブラックナイト'),
      makeStubEntry('items.cv2.00d9', 'items', '『名誉』のカード'),
    ];

    const adapterV1: ExtractionAdapter = {
      name: 'stub-extractor',
      version: '1.0.0',
      extract: () => ({
        entries: firstEntries,
        warnings: ['Stub warning'],
        logs: ['Extracted 3 entries'],
      }),
    };

    const run1 = await runProjectExtraction(projectDir, { adapter: adapterV1 });
    expect(run1.totalEntries).toBe(3);
    expect(run1.diff.addedIds.sort()).toEqual([
      'classes.cv2.00cf',
      'classes.cv2.00d0',
      'items.cv2.00d9',
    ]);
    expect(run1.diff.changedIds).toEqual([]);
    expect(run1.diff.removedIds).toEqual([]);

    const extractedClasses = await readJsonFile(
      path.join(projectDir, 'extracted', 'classes.json'),
      ExtractedCategoryFileSchema,
    );
    expect(extractedClasses.entries).toHaveLength(2);

    // User translates classes.cv2.00cf manually in translations/en/classes.json
    const enClassesPath = path.join(
      projectDir,
      'translations',
      'en',
      'classes.json',
    );
    await writeJsonAtomic(enClassesPath, {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      locale: 'en',
      category: 'classes',
      entries: [
        {
          entryId: 'classes.cv2.00cf',
          locale: 'en',
          translatedText: 'Paladin',
          status: 'approved',
          updatedAt: '2026-12-21T17:45:00.000Z',
          updatedBy: 'manual',
        },
        {
          entryId: 'classes.cv2.00d0',
          locale: 'en',
          translatedText: 'Black Knight',
          status: 'translated',
          updatedAt: '2026-12-21T17:45:00.000Z',
          updatedBy: 'manual',
        },
      ],
    });

    // Re-run extraction: 00cf unchanged, 00d0 removed, 00d1 added, items 00d9 changed
    const secondEntries: SourceTextEntry[] = [
      makeStubEntry('classes.cv2.00cf', 'classes', 'パラディン'),
      makeStubEntry('classes.cv2.00d1', 'classes', 'ヘルナイト'),
      makeStubEntry('items.cv2.00d9', 'items', '『名誉』のカード改'),
    ];
    const adapterV2: ExtractionAdapter = {
      name: 'stub-extractor',
      version: '1.1.0',
      extract: () => ({
        entries: secondEntries,
        warnings: [],
        logs: ['Re-extracted 3 entries'],
      }),
    };

    const run2 = await runProjectExtraction(projectDir, { adapter: adapterV2 });
    expect(run2.diff.addedIds).toEqual(['classes.cv2.00d1']);
    expect(run2.diff.changedIds).toEqual(['items.cv2.00d9']);
    expect(run2.diff.removedIds).toEqual(['classes.cv2.00d0']);

    // Existing translations must NEVER be silently deleted or overwritten
    const enClassesAfter = await readJsonFile(
      enClassesPath,
      TranslationCategoryFileSchema,
    );
    const byId = new Map(enClassesAfter.entries.map((e) => [e.entryId, e]));
    expect(byId.get('classes.cv2.00cf')?.translatedText).toBe('Paladin');
    expect(byId.get('classes.cv2.00cf')?.status).toBe('approved');
    expect(byId.get('classes.cv2.00d0')?.translatedText).toBe('Black Knight');
    expect(byId.get('classes.cv2.00d1')?.translatedText).toBeNull();
    expect(byId.get('classes.cv2.00d1')?.status).toBe('untranslated');

    const status = await getExtractionStatus(projectDir);
    expect(status.hasExtractedData).toBe(true);
    expect(status.totalEntries).toBe(3);
    expect(status.categories.map((c) => c.category).sort()).toEqual([
      'classes',
      'items',
    ]);
  });

  it('aborts cleanly without corrupting prior extracted files when adapter throws', async () => {
    const { projectDir } = await setupVerifiedProject();
    const okAdapter: ExtractionAdapter = {
      name: 'ok',
      version: '1.0.0',
      extract: () => ({
        entries: [makeStubEntry('classes.cv2.00cf', 'classes', 'パラディン')],
        warnings: [],
        logs: [],
      }),
    };
    await runProjectExtraction(projectDir, { adapter: okAdapter });

    const brokenAdapter: ExtractionAdapter = {
      name: 'broken',
      version: '1.0.0',
      extract: () => {
        throw new ExtractionError('PARSE_FAILED', 'Simulated adapter failure');
      },
    };

    await expect(
      runProjectExtraction(projectDir, { adapter: brokenAdapter }),
    ).rejects.toThrow(ExtractionError);

    // Previous valid extraction remains intact
    const intact = await readJsonFile(
      path.join(projectDir, 'extracted', 'classes.json'),
      ExtractedCategoryFileSchema,
    );
    expect(intact.entries).toHaveLength(1);
    expect(intact.entries[0]?.sourceText).toBe('パラディン');
  });
});
