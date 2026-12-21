import path from 'node:path';
import {
  EXPECTED_CV2_MOD_PATCH,
  verifyModPatchFile,
  type ModPatchVerificationResult,
} from '../adapters/patchAdapter';
import {
  EXPECTED_BASE_ROM,
  verifyBaseRomFile,
  type BaseRomVerificationResult,
} from '../adapters/romInspector';
import { openProject } from './projectService';
import { ProjectSchema, type Project } from './schemas';
import {
  createBackupSnapshot,
  resolveSafeProjectPath,
  writeJsonAtomic,
} from './storage';

export interface RegisterBaseRomResult {
  readonly verified: boolean;
  readonly project: Project;
  readonly verification: BaseRomVerificationResult;
}

export interface RegisterModPatchResult {
  readonly verified: boolean;
  readonly project: Project;
  readonly verification: ModPatchVerificationResult;
}

export interface ProjectSourcesVerificationResult {
  readonly allVerified: boolean;
  readonly baseRom:
    | { readonly status: 'unregistered' }
    | { readonly status: 'missing'; readonly path: string }
    | {
        readonly status: 'checked';
        readonly path: string;
        readonly verification: BaseRomVerificationResult;
      };
  readonly modPatch:
    | { readonly status: 'unregistered' }
    | { readonly status: 'missing'; readonly path: string }
    | {
        readonly status: 'checked';
        readonly path: string;
        readonly verification: ModPatchVerificationResult;
      };
}

export async function registerBaseRom(
  projectDir: string,
  romFilePath: string,
  options?: { expectedSha256?: string },
): Promise<RegisterBaseRomResult> {
  const resolvedRoot = path.resolve(projectDir);
  const resolvedRomPath = path.resolve(romFilePath);
  const current = await openProject(resolvedRoot);
  const verification = await verifyBaseRomFile(resolvedRomPath, options);

  if (!verification.verified) {
    return {
      verified: false,
      project: current,
      verification,
    };
  }

  const now = new Date().toISOString();
  const updated = ProjectSchema.parse({
    ...current,
    updatedAt: now,
    sourceFiles: {
      ...current.sourceFiles,
      baseRom: {
        path: resolvedRomPath,
        sha256: verification.inspection.sha256,
        sizeBytes: verification.inspection.sizeBytes,
        hasSmcHeader: verification.inspection.hasSmcHeader,
        romVersion: EXPECTED_BASE_ROM.romVersionLabel,
        verified: true,
        verifiedAt: now,
      },
    },
  });

  await createBackupSnapshot(
    resolvedRoot,
    ['project.json'],
    'register-base-rom',
  );
  await writeJsonAtomic(
    resolveSafeProjectPath(resolvedRoot, 'project.json'),
    updated,
  );

  return {
    verified: true,
    project: updated,
    verification,
  };
}

export async function registerModPatch(
  projectDir: string,
  patchFilePath: string,
  options?: { expectedSha256?: string; modDirectoryPath?: string },
): Promise<RegisterModPatchResult> {
  const resolvedRoot = path.resolve(projectDir);
  const resolvedPatchPath = path.resolve(patchFilePath);
  const current = await openProject(resolvedRoot);
  const verification = await verifyModPatchFile(resolvedPatchPath, options);

  if (!verification.verified || !verification.inspection) {
    return {
      verified: false,
      project: current,
      verification,
    };
  }

  const now = new Date().toISOString();
  const updated = ProjectSchema.parse({
    ...current,
    updatedAt: now,
    sourceFiles: {
      ...current.sourceFiles,
      modPatch: {
        path: resolvedPatchPath,
        sha256: verification.inspection.sha256,
        sizeBytes: verification.inspection.sizeBytes,
        modVersion: EXPECTED_CV2_MOD_PATCH.modVersion,
        verified: true,
        verifiedAt: now,
      },
      modDirectoryPath: options?.modDirectoryPath
        ? path.resolve(options.modDirectoryPath)
        : current.sourceFiles.modDirectoryPath,
    },
  });

  await createBackupSnapshot(
    resolvedRoot,
    ['project.json'],
    'register-mod-patch',
  );
  await writeJsonAtomic(
    resolveSafeProjectPath(resolvedRoot, 'project.json'),
    updated,
  );

  return {
    verified: true,
    project: updated,
    verification,
  };
}

export async function verifyProjectSources(
  projectDir: string,
  options?: {
    expectedBaseRomSha256?: string;
    expectedModPatchSha256?: string;
  },
): Promise<ProjectSourcesVerificationResult> {
  const project = await openProject(projectDir);

  let baseRomResult: ProjectSourcesVerificationResult['baseRom'] = {
    status: 'unregistered',
  };
  if (project.sourceFiles.baseRom) {
    const romPath = project.sourceFiles.baseRom.path;
    try {
      const verification = await verifyBaseRomFile(romPath, {
        expectedSha256: options?.expectedBaseRomSha256,
      });
      baseRomResult = { status: 'checked', path: romPath, verification };
    } catch {
      baseRomResult = { status: 'missing', path: romPath };
    }
  }

  let modPatchResult: ProjectSourcesVerificationResult['modPatch'] = {
    status: 'unregistered',
  };
  if (project.sourceFiles.modPatch) {
    const patchPath = project.sourceFiles.modPatch.path;
    try {
      const verification = await verifyModPatchFile(patchPath, {
        expectedSha256: options?.expectedModPatchSha256,
      });
      modPatchResult = { status: 'checked', path: patchPath, verification };
    } catch {
      modPatchResult = { status: 'missing', path: patchPath };
    }
  }

  const allVerified =
    baseRomResult.status === 'checked' &&
    baseRomResult.verification.verified &&
    modPatchResult.status === 'checked' &&
    modPatchResult.verification.verified;

  return {
    allVerified,
    baseRom: baseRomResult,
    modPatch: modPatchResult,
  };
}
