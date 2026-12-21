import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  PathSecurityError,
  StorageError,
  createBackupSnapshot,
  readJsonFile,
  resolveSafeProjectPath,
  serializeDeterministicJson,
  writeJsonAtomic,
} from '../../src/core/storage';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'to-cv2-storage-'));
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

describe('storage utilities', () => {
  it('serializes JSON deterministically with sorted keys, 2-space indent, and LF ending', () => {
    const output = serializeDeterministicJson({
      z: 1,
      a: {
        d: true,
        b: [3, 2, 1],
        c: undefined,
      },
    });

    expect(output).toBe(
      '{\n  "a": {\n    "b": [\n      3,\n      2,\n      1\n    ],\n    "d": true\n  },\n  "z": 1\n}\n',
    );
    expect(output.includes('\r\n')).toBe(false);
  });

  it('resolves safe relative paths and rejects traversal, absolute paths, and symlink escapes', async () => {
    const root = await makeTempDir();
    const outside = await makeTempDir();

    const safe = resolveSafeProjectPath(root, 'translations/en/classes.json');
    expect(safe).toBe(path.join(root, 'translations', 'en', 'classes.json'));

    expect(() => resolveSafeProjectPath(root, '../escape.json')).toThrow(
      PathSecurityError,
    );
    expect(() =>
      resolveSafeProjectPath(root, 'translations/../../escape.json'),
    ).toThrow(PathSecurityError);
    expect(() => resolveSafeProjectPath(root, '/etc/passwd')).toThrow(
      PathSecurityError,
    );
    expect(() =>
      resolveSafeProjectPath(root, 'translations/en/\0bad.json'),
    ).toThrow(PathSecurityError);

    // Symlink pointing outside project root must be rejected
    const symlinkPath = path.join(root, 'linked-out');
    await fs.symlink(outside, symlinkPath);
    expect(() =>
      resolveSafeProjectPath(root, 'linked-out/secret.json'),
    ).toThrow(PathSecurityError);
  });

  it('writes JSON atomically without leaving temp files and reads back validated data', async () => {
    const root = await makeTempDir();
    const filePath = resolveSafeProjectPath(root, 'nested/data.json');
    const schema = z.object({ count: z.number(), label: z.string() });

    await writeJsonAtomic(filePath, { label: 'Paladin', count: 1 });
    await writeJsonAtomic(filePath, { label: 'Black Knight', count: 2 });

    const loaded = await readJsonFile(filePath, schema);
    expect(loaded).toEqual({ count: 2, label: 'Black Knight' });

    const dirEntries = await fs.readdir(path.dirname(filePath));
    expect(dirEntries).toEqual(['data.json']);
  });

  it('wraps malformed JSON and schema errors in StorageError', async () => {
    const root = await makeTempDir();
    const badJsonPath = resolveSafeProjectPath(root, 'bad.json');
    await fs.writeFile(badJsonPath, '{ invalid json', 'utf8');

    const schema = z.object({ id: z.string() });
    await expect(readJsonFile(badJsonPath, schema)).rejects.toThrow(
      StorageError,
    );

    const wrongShapePath = resolveSafeProjectPath(root, 'wrong.json');
    await writeJsonAtomic(wrongShapePath, { id: 123 });
    await expect(readJsonFile(wrongShapePath, schema)).rejects.toThrow(
      StorageError,
    );
  });

  it('creates recoverable backup snapshots inside .workbench/backups/', async () => {
    const root = await makeTempDir();
    const fileA = resolveSafeProjectPath(root, 'translations/en/classes.json');
    const fileB = resolveSafeProjectPath(root, 'metadata/glossary.json');
    await writeJsonAtomic(fileA, { hello: 'world' });
    await writeJsonAtomic(fileB, { terms: [] });

    const snapshot = await createBackupSnapshot(
      root,
      [
        'translations/en/classes.json',
        'metadata/glossary.json',
        'missing.json',
      ],
      'pre-import',
    );

    expect(snapshot.reason).toBe('pre-import');
    expect(snapshot.files).toEqual([
      'translations/en/classes.json',
      'metadata/glossary.json',
    ]);

    const backedUpA = await fs.readFile(
      path.join(snapshot.backupDir, 'translations/en/classes.json'),
      'utf8',
    );
    expect(JSON.parse(backedUpA)).toEqual({ hello: 'world' });

    const meta = JSON.parse(
      await fs.readFile(path.join(snapshot.backupDir, 'backup.json'), 'utf8'),
    );
    expect(meta.files).toEqual(snapshot.files);
  });
});
