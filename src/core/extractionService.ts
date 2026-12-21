import fs from 'node:fs/promises';
import path from 'node:path';
import {
  ExtractionError,
  ToCv2ExtractionAdapter,
  type ExtractionAdapter,
} from '../adapters/extractionAdapter';
import { applyIpsPatch } from '../adapters/patchAdapter';
import { openProject } from './projectService';
import {
  CURRENT_SCHEMA_VERSION,
  ExtractedCategoryFileSchema,
  TranslationCategoryFileSchema,
  type ExtractedCategoryFile,
  type SourceTextEntry,
  type TextCategory,
  type TranslationCategoryFile,
  type TranslationEntry,
} from './schemas';
import {
  createBackupSnapshot,
  readJsonFile,
  resolveSafeProjectPath,
  writeJsonAtomic,
  writeTextAtomic,
} from './storage';

export interface CategoryExtractionCount {
  readonly category: TextCategory;
  readonly total: number;
  readonly vanilla: number;
  readonly modModified: number;
  readonly modCv2: number;
}

export interface ExtractionDiffSummary {
  readonly addedIds: string[];
  readonly changedIds: string[];
  readonly removedIds: string[];
}

export interface ExtractionRunResult {
  readonly adapterName: string;
  readonly adapterVersion: string;
  readonly extractedAt: string;
  readonly totalEntries: number;
  readonly categories: CategoryExtractionCount[];
  readonly diff: ExtractionDiffSummary;
  readonly warnings: string[];
  readonly logs: string[];
  readonly logPath: string;
}

export interface ExtractionStatus {
  readonly hasExtractedData: boolean;
  readonly lastExtractedAt: string | null;
  readonly totalEntries: number;
  readonly categories: CategoryExtractionCount[];
}

async function listJsonFiles(dirPath: string): Promise<string[]> {
  try {
    const items = await fs.readdir(dirPath, { withFileTypes: true });
    return items
      .filter((item) => item.isFile() && item.name.endsWith('.json'))
      .map((item) => item.name)
      .sort();
  } catch {
    return [];
  }
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

function summarizeCategories(
  grouped: Map<TextCategory, SourceTextEntry[]>,
): CategoryExtractionCount[] {
  const counts: CategoryExtractionCount[] = [];
  for (const category of Array.from(grouped.keys()).sort()) {
    const list = grouped.get(category) ?? [];
    let vanilla = 0;
    let modModified = 0;
    let modCv2 = 0;
    for (const entry of list) {
      if (entry.origin === 'vanilla') vanilla += 1;
      else if (entry.origin === 'mod_modified') modModified += 1;
      else modCv2 += 1;
    }
    counts.push({
      category,
      total: list.length,
      vanilla,
      modModified,
      modCv2,
    });
  }
  return counts;
}

export async function runProjectExtraction(
  projectDir: string,
  options?: { adapter?: ExtractionAdapter },
): Promise<ExtractionRunResult> {
  const resolvedRoot = path.resolve(projectDir);
  const project = await openProject(resolvedRoot);

  const baseRom = project.sourceFiles.baseRom;
  const modPatch = project.sourceFiles.modPatch;
  if (!baseRom?.verified || !modPatch?.verified) {
    throw new ExtractionError(
      'PREREQUISITES_NOT_VERIFIED',
      'Both the base Tactics Ogre (J) (V1.2) ROM and TO_CV2_v166.ips must be registered and verified before extracting text.',
    );
  }

  const [baseRomBytes, modPatchBytes] = await Promise.all([
    fs.readFile(baseRom.path),
    fs.readFile(modPatch.path),
  ]);

  // Patch strictly in memory; never modify user source files.
  const cv2RomBytes = applyIpsPatch(baseRomBytes, modPatchBytes);

  const adapter = options?.adapter ?? new ToCv2ExtractionAdapter();
  const adapterOutput = adapter.extract({ baseRomBytes, cv2RomBytes });

  const grouped = new Map<TextCategory, SourceTextEntry[]>();
  for (const entry of adapterOutput.entries) {
    const list = grouped.get(entry.category) ?? [];
    list.push(entry);
    grouped.set(entry.category, list);
  }
  for (const list of grouped.values()) {
    list.sort((a, b) => a.id.localeCompare(b.id));
  }

  // Load previous extracted entries for idempotent diffing
  const extractedDir = resolveSafeProjectPath(resolvedRoot, 'extracted');
  const existingExtractedFiles = await listJsonFiles(extractedDir);
  const previousById = new Map<string, SourceTextEntry>();
  for (const fileName of existingExtractedFiles) {
    const prev = await readJsonFile(
      resolveSafeProjectPath(resolvedRoot, `extracted/${fileName}`),
      ExtractedCategoryFileSchema,
    );
    for (const entry of prev.entries) {
      previousById.set(entry.id, entry);
    }
  }

  const currentById = new Map<string, SourceTextEntry>();
  for (const entry of adapterOutput.entries) {
    currentById.set(entry.id, entry);
  }

  const addedIds: string[] = [];
  const changedIds: string[] = [];
  const removedIds: string[] = [];

  for (const [id, currentEntry] of currentById.entries()) {
    const prevEntry = previousById.get(id);
    if (!prevEntry) {
      addedIds.push(id);
    } else if (prevEntry.sourceHash !== currentEntry.sourceHash) {
      changedIds.push(id);
    }
  }
  for (const prevId of previousById.keys()) {
    if (!currentById.has(prevId)) {
      removedIds.push(prevId);
    }
  }

  addedIds.sort();
  changedIds.sort();
  removedIds.sort();

  // Create recoverable backup before mutating any existing extracted or translation files
  const filesToBackup: string[] = existingExtractedFiles.map(
    (name) => `extracted/${name}`,
  );
  for (const locale of project.locales) {
    for (const category of grouped.keys()) {
      filesToBackup.push(`translations/${locale}/${category}.json`);
    }
  }
  if (filesToBackup.length > 0 && existingExtractedFiles.length > 0) {
    await createBackupSnapshot(resolvedRoot, filesToBackup, 'pre-extraction');
  }

  const extractedAt = new Date().toISOString();

  // Write validated extracted/<category>.json atomically
  for (const [category, entries] of grouped.entries()) {
    const extractedFile: ExtractedCategoryFile =
      ExtractedCategoryFileSchema.parse({
        schemaVersion: CURRENT_SCHEMA_VERSION,
        category,
        extractedAt,
        entries,
      });
    await writeJsonAtomic(
      resolveSafeProjectPath(resolvedRoot, `extracted/${category}.json`),
      extractedFile,
    );
  }

  // Reconcile translations/<locale>/<category>.json preserving ALL existing translations
  for (const locale of project.locales) {
    for (const [category, sourceEntries] of grouped.entries()) {
      const relTransPath = `translations/${locale}/${category}.json`;
      const absTransPath = resolveSafeProjectPath(resolvedRoot, relTransPath);

      const existingMap = new Map<string, TranslationEntry>();
      if (await fileExists(absTransPath)) {
        const existingFile = await readJsonFile(
          absTransPath,
          TranslationCategoryFileSchema,
        );
        for (const item of existingFile.entries) {
          existingMap.set(item.entryId, item);
        }
      }

      const reconciled: TranslationEntry[] = [];
      const seen = new Set<string>();

      for (const source of sourceEntries) {
        const existing = existingMap.get(source.id);
        if (existing) {
          reconciled.push(existing);
        } else {
          reconciled.push({
            entryId: source.id,
            locale,
            translatedText: null,
            status: 'untranslated',
            updatedAt: extractedAt,
            updatedBy: 'extraction',
          });
        }
        seen.add(source.id);
      }

      // Never silently delete user translations whose source IDs disappeared
      for (const [entryId, existing] of existingMap.entries()) {
        if (!seen.has(entryId)) {
          reconciled.push(existing);
        }
      }

      reconciled.sort((a, b) => a.entryId.localeCompare(b.entryId));

      const validatedFile: TranslationCategoryFile =
        TranslationCategoryFileSchema.parse({
          schemaVersion: CURRENT_SCHEMA_VERSION,
          locale,
          category,
          entries: reconciled,
        });

      await writeJsonAtomic(absTransPath, validatedFile);
    }
  }

  const categories = summarizeCategories(grouped);
  const safeStamp = extractedAt.replaceAll(':', '-').replaceAll('.', '-');
  const logRelPath = `.workbench/logs/extraction-${safeStamp}.log`;
  const logs = [
    `[${extractedAt}] Extraction started with ${adapter.name} v${adapter.version}`,
    ...adapterOutput.logs,
    `Diff summary: +${addedIds.length} added, ~${changedIds.length} changed, -${removedIds.length} removed`,
    ...adapterOutput.warnings.map((w) => `WARNING: ${w}`),
  ];

  await writeTextAtomic(
    resolveSafeProjectPath(resolvedRoot, logRelPath),
    `${logs.join('\n')}\n`,
  );

  return {
    adapterName: adapter.name,
    adapterVersion: adapter.version,
    extractedAt,
    totalEntries: adapterOutput.entries.length,
    categories,
    diff: { addedIds, changedIds, removedIds },
    warnings: adapterOutput.warnings,
    logs,
    logPath: logRelPath,
  };
}

export async function getExtractionStatus(
  projectDir: string,
): Promise<ExtractionStatus> {
  const resolvedRoot = path.resolve(projectDir);
  await openProject(resolvedRoot);

  const extractedDir = resolveSafeProjectPath(resolvedRoot, 'extracted');
  const files = await listJsonFiles(extractedDir);

  const grouped = new Map<TextCategory, SourceTextEntry[]>();
  let totalEntries = 0;
  let lastExtractedAt: string | null = null;

  for (const fileName of files) {
    const fileData = await readJsonFile(
      resolveSafeProjectPath(resolvedRoot, `extracted/${fileName}`),
      ExtractedCategoryFileSchema,
    );
    grouped.set(fileData.category, fileData.entries);
    totalEntries += fileData.entries.length;
    if (!lastExtractedAt || fileData.extractedAt > lastExtractedAt) {
      lastExtractedAt = fileData.extractedAt;
    }
  }

  return {
    hasExtractedData: totalEntries > 0,
    lastExtractedAt,
    totalEntries,
    categories: summarizeCategories(grouped),
  };
}
