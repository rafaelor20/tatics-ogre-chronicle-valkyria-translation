import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  ToCv2InsertionAdapter,
  type InsertionAdapter,
  type InsertionRecord,
} from '../adapters/insertionAdapter';
import {
  applyBpsPatch,
  applyIpsPatch,
  createBpsPatch,
  createIpsPatch,
} from '../adapters/patchAdapter';
import {
  inspectSnesRom,
  recalculateSnesLoRomChecksum,
} from '../adapters/romInspector';
import { getExtractionStatus } from './extractionService';
import { openProject } from './projectService';
import {
  BuildManifestSchema,
  CURRENT_SCHEMA_VERSION,
  ExtractedCategoryFileSchema,
  TextCategorySchema,
  TranslationCategoryFileSchema,
  type BuildManifest,
  type PatchFormat,
  type PatchTargetMode,
  type SourceTextEntry,
} from './schemas';
import { verifyProjectSources } from './sourceVerificationService';
import {
  readJsonFile,
  resolveSafeProjectPath,
  sha256Utf8,
  writeJsonAtomic,
  writeTextAtomic,
} from './storage';
import {
  runProjectValidation,
  type ValidationReport,
} from './validationService';

export type BuildErrorCode =
  | 'PREREQUISITES_NOT_VERIFIED'
  | 'NO_EXTRACTED_DATA'
  | 'BLOCKING_VALIDATION_ERRORS'
  | 'POST_BUILD_VERIFICATION_FAILED';

export class BuildError extends Error {
  readonly code: BuildErrorCode;

  constructor(code: BuildErrorCode, message: string) {
    super(message);
    this.name = 'BuildError';
    this.code = code;
  }
}

export interface BuildReadinessResult {
  readonly ready: boolean;
  readonly baseRomVerified: boolean;
  readonly modPatchVerified: boolean;
  readonly hasExtractedData: boolean;
  readonly validation: ValidationReport;
  readonly blockingReasons: string[];
}

export interface RunBuildInput {
  readonly locale: string;
  readonly patchFormats?: PatchFormat[];
  readonly patchTargetMode?: PatchTargetMode;
}

export interface BuildVerificationOptions {
  readonly expectedBaseRomSha256?: string;
  readonly expectedModPatchSha256?: string;
  readonly insertionAdapter?: InsertionAdapter;
}

export interface BuildRunResult {
  readonly manifest: BuildManifest;
  readonly postBuildChecks: {
    readonly romSizeBytes: number;
    readonly checksumValid: boolean;
    readonly checksumHex: string;
    readonly patchesVerified: boolean;
  };
  readonly logs: string[];
  readonly warnings: string[];
}

function sha256Bytes(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

async function listJsonFiles(dirPath: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

export async function checkBuildReadiness(
  projectDir: string,
  locale: string,
  options?: Pick<
    BuildVerificationOptions,
    'expectedBaseRomSha256' | 'expectedModPatchSha256'
  >,
): Promise<BuildReadinessResult> {
  const resolvedRoot = path.resolve(projectDir);
  const [sources, extraction, validation] = await Promise.all([
    verifyProjectSources(resolvedRoot, {
      expectedBaseRomSha256: options?.expectedBaseRomSha256,
      expectedModPatchSha256: options?.expectedModPatchSha256,
    }),
    getExtractionStatus(resolvedRoot),
    runProjectValidation(resolvedRoot, { locale }),
  ]);

  const baseRomVerified =
    sources.baseRom.status === 'checked' &&
    sources.baseRom.verification.verified;
  const modPatchVerified =
    sources.modPatch.status === 'checked' &&
    sources.modPatch.verification.verified;

  const blockingReasons: string[] = [];
  if (!baseRomVerified) {
    blockingReasons.push(
      'Base Tactics Ogre (J) (V1.2) ROM is not verified on disk.',
    );
  }
  if (!modPatchVerified) {
    blockingReasons.push(
      'Chronicle Valkyria 1.66 (TO_CV2_v166.ips) is not verified on disk.',
    );
  }
  if (!extraction.hasExtractedData) {
    blockingReasons.push('No extracted text data found in extracted/.');
  }
  if (!validation.buildable) {
    blockingReasons.push(
      `Locale "${locale}" has ${validation.blockingErrorCount} blocking validation error(s).`,
    );
  }

  return {
    ready: blockingReasons.length === 0,
    baseRomVerified,
    modPatchVerified,
    hasExtractedData: extraction.hasExtractedData,
    validation,
    blockingReasons,
  };
}

export async function runProjectBuild(
  projectDir: string,
  input: RunBuildInput,
  options?: BuildVerificationOptions,
): Promise<BuildRunResult> {
  const resolvedRoot = path.resolve(projectDir);
  const project = await openProject(resolvedRoot);
  const readiness = await checkBuildReadiness(
    resolvedRoot,
    input.locale,
    options,
  );

  if (!readiness.baseRomVerified || !readiness.modPatchVerified) {
    throw new BuildError(
      'PREREQUISITES_NOT_VERIFIED',
      readiness.blockingReasons.join(' '),
    );
  }
  if (!readiness.hasExtractedData) {
    throw new BuildError(
      'NO_EXTRACTED_DATA',
      'Run text extraction before compiling a ROM.',
    );
  }
  if (!readiness.validation.buildable) {
    throw new BuildError(
      'BLOCKING_VALIDATION_ERRORS',
      `Cannot build "${input.locale}": ${readiness.validation.blockingErrorCount} blocking validation error(s) must be resolved first.`,
    );
  }

  const baseRomMeta = project.sourceFiles.baseRom;
  const modPatchMeta = project.sourceFiles.modPatch;
  if (!baseRomMeta || !modPatchMeta) {
    throw new BuildError(
      'PREREQUISITES_NOT_VERIFIED',
      'Source ROM and mod patch must be registered.',
    );
  }

  const patchFormats: PatchFormat[] =
    input.patchFormats && input.patchFormats.length > 0
      ? input.patchFormats
      : project.toolConfig.patchFormats;
  const patchTargetMode: PatchTargetMode =
    input.patchTargetMode ?? project.toolConfig.patchTargetMode;

  const createdAt = new Date().toISOString();
  const stamp = createdAt
    .replaceAll('-', '')
    .replaceAll(':', '')
    .replaceAll('.', '')
    .replace('T', '-')
    .slice(0, 15);
  const buildId = `${stamp}-${input.locale}`;
  const logs: string[] = [
    `[${createdAt}] Starting build ${buildId} (locale=${input.locale}, targetMode=${patchTargetMode}, formats=${patchFormats.join(',')})`,
  ];

  // 1. Read verified source artifacts (never mutated)
  const [baseRomBytes, modPatchBytes] = await Promise.all([
    fs.readFile(baseRomMeta.path),
    fs.readFile(modPatchMeta.path),
  ]);
  const baseRomSha256 = sha256Bytes(baseRomBytes);
  const modPatchSha256 = sha256Bytes(modPatchBytes);
  logs.push(`Verified base ROM SHA-256: ${baseRomSha256}`);
  logs.push(`Verified mod patch SHA-256: ${modPatchSha256}`);

  // 2. Apply TO_CV2_v166.ips in memory to working copy
  const cv2RomBytes = applyIpsPatch(baseRomBytes, modPatchBytes);
  logs.push(
    `Applied TO_CV2_v166.ips -> working CV2 ROM size ${cv2RomBytes.length} bytes.`,
  );

  // 3. Collect all translated entries joined with source metadata
  const extractedFiles = await listJsonFiles(
    resolveSafeProjectPath(resolvedRoot, 'extracted'),
  );
  const sourceById = new Map<string, SourceTextEntry>();
  for (const fileName of extractedFiles) {
    const file = await readJsonFile(
      resolveSafeProjectPath(resolvedRoot, `extracted/${fileName}`),
      ExtractedCategoryFileSchema,
    );
    for (const entry of file.entries) {
      sourceById.set(entry.id, entry);
    }
  }

  const validCategoryFiles = new Set(
    TextCategorySchema.options.map((cat) => `${cat}.json`),
  );
  const transFiles = (
    await listJsonFiles(
      resolveSafeProjectPath(resolvedRoot, `translations/${input.locale}`),
    )
  ).filter((name) => validCategoryFiles.has(name));

  const insertionRecords: InsertionRecord[] = [];
  const snapshotLines: string[] = [];

  for (const fileName of transFiles) {
    const file = await readJsonFile(
      resolveSafeProjectPath(
        resolvedRoot,
        `translations/${input.locale}/${fileName}`,
      ),
      TranslationCategoryFileSchema,
    );
    for (const trans of file.entries) {
      if (
        trans.translatedText !== null &&
        trans.status !== 'untranslated' &&
        sourceById.has(trans.entryId)
      ) {
        const source = sourceById.get(trans.entryId);
        if (source) {
          insertionRecords.push({
            source,
            translatedText: trans.translatedText,
          });
          snapshotLines.push(
            `${trans.entryId}|${trans.status}|${trans.translatedText}`,
          );
        }
      }
    }
  }

  snapshotLines.sort();
  const translationsSnapshotHash = sha256Utf8(snapshotLines.join('\n'));
  logs.push(
    `Prepared ${insertionRecords.length} translated entries (snapshot SHA-256: ${translationsSnapshotHash}).`,
  );

  // 4. Insert translations via isolated InsertionAdapter
  const inserter = options?.insertionAdapter ?? new ToCv2InsertionAdapter();
  const insertResult = inserter.insert({
    cv2RomBytes,
    entries: insertionRecords,
  });
  logs.push(...insertResult.logs);

  // 5. Post-processing: recalculate SNES LoROM checksum
  const finalRomBytes = recalculateSnesLoRomChecksum(insertResult.romBytes);
  const postInspection = inspectSnesRom(finalRomBytes);
  if (!postInspection.header.checksumValid) {
    throw new BuildError(
      'POST_BUILD_VERIFICATION_FAILED',
      'Compiled ROM failed SNES LoROM checksum verification after post-processing.',
    );
  }
  const checksumHex = `0x${postInspection.header.checksum.toString(16).padStart(4, '0').toUpperCase()}`;
  logs.push(
    `Post-build ROM verified: ${postInspection.sizeBytes} bytes, LoROM checksum ${checksumHex} (valid).`,
  );

  // 6. Write local test ROM into builds/<buildId>/
  const buildRelDir = `builds/${buildId}`;
  const testRomRelPath = `${buildRelDir}/tactics-ogre-cv2-${input.locale}.sfc`;
  const testRomAbsPath = resolveSafeProjectPath(resolvedRoot, testRomRelPath);
  await fs.mkdir(path.dirname(testRomAbsPath), { recursive: true });
  await fs.writeFile(testRomAbsPath, finalRomBytes);
  const testRomSha256 = sha256Bytes(finalRomBytes);
  logs.push(`Wrote local test ROM: ${testRomRelPath} (${testRomSha256})`);

  // 7. Generate & self-verify distributable patch(es) in patches/ (NEVER write ROM binaries into patches/)
  const patchBaseBytes =
    patchTargetMode === 'cv2_patched_rom' ? cv2RomBytes : baseRomBytes;
  const patchOutputs: BuildManifest['outputs']['patches'] = [];
  let patchesVerified = true;

  for (const format of patchFormats) {
    const patchFileName = `tactics-ogre-cv2-${input.locale}-${buildId}.${format}`;
    const patchRelPath = `patches/${patchFileName}`;
    const patchAbsPath = resolveSafeProjectPath(resolvedRoot, patchRelPath);
    await fs.mkdir(path.dirname(patchAbsPath), { recursive: true });

    let patchBytes: Uint8Array;
    if (format === 'bps') {
      const metadata = JSON.stringify({
        project: project.name,
        locale: input.locale,
        buildId,
        targetMode: patchTargetMode,
      });
      patchBytes = createBpsPatch(patchBaseBytes, finalRomBytes, metadata);
      const rebuilt = applyBpsPatch(patchBaseBytes, patchBytes);
      if (sha256Bytes(rebuilt) !== testRomSha256) {
        patchesVerified = false;
        throw new BuildError(
          'POST_BUILD_VERIFICATION_FAILED',
          `Generated BPS patch failed round-trip hash verification (${patchRelPath}).`,
        );
      }
    } else {
      patchBytes = createIpsPatch(patchBaseBytes, finalRomBytes);
      const rebuilt = applyIpsPatch(patchBaseBytes, patchBytes);
      if (sha256Bytes(rebuilt) !== testRomSha256) {
        patchesVerified = false;
        throw new BuildError(
          'POST_BUILD_VERIFICATION_FAILED',
          `Generated IPS patch failed round-trip hash verification (${patchRelPath}).`,
        );
      }
    }

    await fs.writeFile(patchAbsPath, patchBytes);
    const patchSha256 = sha256Bytes(patchBytes);
    patchOutputs.push({
      format,
      path: patchRelPath,
      sha256: patchSha256,
    });
    logs.push(
      `Generated & verified ${format.toUpperCase()} patch: ${patchRelPath} (${patchBytes.length} bytes, SHA-256 ${patchSha256}).`,
    );
  }

  logs.push('Build succeeded.');

  const logRelPath = `${buildRelDir}/build.log`;
  await writeTextAtomic(
    resolveSafeProjectPath(resolvedRoot, logRelPath),
    `${logs.join('\n')}\n`,
  );

  const manifest: BuildManifest = BuildManifestSchema.parse({
    schemaVersion: CURRENT_SCHEMA_VERSION,
    buildId,
    createdAt,
    locale: input.locale,
    patchTargetMode,
    inputs: {
      baseRomSha256,
      modPatchSha256,
      translationsSnapshotHash,
    },
    adapters: [
      {
        name: 'ips-patcher',
        version: '0.1.0',
        parameters: { modVersion: modPatchMeta.modVersion },
      },
      {
        name: inserter.name,
        version: inserter.version,
        parameters: { insertedCount: insertResult.insertedCount },
      },
      {
        name: 'patch-generator',
        version: '0.1.0',
        parameters: { formats: patchFormats, targetMode: patchTargetMode },
      },
    ],
    validationSummary: {
      blockingErrors: readiness.validation.blockingErrorCount,
      warnings: readiness.validation.warningCount,
    },
    outputs: {
      testRomPath: testRomRelPath,
      testRomSha256,
      patches: patchOutputs,
    },
    status: 'succeeded',
    logPath: logRelPath,
  });

  await writeJsonAtomic(
    resolveSafeProjectPath(resolvedRoot, `${buildRelDir}/manifest.json`),
    manifest,
  );

  // Also emit a clean distributable manifest alongside patches (omitting local test ROM path)
  await writeJsonAtomic(
    resolveSafeProjectPath(
      resolvedRoot,
      `patches/tactics-ogre-cv2-${input.locale}-${buildId}.manifest.json`,
    ),
    {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      buildId,
      createdAt,
      locale: input.locale,
      patchTargetMode,
      expectedBaseSha256:
        patchTargetMode === 'cv2_patched_rom'
          ? sha256Bytes(cv2RomBytes)
          : baseRomSha256,
      expectedOutputSha256: testRomSha256,
      patches: patchOutputs,
    },
  );

  return {
    manifest,
    postBuildChecks: {
      romSizeBytes: postInspection.sizeBytes,
      checksumValid: postInspection.header.checksumValid,
      checksumHex,
      patchesVerified,
    },
    logs,
    warnings: insertResult.warnings,
  };
}

export async function listProjectBuilds(
  projectDir: string,
): Promise<BuildManifest[]> {
  const resolvedRoot = path.resolve(projectDir);
  const buildsRoot = resolveSafeProjectPath(resolvedRoot, 'builds');
  let dirs;
  try {
    dirs = await fs.readdir(buildsRoot, { withFileTypes: true });
  } catch {
    return [];
  }

  const manifests: BuildManifest[] = [];
  for (const entry of dirs) {
    if (!entry.isDirectory()) continue;
    const manifestRel = `builds/${entry.name}/manifest.json`;
    try {
      const manifest = await readJsonFile(
        resolveSafeProjectPath(resolvedRoot, manifestRel),
        BuildManifestSchema,
      );
      manifests.push(manifest);
    } catch {
      // Skip incomplete or non-manifest build directories
    }
  }

  return manifests.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function readBuildLog(
  projectDir: string,
  buildId: string,
): Promise<string> {
  const resolvedRoot = path.resolve(projectDir);
  const logAbs = resolveSafeProjectPath(
    resolvedRoot,
    `builds/${buildId}/build.log`,
  );
  return fs.readFile(logAbs, 'utf8');
}
