import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createProject } from '../../src/core/projectService';
import {
  getLastOpenedProjectDir,
  reopenLastProject,
  saveLastOpenedProjectDir,
} from '../../src/core/workbenchState';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'to-cv-wb-state-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs
      .splice(0, tempDirs.length)
      .map((dir) => fs.rm(dir, { recursive: true, force: true })),
  );
});

describe('workbenchState', () => {
  it('returns null when state file does not exist yet', async () => {
    const tmp = await makeTempDir();
    const stateFile = path.join(tmp, 'workbench-state.json');

    expect(await getLastOpenedProjectDir(stateFile)).toBeNull();
  });

  it('persists, updates, and clears lastOpenedProjectDir', async () => {
    const tmp = await makeTempDir();
    const stateFile = path.join(tmp, 'nested', 'workbench-state.json');
    const projA = path.join(tmp, 'project-a');
    const projB = path.join(tmp, 'project-b');

    await saveLastOpenedProjectDir(stateFile, projA);
    expect(await getLastOpenedProjectDir(stateFile)).toBe(path.resolve(projA));

    await saveLastOpenedProjectDir(stateFile, projB);
    expect(await getLastOpenedProjectDir(stateFile)).toBe(path.resolve(projB));

    await saveLastOpenedProjectDir(stateFile, null);
    expect(await getLastOpenedProjectDir(stateFile)).toBeNull();
  });

  it('falls back to null when state file is corrupted or invalid schema', async () => {
    const tmp = await makeTempDir();
    const stateFile = path.join(tmp, 'workbench-state.json');

    await fs.writeFile(stateFile, '{not-valid-json', 'utf8');
    expect(await getLastOpenedProjectDir(stateFile)).toBeNull();

    await fs.writeFile(
      stateFile,
      JSON.stringify({ schemaVersion: '9.9.9', foo: 'bar' }),
      'utf8',
    );
    expect(await getLastOpenedProjectDir(stateFile)).toBeNull();
  });

  it('reopens the last opened project when it exists and is valid', async () => {
    const tmp = await makeTempDir();
    const stateFile = path.join(tmp, 'workbench-state.json');
    const projectDir = path.join(tmp, 'my-project');

    await createProject({ projectDir, name: 'Remembered Project' });
    await saveLastOpenedProjectDir(stateFile, projectDir);

    const restored = await reopenLastProject(stateFile);
    expect(restored).not.toBeNull();
    expect(restored?.projectDir).toBe(path.resolve(projectDir));
    expect(restored?.project.name).toBe('Remembered Project');
  });

  it('clears saved state and returns null if the saved project folder was deleted', async () => {
    const tmp = await makeTempDir();
    const stateFile = path.join(tmp, 'workbench-state.json');
    const missingDir = path.join(tmp, 'deleted-project');

    await saveLastOpenedProjectDir(stateFile, missingDir);

    const restored = await reopenLastProject(stateFile);
    expect(restored).toBeNull();
    expect(await getLastOpenedProjectDir(stateFile)).toBeNull();
  });
});
