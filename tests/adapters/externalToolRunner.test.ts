import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ExternalToolError,
  buildExternalAppLaunchSpec,
} from '../../src/adapters/externalToolRunner';
import { PathSecurityError } from '../../src/core/storage';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'to-cv2-extapp-'));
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

describe('externalToolRunner', () => {
  it('builds safe argument arrays substituting {file} and {dir} inside project root', async () => {
    const root = await makeTempDir();
    const fakeExe = path.join(root, 'fake-editor');
    await fs.writeFile(fakeExe, '#!/bin/sh\n', { mode: 0o755 });

    const spec = await buildExternalAppLaunchSpec({
      projectDir: root,
      relativeTarget: 'translations/en/classes.json',
      app: {
        id: 'vscode',
        name: 'VS Code',
        executablePath: fakeExe,
        argsTemplate: ['--reuse-window', '{file}', '--folder', '{dir}'],
      },
    });

    expect(spec.executablePath).toBe(fakeExe);
    expect(spec.args).toEqual([
      '--reuse-window',
      path.join(root, 'translations', 'en', 'classes.json'),
      '--folder',
      path.join(root, 'translations', 'en'),
    ]);
  });

  it('rejects non-existent executables, directories as executables, and path traversal targets', async () => {
    const root = await makeTempDir();
    const fakeExe = path.join(root, 'fake-editor');
    await fs.writeFile(fakeExe, '#!/bin/sh\n', { mode: 0o755 });

    await expect(
      buildExternalAppLaunchSpec({
        projectDir: root,
        relativeTarget: 'project.json',
        app: {
          id: 'missing',
          name: 'Missing',
          executablePath: path.join(root, 'does-not-exist'),
          argsTemplate: ['{file}'],
        },
      }),
    ).rejects.toThrow(ExternalToolError);

    await expect(
      buildExternalAppLaunchSpec({
        projectDir: root,
        relativeTarget: 'project.json',
        app: {
          id: 'dir-as-exe',
          name: 'Dir',
          executablePath: root,
          argsTemplate: ['{file}'],
        },
      }),
    ).rejects.toThrow(ExternalToolError);

    await expect(
      buildExternalAppLaunchSpec({
        projectDir: root,
        relativeTarget: '../outside.json',
        app: {
          id: 'vscode',
          name: 'VS Code',
          executablePath: fakeExe,
          argsTemplate: ['{file}'],
        },
      }),
    ).rejects.toThrow(PathSecurityError);
  });
});
