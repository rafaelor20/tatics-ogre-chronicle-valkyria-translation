import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  applyBpsPatch,
  applyIpsPatch,
  createIpsPatch,
} from '../../src/adapters/patchAdapter';
import {
  EXPECTED_BASE_ROM,
  inspectSnesRom,
  recalculateSnesLoRomChecksum,
} from '../../src/adapters/romInspector';
import { encodeToCv2Text } from '../../src/adapters/toCv2TextCodec';
import {
  BuildError,
  checkBuildReadiness,
  listProjectBuilds,
  readBuildLog,
  runProjectBuild,
} from '../../src/core/buildService';
import { runProjectExtraction } from '../../src/core/extractionService';
import { createProject } from '../../src/core/projectService';
import {
  registerBaseRom,
  registerModPatch,
} from '../../src/core/sourceVerificationService';
import { saveTranslationEntry } from '../../src/core/translationService';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'to-cv2-build-'));
  tempDirs.push(dir);
  return dir;
}

function writeNullTerminated(rom: Uint8Array, off: number, text: string): void {
  const { bytes } = encodeToCv2Text(text);
  rom.set(bytes, off);
  rom[off + bytes.length] = 0x00;
}

function writeBank06Pointer(rom: Uint8Array, idx: number, pc: number): void {
  const ptrAddr = 0x640c7 + idx * 2;
  const lorom16 = 0x8000 + (pc & 0x7fff);
  rom[ptrAddr] = lorom16 & 0xff;
  rom[ptrAddr + 1] = (lorom16 >> 8) & 0xff;
}

async function setupBuildableProject(): Promise<{
  projectDir: string;
  baseRomPath: string;
  baseRomBytes: Uint8Array;
  baseRomSha: string;
  cv2RomBytes: Uint8Array;
  modPatchSha: string;
}> {
  const projectDir = await makeTempDir();
  const sourceDir = await makeTempDir();
  await createProject({ projectDir, name: 'Build Test Project' });

  const baseRaw = new Uint8Array(EXPECTED_BASE_ROM.sizeBytes);
  const h = 0x7fc0;
  for (let i = 0; i < EXPECTED_BASE_ROM.title.length; i += 1) {
    baseRaw[h + i] = EXPECTED_BASE_ROM.title.charCodeAt(i);
  }
  baseRaw[h + 0x15] = EXPECTED_BASE_ROM.mapMode;
  baseRaw[h + 0x16] = 0x02;
  baseRaw[h + 0x17] = 0x0c;
  baseRaw[h + 0x18] = 0x03;
  baseRaw[h + 0x19] = EXPECTED_BASE_ROM.country;
  baseRaw[h + 0x1b] = EXPECTED_BASE_ROM.version;

  for (let i = 0; i < 2510; i += 1) {
    writeBank06Pointer(baseRaw, i, 0x60030);
  }
  writeNullTerminated(baseRaw, 0x61b81, 'ソルジャー');
  writeBank06Pointer(baseRaw, 1204, 0x61b81);

  const baseRomBytes = recalculateSnesLoRomChecksum(baseRaw);
  const baseRomSha = crypto
    .createHash('sha256')
    .update(baseRomBytes)
    .digest('hex');
  const baseRomPath = path.join(sourceDir, 'base.sfc');
  await fs.writeFile(baseRomPath, baseRomBytes);

  const cv2Raw = new Uint8Array(4 * 1024 * 1024);
  cv2Raw.set(baseRomBytes);
  cv2Raw.fill(0xff, 0x65dbb, 0x67fc0);
  writeNullTerminated(cv2Raw, 0x306240, 'パラディン');
  const cv2RomBytes = recalculateSnesLoRomChecksum(cv2Raw);

  const ipsBytes = createIpsPatch(baseRomBytes, cv2RomBytes);
  const modPatchSha = crypto
    .createHash('sha256')
    .update(ipsBytes)
    .digest('hex');
  const modPatchPath = path.join(sourceDir, 'TO_CV2_v166.ips');
  await fs.writeFile(modPatchPath, ipsBytes);

  await registerBaseRom(projectDir, baseRomPath, {
    expectedSha256: baseRomSha,
  });
  await registerModPatch(projectDir, modPatchPath, {
    expectedSha256: modPatchSha,
  });

  await runProjectExtraction(projectDir);

  return {
    projectDir,
    baseRomPath,
    baseRomBytes,
    baseRomSha,
    cv2RomBytes,
    modPatchSha,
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

describe('buildService', () => {
  it('blocks compilation when blocking validation errors exist', async () => {
    const env = await setupBuildableProject();

    // Mark entry as error status (blocking!)
    await saveTranslationEntry(env.projectDir, {
      locale: 'en',
      category: 'classes',
      entryId: 'classes.cv2.00cf',
      translatedText: 'Paladin',
      status: 'error',
    });

    const readiness = await checkBuildReadiness(env.projectDir, 'en', {
      expectedBaseRomSha256: env.baseRomSha,
      expectedModPatchSha256: env.modPatchSha,
    });
    expect(readiness.ready).toBe(false);
    expect(readiness.validation.blockingErrorCount).toBeGreaterThan(0);

    await expect(
      runProjectBuild(
        env.projectDir,
        { locale: 'en' },
        {
          expectedBaseRomSha256: env.baseRomSha,
          expectedModPatchSha256: env.modPatchSha,
        },
      ),
    ).rejects.toThrow(BuildError);
  });

  it('compiles a valid local test ROM, generates verified BPS & IPS patches without leaking ROMs, and records manifest/log', async () => {
    const env = await setupBuildableProject();

    await saveTranslationEntry(env.projectDir, {
      locale: 'en',
      category: 'classes',
      entryId: 'classes.bank06.1204',
      translatedText: 'Soldier',
      status: 'approved',
    });
    await saveTranslationEntry(env.projectDir, {
      locale: 'en',
      category: 'classes',
      entryId: 'classes.cv2.00cf',
      translatedText: 'Paladin',
      status: 'approved',
    });

    const result = await runProjectBuild(
      env.projectDir,
      {
        locale: 'en',
        patchFormats: ['bps', 'ips'],
        patchTargetMode: 'cv2_patched_rom',
      },
      {
        expectedBaseRomSha256: env.baseRomSha,
        expectedModPatchSha256: env.modPatchSha,
      },
    );

    expect(result.manifest.status).toBe('succeeded');
    expect(result.manifest.validationSummary.blockingErrors).toBe(0);
    expect(result.postBuildChecks.checksumValid).toBe(true);
    expect(result.postBuildChecks.patchesVerified).toBe(true);

    // Original source ROM must remain byte-for-byte untouched
    const baseOnDisk = await fs.readFile(env.baseRomPath);
    expect(baseOnDisk).toEqual(Buffer.from(env.baseRomBytes));

    // Verify compiled ROM header & checksum
    const testRomAbs = path.join(
      env.projectDir,
      result.manifest.outputs.testRomPath ?? '',
    );
    const compiledRom = await fs.readFile(testRomAbs);
    const inspected = inspectSnesRom(compiledRom);
    expect(inspected.header.checksumValid).toBe(true);

    // Verify patches/ contains ZERO .sfc/.smc files and each patch reproduces the exact test ROM
    const patchDirFiles = await fs.readdir(
      path.join(env.projectDir, 'patches'),
    );
    expect(
      patchDirFiles.some((f) => f.endsWith('.sfc') || f.endsWith('.smc')),
    ).toBe(false);

    const bpsOut = result.manifest.outputs.patches.find(
      (p) => p.format === 'bps',
    );
    const ipsOut = result.manifest.outputs.patches.find(
      (p) => p.format === 'ips',
    );
    expect(bpsOut).toBeDefined();
    expect(ipsOut).toBeDefined();

    const bpsBytes = await fs.readFile(path.join(env.projectDir, bpsOut!.path));
    const ipsBytes = await fs.readFile(path.join(env.projectDir, ipsOut!.path));

    expect(applyBpsPatch(env.cv2RomBytes, bpsBytes)).toEqual(
      new Uint8Array(compiledRom),
    );
    expect(applyIpsPatch(env.cv2RomBytes, ipsBytes)).toEqual(
      new Uint8Array(compiledRom),
    );

    // Verify build history & log reading
    const builds = await listProjectBuilds(env.projectDir);
    expect(builds).toHaveLength(1);
    expect(builds[0]?.buildId).toBe(result.manifest.buildId);

    const logText = await readBuildLog(env.projectDir, result.manifest.buildId);
    expect(logText).toContain('Build succeeded');
  }, 15_000);
});
