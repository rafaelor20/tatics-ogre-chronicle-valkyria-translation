import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  EXPECTED_BASE_ROM,
  calculateSnesLoRomChecksum,
  inspectSnesRom,
  recalculateSnesLoRomChecksum,
  verifyBaseRomBuffer,
} from '../../src/adapters/romInspector';

function createSyntheticLoRom(options: {
  sizeBytes?: number;
  withSmcHeader?: boolean;
  title?: string;
  mapMode?: number;
  romType?: number;
  romSizeByte?: number;
  sramSizeByte?: number;
  country?: number;
  version?: number;
  corruptChecksum?: boolean;
}): Uint8Array {
  const romSize = options.sizeBytes ?? 3 * 1024 * 1024;
  const rom = new Uint8Array(romSize);
  const headerOffset = 0x7fc0;

  const title = (options.title ?? 'Tactics Ogre         ')
    .padEnd(21, ' ')
    .slice(0, 21);
  for (let i = 0; i < 21; i += 1) {
    rom[headerOffset + i] = title.charCodeAt(i);
  }
  rom[headerOffset + 0x15] = options.mapMode ?? 0x30;
  rom[headerOffset + 0x16] = options.romType ?? 0x02;
  rom[headerOffset + 0x17] = options.romSizeByte ?? 0x0c;
  rom[headerOffset + 0x18] = options.sramSizeByte ?? 0x03;
  rom[headerOffset + 0x19] = options.country ?? 0x00;
  rom[headerOffset + 0x1a] = 0x00;
  rom[headerOffset + 0x1b] = options.version ?? 0x02;

  const fixed = recalculateSnesLoRomChecksum(rom);
  if (options.corruptChecksum) {
    fixed[headerOffset + 0x1e] = (fixed[headerOffset + 0x1e] ?? 0) ^ 0xff;
  }

  if (options.withSmcHeader) {
    const withHeader = new Uint8Array(512 + fixed.length);
    withHeader.set(fixed, 512);
    return withHeader;
  }

  return fixed;
}

describe('romInspector', () => {
  it('calculates and repairs SNES LoROM checksums for 3 MiB (mirrored) and 4 MiB ROMs', () => {
    const rom3m = createSyntheticLoRom({ sizeBytes: 3 * 1024 * 1024 });
    const info3m = inspectSnesRom(rom3m);
    expect(info3m.hasSmcHeader).toBe(false);
    expect(info3m.header.title).toBe('Tactics Ogre         ');
    expect(info3m.header.version).toBe(0x02);
    expect(info3m.header.checksumValid).toBe(true);
    expect(info3m.header.computedChecksum).toBe(info3m.header.checksum);

    const rom4m = createSyntheticLoRom({ sizeBytes: 4 * 1024 * 1024 });
    const info4m = inspectSnesRom(rom4m);
    expect(info4m.header.checksumValid).toBe(true);
    expect(calculateSnesLoRomChecksum(rom4m)).toBe(info4m.header.checksum);
  });

  it('detects 512-byte SMC copier headers and rejects them for base ROM verification', () => {
    const headered = createSyntheticLoRom({ withSmcHeader: true });
    const inspected = inspectSnesRom(headered);
    expect(inspected.hasSmcHeader).toBe(true);
    expect(inspected.romBodySizeBytes).toBe(3 * 1024 * 1024);

    const verification = verifyBaseRomBuffer(headered);
    expect(verification.verified).toBe(false);
    expect(
      verification.issues.some((issue) => issue.code === 'SMC_HEADER_DETECTED'),
    ).toBe(true);
  });

  it('rejects incompatible pre-patched 4 MiB ROMs, wrong revisions, and corrupted checksums with clear diagnostics', () => {
    const expanded4m = createSyntheticLoRom({ sizeBytes: 4 * 1024 * 1024 });
    const res4m = verifyBaseRomBuffer(expanded4m);
    expect(res4m.verified).toBe(false);
    expect(
      res4m.issues.some((issue) => issue.code === 'UNEXPECTED_ROM_SIZE'),
    ).toBe(true);

    const wrongRev = createSyntheticLoRom({ version: 0x00 });
    const resRev = verifyBaseRomBuffer(wrongRev);
    expect(resRev.verified).toBe(false);
    expect(
      resRev.issues.some((issue) => issue.code === 'UNEXPECTED_ROM_REVISION'),
    ).toBe(true);

    const badCsum = createSyntheticLoRom({ corruptChecksum: true });
    const resCsum = verifyBaseRomBuffer(badCsum);
    expect(resCsum.verified).toBe(false);
    expect(
      resCsum.issues.some((issue) => issue.code === 'INVALID_SNES_CHECKSUM'),
    ).toBe(true);
  });

  it('verifies a matching base ROM when all header properties and expected SHA-256 match', () => {
    const rom = createSyntheticLoRom({
      sizeBytes: EXPECTED_BASE_ROM.sizeBytes,
    });
    const sha256 = crypto.createHash('sha256').update(rom).digest('hex');

    const result = verifyBaseRomBuffer(rom, { expectedSha256: sha256 });
    expect(result.verified).toBe(true);
    expect(result.issues).toEqual([]);
    expect(result.inspection.sha256).toBe(sha256);

    const mismatch = verifyBaseRomBuffer(rom);
    expect(mismatch.verified).toBe(false);
    expect(
      mismatch.issues.some((issue) => issue.code === 'SHA256_MISMATCH'),
    ).toBe(true);
  });
});
