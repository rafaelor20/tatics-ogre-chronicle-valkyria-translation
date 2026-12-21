import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createIpsPatch } from '../../src/adapters/patchAdapter';
import {
  EXPECTED_BASE_ROM,
  recalculateSnesLoRomChecksum,
} from '../../src/adapters/romInspector';
import { createProject, openProject } from '../../src/core/projectService';
import {
  registerBaseRom,
  registerModPatch,
  verifyProjectSources,
} from '../../src/core/sourceVerificationService';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'to-cv2-srcverify-'));
  tempDirs.push(dir);
  return dir;
}

function makeValidSyntheticBaseRom(): Uint8Array {
  const rom = new Uint8Array(EXPECTED_BASE_ROM.sizeBytes);
  const h = 0x7fc0;
  for (let i = 0; i < EXPECTED_BASE_ROM.title.length; i += 1) {
    rom[h + i] = EXPECTED_BASE_ROM.title.charCodeAt(i);
  }
  rom[h + 0x15] = EXPECTED_BASE_ROM.mapMode;
  rom[h + 0x16] = 0x02;
  rom[h + 0x17] = 0x0c;
  rom[h + 0x18] = 0x03;
  rom[h + 0x19] = EXPECTED_BASE_ROM.country;
  rom[h + 0x1b] = EXPECTED_BASE_ROM.version;
  return recalculateSnesLoRomChecksum(rom);
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe('sourceVerificationService', () => {
  it('registers verified base ROM and mod patch without copying binaries into translations or patches', async () => {
    const projectDir = await makeTempDir();
    const externalDir = await makeTempDir();
    await createProject({ projectDir, name: 'Source Test Project' });

    const romBytes = makeValidSyntheticBaseRom();
    const romSha = crypto.createHash('sha256').update(romBytes).digest('hex');
    const romPath = path.join(externalDir, 'base.sfc');
    await fs.writeFile(romPath, romBytes);

    const ipsBytes = createIpsPatch(
      new Uint8Array([0, 1, 2]),
      new Uint8Array([0, 9, 2]),
    );
    const ipsSha = crypto.createHash('sha256').update(ipsBytes).digest('hex');
    const ipsPath = path.join(externalDir, 'TO_CV2_v166.ips');
    await fs.writeFile(ipsPath, ipsBytes);

    const romReg = await registerBaseRom(projectDir, romPath, {
      expectedSha256: romSha,
    });
    expect(romReg.verified).toBe(true);
    expect(romReg.project.sourceFiles.baseRom?.sha256).toBe(romSha);

    const modReg = await registerModPatch(projectDir, ipsPath, {
      expectedSha256: ipsSha,
      modDirectoryPath: externalDir,
    });
    expect(modReg.verified).toBe(true);
    expect(modReg.project.sourceFiles.modPatch?.sha256).toBe(ipsSha);
    expect(modReg.project.sourceFiles.modDirectoryPath).toBe(externalDir);

    const recheck = await verifyProjectSources(projectDir, {
      expectedBaseRomSha256: romSha,
      expectedModPatchSha256: ipsSha,
    });
    expect(recheck.allVerified).toBe(true);

    // Ensure no ROM binaries were copied into translations/ or patches/
    expect(await fs.readdir(path.join(projectDir, 'patches'))).toEqual([]);
    expect(
      await fs.readdir(path.join(projectDir, 'translations', 'en')),
    ).toEqual(['locale.json']);
  });

  it('rejects incompatible base ROM and invalid mod patch without mutating project.json', async () => {
    const projectDir = await makeTempDir();
    const externalDir = await makeTempDir();
    await createProject({ projectDir, name: 'Reject Invalid Sources' });

    const badRomPath = path.join(externalDir, 'wrong.sfc');
    const badRom = new Uint8Array(4 * 1024 * 1024);
    await fs.writeFile(badRomPath, badRom);

    const badPatchPath = path.join(externalDir, 'bad.ips');
    await fs.writeFile(badPatchPath, 'not-an-ips-file', 'utf8');

    const romRes = await registerBaseRom(projectDir, badRomPath);
    expect(romRes.verified).toBe(false);
    expect(romRes.verification.issues.length).toBeGreaterThan(0);

    const modRes = await registerModPatch(projectDir, badPatchPath);
    expect(modRes.verified).toBe(false);
    expect(modRes.verification.issues.length).toBeGreaterThan(0);

    const persisted = await openProject(projectDir);
    expect(persisted.sourceFiles.baseRom).toBeUndefined();
    expect(persisted.sourceFiles.modPatch).toBeUndefined();
  });
});
