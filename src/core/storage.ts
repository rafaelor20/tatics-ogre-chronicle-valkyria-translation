import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { z } from 'zod';

export class PathSecurityError extends Error {
  readonly code = 'PATH_OUTSIDE_PROJECT' as const;

  constructor(message: string) {
    super(message);
    this.name = 'PathSecurityError';
  }
}

export type StorageErrorCode =
  | 'FILE_NOT_FOUND'
  | 'INVALID_JSON'
  | 'SCHEMA_VALIDATION_FAILED'
  | 'IO_ERROR';

export class StorageError extends Error {
  readonly code: StorageErrorCode;
  readonly filePath: string;

  constructor(
    code: StorageErrorCode,
    filePath: string,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'StorageError';
    this.code = code;
    this.filePath = filePath;
  }
}

export interface BackupSnapshot {
  readonly backupDir: string;
  readonly createdAt: string;
  readonly reason: string;
  readonly files: string[];
}

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const child = record[key];
      if (child !== undefined) {
        sorted[key] = canonicalizeValue(child);
      }
    }
    return sorted;
  }
  return value;
}

export function serializeDeterministicJson(data: unknown): string {
  const canonical = canonicalizeValue(data);
  return `${JSON.stringify(canonical, null, 2)}\n`;
}

export function sha256Utf8(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

function isWithinRoot(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return (
    relative === '' ||
    (!relative.startsWith('..') && !path.isAbsolute(relative))
  );
}

function resolveDeepestRealPath(targetPath: string): string {
  const trailingSegments: string[] = [];
  let current = targetPath;

  while (!fsSync.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    trailingSegments.unshift(path.basename(current));
    current = parent;
  }

  const realBase = fsSync.existsSync(current)
    ? fsSync.realpathSync(current)
    : current;
  return path.join(realBase, ...trailingSegments);
}

export function resolveSafeProjectPath(
  projectRoot: string,
  relativePath: string,
): string {
  if (!relativePath || relativePath.includes('\0')) {
    throw new PathSecurityError('Invalid empty or null-byte file path.');
  }

  if (
    path.isAbsolute(relativePath) ||
    /^[a-zA-Z]:[\\/]/.test(relativePath) ||
    relativePath.startsWith('\\\\')
  ) {
    throw new PathSecurityError(
      `Absolute paths are not allowed inside project scope: "${relativePath}".`,
    );
  }

  const resolvedRoot = path.resolve(projectRoot);
  const resolvedCandidate = path.resolve(resolvedRoot, relativePath);

  if (!isWithinRoot(resolvedRoot, resolvedCandidate)) {
    throw new PathSecurityError(
      `Path escapes project directory: "${relativePath}".`,
    );
  }

  if (fsSync.existsSync(resolvedRoot)) {
    const realRoot = fsSync.realpathSync(resolvedRoot);
    const realCandidate = resolveDeepestRealPath(resolvedCandidate);
    if (!isWithinRoot(realRoot, realCandidate)) {
      throw new PathSecurityError(
        `Resolved symlink escapes project directory: "${relativePath}".`,
      );
    }
  }

  return resolvedCandidate;
}

export async function writeTextAtomic(
  filePath: string,
  content: string,
): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });

  const normalizedContent = content.replaceAll('\r\n', '\n');
  const tempName = `.${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  const tempPath = path.join(dir, tempName);

  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(tempPath, 'w');
    await handle.writeFile(normalizedContent, 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    await fs.rename(tempPath, filePath);
  } catch (error) {
    if (handle) {
      await handle.close().catch(() => {});
    }
    await fs.rm(tempPath, { force: true }).catch(() => {});
    throw new StorageError(
      'IO_ERROR',
      filePath,
      `Failed to write file atomically: ${filePath}`,
      { cause: error },
    );
  }
}

export async function writeJsonAtomic(
  filePath: string,
  data: unknown,
): Promise<void> {
  await writeTextAtomic(filePath, serializeDeterministicJson(data));
}

export async function readJsonFile<T>(
  filePath: string,
  schema: z.ZodType<T>,
): Promise<T> {
  let rawText: string;
  try {
    rawText = await fs.readFile(filePath, 'utf8');
  } catch (error) {
    const isNotFound =
      error instanceof Error &&
      'code' in error &&
      (error as NodeJS.ErrnoException).code === 'ENOENT';
    throw new StorageError(
      isNotFound ? 'FILE_NOT_FOUND' : 'IO_ERROR',
      filePath,
      isNotFound
        ? `File not found: ${filePath}`
        : `Failed to read file: ${filePath}`,
      { cause: error },
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (error) {
    throw new StorageError(
      'INVALID_JSON',
      filePath,
      `Invalid JSON syntax in ${filePath}`,
      { cause: error },
    );
  }

  const result = schema.safeParse(parsed);
  if (!result.success) {
    throw new StorageError(
      'SCHEMA_VALIDATION_FAILED',
      filePath,
      `Schema validation failed for ${filePath}: ${result.error.issues.map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`).join('; ')}`,
      { cause: result.error },
    );
  }

  return result.data;
}

export async function createBackupSnapshot(
  projectRoot: string,
  relativePaths: readonly string[],
  reason: string,
): Promise<BackupSnapshot> {
  const createdAt = new Date().toISOString();
  const safeTimestamp = createdAt.replaceAll(':', '-').replaceAll('.', '-');
  const safeReason =
    reason
      .toLowerCase()
      .replaceAll(/[^a-z0-9-_]+/g, '-')
      .replaceAll(/^-+|-+$/g, '') || 'backup';

  const backupRelDir = path.join(
    '.workbench',
    'backups',
    `${safeTimestamp}-${safeReason}`,
  );
  const backupDir = resolveSafeProjectPath(projectRoot, backupRelDir);
  await fs.mkdir(backupDir, { recursive: true });

  const backedUpFiles: string[] = [];
  for (const relPath of relativePaths) {
    const normalizedRel = relPath.replaceAll('\\', '/');
    const sourcePath = resolveSafeProjectPath(projectRoot, normalizedRel);
    try {
      await fs.access(sourcePath);
    } catch {
      continue;
    }

    const destPath = resolveSafeProjectPath(backupDir, normalizedRel);
    await fs.mkdir(path.dirname(destPath), { recursive: true });
    await fs.copyFile(sourcePath, destPath);
    backedUpFiles.push(normalizedRel);
  }

  const snapshot: BackupSnapshot = {
    backupDir,
    createdAt,
    reason,
    files: backedUpFiles,
  };

  await writeJsonAtomic(path.join(backupDir, 'backup.json'), {
    createdAt: snapshot.createdAt,
    reason: snapshot.reason,
    files: snapshot.files,
  });

  return snapshot;
}
