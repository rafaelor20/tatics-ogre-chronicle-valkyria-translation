import crypto from 'node:crypto';
import fs from 'node:fs/promises';

export const SNES_LOROM_HEADER_OFFSET = 0x7fc0;
export const SMC_HEADER_SIZE = 512;

export const EXPECTED_BASE_ROM = {
  title: 'Tactics Ogre         ',
  sizeBytes: 3_145_728,
  hasSmcHeader: false,
  mapMode: 0x30,
  country: 0x00,
  version: 0x02,
  romVersionLabel: 'J v1.2 (unheadered)',
  sha256: 'e5f123142d3239da71be8cee1891f92b8074dea8324186562c5ff3144fa76cd3',
} as const;

export const EXPECTED_CV2_ROM_TITLE = 'To_Chronicle_Valeria ';

export interface SnesLoRomHeader {
  readonly title: string;
  readonly mapMode: number;
  readonly romType: number;
  readonly romSizeByte: number;
  readonly sramSizeByte: number;
  readonly country: number;
  readonly developerId: number;
  readonly version: number;
  readonly checksumComplement: number;
  readonly checksum: number;
  readonly computedChecksum: number;
  readonly checksumValid: boolean;
}

export interface RomInspectionResult {
  readonly sizeBytes: number;
  readonly hasSmcHeader: boolean;
  readonly romBodySizeBytes: number;
  readonly sha256: string;
  readonly header: SnesLoRomHeader;
}

export type RomVerificationIssueCode =
  | 'ROM_TOO_SMALL'
  | 'SMC_HEADER_DETECTED'
  | 'UNEXPECTED_ROM_SIZE'
  | 'UNEXPECTED_ROM_TITLE'
  | 'UNEXPECTED_ROM_REVISION'
  | 'INVALID_SNES_CHECKSUM'
  | 'SHA256_MISMATCH';

export interface RomVerificationIssue {
  readonly code: RomVerificationIssueCode;
  readonly message: string;
  readonly expected: string;
  readonly detected: string;
}

export interface BaseRomVerificationResult {
  readonly verified: boolean;
  readonly inspection: RomInspectionResult;
  readonly issues: RomVerificationIssue[];
}

function sumBytes(data: Uint8Array, start: number, end: number): number {
  let total = 0;
  for (let i = start; i < end; i += 1) {
    total += data[i] ?? 0;
  }
  return total;
}

function largestPowerOfTwoAtMost(value: number): number {
  let power = 1;
  while (power * 2 <= value) {
    power *= 2;
  }
  return power;
}

export function calculateSnesLoRomChecksum(romBody: Uint8Array): number {
  const length = romBody.length;
  if (length < SNES_LOROM_HEADER_OFFSET + 0x20) {
    throw new Error('ROM buffer is too small to contain a SNES LoROM header.');
  }

  const basePower = largestPowerOfTwoAtMost(length);
  let sum = sumBytes(romBody, 0, basePower);

  // Neutralize the 4 existing checksum/complement bytes and add canonical complement+checksum sum (0x01FE).
  const existingFourSum =
    (romBody[SNES_LOROM_HEADER_OFFSET + 0x1c] ?? 0) +
    (romBody[SNES_LOROM_HEADER_OFFSET + 0x1d] ?? 0) +
    (romBody[SNES_LOROM_HEADER_OFFSET + 0x1e] ?? 0) +
    (romBody[SNES_LOROM_HEADER_OFFSET + 0x1f] ?? 0);
  sum = sum - existingFourSum + 0x01fe;

  const remainder = length - basePower;
  if (remainder > 0) {
    const remainderSum = sumBytes(romBody, basePower, length);
    const repeatCount = Math.floor(basePower / remainder);
    sum += remainderSum * repeatCount;
    const leftover = basePower - remainder * repeatCount;
    if (leftover > 0) {
      sum += sumBytes(romBody, basePower, basePower + leftover);
    }
  }

  return sum & 0xffff;
}

export function recalculateSnesLoRomChecksum(romBody: Uint8Array): Uint8Array {
  const copy = new Uint8Array(romBody);
  const checksum = calculateSnesLoRomChecksum(copy);
  const complement = checksum ^ 0xffff;

  copy[SNES_LOROM_HEADER_OFFSET + 0x1c] = complement & 0xff;
  copy[SNES_LOROM_HEADER_OFFSET + 0x1d] = (complement >> 8) & 0xff;
  copy[SNES_LOROM_HEADER_OFFSET + 0x1e] = checksum & 0xff;
  copy[SNES_LOROM_HEADER_OFFSET + 0x1f] = (checksum >> 8) & 0xff;

  return copy;
}

function readAsciiString(
  data: Uint8Array,
  offset: number,
  length: number,
): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    const byte = data[offset + i] ?? 0;
    out += byte >= 0x20 && byte <= 0x7e ? String.fromCharCode(byte) : '?';
  }
  return out;
}

export function inspectSnesRom(rawBytes: Uint8Array): RomInspectionResult {
  const sizeBytes = rawBytes.length;
  const hasSmcHeader = sizeBytes >= SMC_HEADER_SIZE && sizeBytes % 1024 === 512;
  const bodyOffset = hasSmcHeader ? SMC_HEADER_SIZE : 0;
  const romBody = rawBytes.subarray(bodyOffset);

  if (romBody.length < SNES_LOROM_HEADER_OFFSET + 0x20) {
    throw new Error(
      `File is too small (${sizeBytes} bytes) to be a valid SNES LoROM image.`,
    );
  }

  const h = SNES_LOROM_HEADER_OFFSET;
  const title = readAsciiString(romBody, h, 21);
  const mapMode = romBody[h + 0x15] ?? 0;
  const romType = romBody[h + 0x16] ?? 0;
  const romSizeByte = romBody[h + 0x17] ?? 0;
  const sramSizeByte = romBody[h + 0x18] ?? 0;
  const country = romBody[h + 0x19] ?? 0;
  const developerId = romBody[h + 0x1a] ?? 0;
  const checksumComplement =
    (romBody[h + 0x1c] ?? 0) | ((romBody[h + 0x1d] ?? 0) << 8);
  const checksum = (romBody[h + 0x1e] ?? 0) | ((romBody[h + 0x1f] ?? 0) << 8);
  const version = romBody[h + 0x1b] ?? 0;

  const computedChecksum = calculateSnesLoRomChecksum(romBody);
  const checksumValid =
    (checksum ^ checksumComplement) === 0xffff && checksum === computedChecksum;

  const sha256 = crypto.createHash('sha256').update(rawBytes).digest('hex');

  return {
    sizeBytes,
    hasSmcHeader,
    romBodySizeBytes: romBody.length,
    sha256,
    header: {
      title,
      mapMode,
      romType,
      romSizeByte,
      sramSizeByte,
      country,
      developerId,
      version,
      checksumComplement,
      checksum,
      computedChecksum,
      checksumValid,
    },
  };
}

export function verifyBaseRomBuffer(
  rawBytes: Uint8Array,
  options?: { expectedSha256?: string },
): BaseRomVerificationResult {
  const inspection = inspectSnesRom(rawBytes);
  const issues: RomVerificationIssue[] = [];
  const expectedSha256 = (
    options?.expectedSha256 ?? EXPECTED_BASE_ROM.sha256
  ).toLowerCase();

  if (inspection.hasSmcHeader) {
    issues.push({
      code: 'SMC_HEADER_DETECTED',
      message:
        'Detected a 512-byte SMC copier header. Chronicle Valkyria 1.66 requires an unheadered 3.00 MiB SNES ROM.',
      expected: 'Unheadered (0-byte header)',
      detected: '512-byte SMC header present',
    });
  }

  if (inspection.romBodySizeBytes !== EXPECTED_BASE_ROM.sizeBytes) {
    issues.push({
      code: 'UNEXPECTED_ROM_SIZE',
      message:
        'ROM body size does not match clean Tactics Ogre (J) (V1.2). Pre-patched or expanded 4 MiB ROMs cannot be used as the base ROM.',
      expected: `${EXPECTED_BASE_ROM.sizeBytes} bytes (3.00 MiB)`,
      detected: `${inspection.romBodySizeBytes} bytes`,
    });
  }

  if (inspection.header.title !== EXPECTED_BASE_ROM.title) {
    issues.push({
      code: 'UNEXPECTED_ROM_TITLE',
      message:
        'SNES internal LoROM title does not match clean Tactics Ogre (J).',
      expected: EXPECTED_BASE_ROM.title.trim(),
      detected: inspection.header.title.trim(),
    });
  }

  if (
    inspection.header.version !== EXPECTED_BASE_ROM.version ||
    inspection.header.country !== EXPECTED_BASE_ROM.country
  ) {
    issues.push({
      code: 'UNEXPECTED_ROM_REVISION',
      message:
        'ROM revision or region does not match Tactics Ogre (Japan, v1.2).',
      expected: `country=0x${EXPECTED_BASE_ROM.country.toString(16).padStart(2, '0')}, version=0x${EXPECTED_BASE_ROM.version.toString(16).padStart(2, '0')}`,
      detected: `country=0x${inspection.header.country.toString(16).padStart(2, '0')}, version=0x${inspection.header.version.toString(16).padStart(2, '0')}`,
    });
  }

  if (!inspection.header.checksumValid) {
    issues.push({
      code: 'INVALID_SNES_CHECKSUM',
      message: 'SNES internal LoROM checksum or complement is invalid.',
      expected: `0x${inspection.header.computedChecksum.toString(16).padStart(4, '0').toUpperCase()}`,
      detected: `0x${inspection.header.checksum.toString(16).padStart(4, '0').toUpperCase()} (comp 0x${inspection.header.checksumComplement.toString(16).padStart(4, '0').toUpperCase()})`,
    });
  }

  if (inspection.sha256.toLowerCase() !== expectedSha256) {
    issues.push({
      code: 'SHA256_MISMATCH',
      message:
        'ROM SHA-256 does not match the verified Tactics Ogre (J) (V1.2) base ROM fingerprint.',
      expected: expectedSha256,
      detected: inspection.sha256,
    });
  }

  return {
    verified: issues.length === 0,
    inspection,
    issues,
  };
}

export async function verifyBaseRomFile(
  filePath: string,
  options?: { expectedSha256?: string },
): Promise<BaseRomVerificationResult> {
  const bytes = await fs.readFile(filePath);
  return verifyBaseRomBuffer(bytes, options);
}
