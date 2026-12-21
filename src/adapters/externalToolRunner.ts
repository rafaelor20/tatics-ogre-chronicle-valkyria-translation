import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ExternalAppConfig } from '../core/schemas';
import { resolveSafeProjectPath } from '../core/storage';

export type ExternalToolErrorCode = 'INVALID_EXECUTABLE' | 'LAUNCH_FAILED';

export class ExternalToolError extends Error {
  readonly code: ExternalToolErrorCode;

  constructor(
    code: ExternalToolErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'ExternalToolError';
    this.code = code;
  }
}

export interface ExternalAppLaunchSpec {
  readonly executablePath: string;
  readonly args: string[];
  readonly targetPath: string;
}

export async function validateExecutablePath(
  executablePath: string,
): Promise<string> {
  const trimmed = executablePath.trim();
  if (!trimmed || trimmed.includes('\0')) {
    throw new ExternalToolError(
      'INVALID_EXECUTABLE',
      'Configured executable path must not be empty or contain null bytes.',
    );
  }
  if (!path.isAbsolute(trimmed)) {
    throw new ExternalToolError(
      'INVALID_EXECUTABLE',
      `Configured external application must be an absolute path: "${trimmed}".`,
    );
  }

  let stat;
  try {
    stat = await fs.stat(trimmed);
  } catch (error) {
    throw new ExternalToolError(
      'INVALID_EXECUTABLE',
      `Configured external application does not exist: "${trimmed}".`,
      { cause: error },
    );
  }

  if (!stat.isFile()) {
    throw new ExternalToolError(
      'INVALID_EXECUTABLE',
      `Configured external application path is not a file: "${trimmed}".`,
    );
  }

  return trimmed;
}

export async function buildExternalAppLaunchSpec(input: {
  readonly projectDir: string;
  readonly relativeTarget: string;
  readonly app: ExternalAppConfig;
}): Promise<ExternalAppLaunchSpec> {
  const executablePath = await validateExecutablePath(input.app.executablePath);
  const resolvedRoot = path.resolve(input.projectDir);

  const targetPath =
    input.relativeTarget === '.' || input.relativeTarget === ''
      ? resolvedRoot
      : resolveSafeProjectPath(resolvedRoot, input.relativeTarget);

  let targetDir = targetPath;
  try {
    const stat = await fs.stat(targetPath);
    if (!stat.isDirectory()) {
      targetDir = path.dirname(targetPath);
    }
  } catch {
    targetDir = path.dirname(targetPath);
  }

  const template =
    input.app.argsTemplate.length > 0 ? input.app.argsTemplate : ['{file}'];

  const args = template.map((arg) =>
    arg.replaceAll('{file}', targetPath).replaceAll('{dir}', targetDir),
  );

  return {
    executablePath,
    args,
    targetPath,
  };
}

export async function launchExternalApp(input: {
  readonly projectDir: string;
  readonly relativeTarget: string;
  readonly app: ExternalAppConfig;
}): Promise<ExternalAppLaunchSpec> {
  const spec = await buildExternalAppLaunchSpec(input);

  await new Promise<void>((resolve, reject) => {
    const child = spawn(spec.executablePath, spec.args, {
      shell: false,
      detached: true,
      stdio: 'ignore',
    });

    child.once('error', (error) => {
      reject(
        new ExternalToolError(
          'LAUNCH_FAILED',
          `Failed to launch "${input.app.name}": ${error.message}`,
          { cause: error },
        ),
      );
    });

    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });

  return spec;
}
