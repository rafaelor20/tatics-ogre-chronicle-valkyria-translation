import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { z } from 'zod';
import {
  ExtractedCategoryFileSchema,
  GlossaryFileSchema,
  LocaleProfileSchema,
  ProjectSchema,
  TranslationCategoryFileSchema,
} from './schemas';
import {
  StorageError,
  createBackupSnapshot,
  readJsonFile,
  resolveSafeProjectPath,
  sha256Utf8,
  writeJsonAtomic,
} from './storage';

export interface ValidTrackedFile {
  readonly hash: string;
  readonly mtimeMs: number;
}

export interface InvalidExternalFile {
  readonly relativePath: string;
  readonly code: string;
  readonly message: string;
}

export interface ProjectFilesScan {
  readonly validFiles: Record<string, ValidTrackedFile>;
  readonly invalidFiles: InvalidExternalFile[];
}

export interface ExternalSyncDiff {
  readonly reloadedFiles: string[];
  readonly conflicts: string[];
  readonly deletedFiles: string[];
  readonly invalidFiles: InvalidExternalFile[];
  readonly scannedAt: string;
}

export interface ResolveConflictInput {
  readonly relativePath: string;
  readonly resolution: 'reload_disk' | 'keep_local';
  readonly localData?: unknown;
}

export interface ResolveConflictResult {
  readonly relativePath: string;
  readonly resolution: 'reload_disk' | 'keep_local';
  readonly backupDir?: string;
  readonly currentHash: string;
}

function schemaForProjectRelativePath(
  relativePath: string,
): z.ZodType<unknown> | null {
  const normalized = relativePath.replaceAll('\\', '/');
  if (normalized === 'project.json') {
    return ProjectSchema;
  }
  if (normalized === 'metadata/glossary.json') {
    return GlossaryFileSchema;
  }
  if (/^extracted\/[^/]+\.json$/.test(normalized)) {
    return ExtractedCategoryFileSchema;
  }
  if (/^translations\/[^/]+\/locale\.json$/.test(normalized)) {
    return LocaleProfileSchema;
  }
  if (/^translations\/[^/]+\/[^/]+\.json$/.test(normalized)) {
    return TranslationCategoryFileSchema;
  }
  return null;
}

async function listTrackedRelativePaths(
  projectRoot: string,
): Promise<string[]> {
  const paths: string[] = [];

  async function pushIfExists(relPath: string): Promise<void> {
    const abs = resolveSafeProjectPath(projectRoot, relPath);
    try {
      const stat = await fs.stat(abs);
      if (stat.isFile()) {
        paths.push(relPath);
      }
    } catch {
      // ignore missing optional files
    }
  }

  await pushIfExists('project.json');
  await pushIfExists('metadata/glossary.json');

  // extracted/*.json
  try {
    const extractedEntries = await fs.readdir(
      resolveSafeProjectPath(projectRoot, 'extracted'),
      { withFileTypes: true },
    );
    for (const entry of extractedEntries) {
      if (entry.isFile() && entry.name.endsWith('.json')) {
        paths.push(`extracted/${entry.name}`);
      }
    }
  } catch {
    // extracted directory may not exist yet
  }

  // translations/<locale>/*.json
  try {
    const translationsRoot = resolveSafeProjectPath(
      projectRoot,
      'translations',
    );
    const localeDirs = await fs.readdir(translationsRoot, {
      withFileTypes: true,
    });
    for (const localeDir of localeDirs) {
      if (!localeDir.isDirectory()) continue;
      const files = await fs.readdir(
        resolveSafeProjectPath(projectRoot, `translations/${localeDir.name}`),
        { withFileTypes: true },
      );
      for (const file of files) {
        if (file.isFile() && file.name.endsWith('.json')) {
          paths.push(`translations/${localeDir.name}/${file.name}`);
        }
      }
    }
  } catch {
    // translations directory may not exist yet
  }

  return paths.sort();
}

export async function scanProjectFiles(
  projectDir: string,
): Promise<ProjectFilesScan> {
  const resolvedRoot = path.resolve(projectDir);
  const relPaths = await listTrackedRelativePaths(resolvedRoot);

  const validFiles: Record<string, ValidTrackedFile> = {};
  const invalidFiles: InvalidExternalFile[] = [];

  for (const relPath of relPaths) {
    const schema = schemaForProjectRelativePath(relPath);
    if (!schema) continue;

    const absPath = resolveSafeProjectPath(resolvedRoot, relPath);
    try {
      const [rawText, stat] = await Promise.all([
        fs.readFile(absPath, 'utf8'),
        fs.stat(absPath),
      ]);
      await readJsonFile(absPath, schema);
      validFiles[relPath] = {
        hash: sha256Utf8(rawText),
        mtimeMs: stat.mtimeMs,
      };
    } catch (error) {
      if (error instanceof StorageError) {
        invalidFiles.push({
          relativePath: relPath,
          code: error.code,
          message: error.message,
        });
      } else {
        invalidFiles.push({
          relativePath: relPath,
          code: 'IO_ERROR',
          message:
            error instanceof Error ? error.message : 'Unable to read file.',
        });
      }
    }
  }

  return { validFiles, invalidFiles };
}

export function detectExternalSyncDiff(
  previousValidFiles: Readonly<Record<string, ValidTrackedFile>>,
  currentScan: ProjectFilesScan,
  dirtyRelativePaths: readonly string[],
): ExternalSyncDiff {
  const dirtySet = new Set(
    dirtyRelativePaths.map((p) => p.replaceAll('\\', '/')),
  );
  const invalidSet = new Set(
    currentScan.invalidFiles.map((f) => f.relativePath),
  );

  const reloadedFiles: string[] = [];
  const conflicts: string[] = [];
  const deletedFiles: string[] = [];

  for (const [relPath, currentFile] of Object.entries(currentScan.validFiles)) {
    const prev = previousValidFiles[relPath];
    if (!prev || prev.hash !== currentFile.hash) {
      if (dirtySet.has(relPath)) {
        conflicts.push(relPath);
      } else {
        reloadedFiles.push(relPath);
      }
    }
  }

  for (const prevPath of Object.keys(previousValidFiles)) {
    if (!(prevPath in currentScan.validFiles) && !invalidSet.has(prevPath)) {
      deletedFiles.push(prevPath);
    }
  }

  reloadedFiles.sort();
  conflicts.sort();
  deletedFiles.sort();

  return {
    reloadedFiles,
    conflicts,
    deletedFiles,
    invalidFiles: [...currentScan.invalidFiles].sort((a, b) =>
      a.relativePath.localeCompare(b.relativePath),
    ),
    scannedAt: new Date().toISOString(),
  };
}

export async function resolveFileConflict(
  projectDir: string,
  input: ResolveConflictInput,
): Promise<ResolveConflictResult> {
  const resolvedRoot = path.resolve(projectDir);
  const normalizedRel = input.relativePath.replaceAll('\\', '/');
  const absPath = resolveSafeProjectPath(resolvedRoot, normalizedRel);
  const schema = schemaForProjectRelativePath(normalizedRel);

  if (!schema) {
    throw new StorageError(
      'SCHEMA_VALIDATION_FAILED',
      absPath,
      `Unsupported tracked project file: ${normalizedRel}`,
    );
  }

  if (input.resolution === 'reload_disk') {
    await readJsonFile(absPath, schema);
    const raw = await fs.readFile(absPath, 'utf8');
    return {
      relativePath: normalizedRel,
      resolution: 'reload_disk',
      currentHash: sha256Utf8(raw),
    };
  }

  const parsed = schema.safeParse(input.localData);
  if (!parsed.success) {
    throw new StorageError(
      'SCHEMA_VALIDATION_FAILED',
      absPath,
      `Local data failed validation for ${normalizedRel}: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
      { cause: parsed.error },
    );
  }

  const backup = await createBackupSnapshot(
    resolvedRoot,
    [normalizedRel],
    'conflict-keep-local',
  );
  await writeJsonAtomic(absPath, parsed.data);
  const rawAfter = await fs.readFile(absPath, 'utf8');

  return {
    relativePath: normalizedRel,
    resolution: 'keep_local',
    backupDir: backup.backupDir,
    currentHash: sha256Utf8(rawAfter),
  };
}

export class ProjectSyncTracker {
  readonly projectDir: string;
  private knownFiles: Record<string, ValidTrackedFile> = {};
  private watcher: fsSync.FSWatcher | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(projectDir: string) {
    this.projectDir = path.resolve(projectDir);
  }

  async initialize(): Promise<ProjectFilesScan> {
    const scan = await scanProjectFiles(this.projectDir);
    this.knownFiles = { ...scan.validFiles };
    return scan;
  }

  async checkNow(
    dirtyRelativePaths: readonly string[],
  ): Promise<ExternalSyncDiff> {
    const currentScan = await scanProjectFiles(this.projectDir);
    const diff = detectExternalSyncDiff(
      this.knownFiles,
      currentScan,
      dirtyRelativePaths,
    );

    // Update baseline only for cleanly reloaded / unchanged files; keep conflicting paths pending until resolved
    const conflictSet = new Set(diff.conflicts);
    const nextKnown: Record<string, ValidTrackedFile> = {};
    for (const [relPath, info] of Object.entries(currentScan.validFiles)) {
      if (conflictSet.has(relPath) && this.knownFiles[relPath]) {
        nextKnown[relPath] = this.knownFiles[relPath];
      } else {
        nextKnown[relPath] = info;
      }
    }
    this.knownFiles = nextKnown;
    return diff;
  }

  async acknowledgeFile(relativePath: string): Promise<void> {
    const normalized = relativePath.replaceAll('\\', '/');
    const absPath = resolveSafeProjectPath(this.projectDir, normalized);
    const [raw, stat] = await Promise.all([
      fs.readFile(absPath, 'utf8'),
      fs.stat(absPath),
    ]);
    this.knownFiles[normalized] = {
      hash: sha256Utf8(raw),
      mtimeMs: stat.mtimeMs,
    };
  }

  startWatching(onChangeDetected: () => void, debounceMs = 200): void {
    this.stopSync();
    try {
      this.watcher = fsSync.watch(
        this.projectDir,
        { recursive: true },
        (_eventType, filename) => {
          if (!filename) return;
          const normalized = filename.replaceAll('\\', '/');
          if (
            normalized.startsWith('.workbench/') ||
            normalized.startsWith('builds/') ||
            normalized.startsWith('patches/') ||
            !normalized.endsWith('.json')
          ) {
            return;
          }
          if (this.debounceTimer) {
            clearTimeout(this.debounceTimer);
          }
          this.debounceTimer = setTimeout(() => {
            onChangeDetected();
          }, debounceMs);
        },
      );
    } catch {
      // Fallback: manual / focus-triggered checkNow remains available if OS watcher limit is hit
      this.watcher = null;
    }
  }

  private stopSync(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.watcher) {
      this.watcher.close();
      this.watcher = null;
    }
  }

  async stop(): Promise<void> {
    this.stopSync();
  }
}
