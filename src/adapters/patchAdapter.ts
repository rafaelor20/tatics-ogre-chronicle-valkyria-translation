import crypto from 'node:crypto';
import fs from 'node:fs/promises';

export const EXPECTED_CV2_MOD_PATCH = {
  modVersion: 'TO_CV2_v166',
  fileName: 'TO_CV2_v166.ips',
  sha256: '8b44f3dc3597626074f389477721aa0fc6cab3103e48f4ac19c94b0c9c5c0c0d',
} as const;

const IPS_MAGIC = new Uint8Array([0x50, 0x41, 0x54, 0x43, 0x48]); // "PATCH"
const IPS_EOF = new Uint8Array([0x45, 0x4f, 0x46]); // "EOF"
const IPS_EOF_OFFSET = 0x454f46;
const IPS_MAX_OFFSET = 0xffffff;

const BPS_MAGIC = new Uint8Array([0x42, 0x50, 0x53, 0x31]); // "BPS1"

export type PatchErrorCode =
  | 'INVALID_IPS_HEADER'
  | 'CORRUPT_IPS_RECORD'
  | 'IPS_OFFSET_OUT_OF_RANGE'
  | 'INVALID_BPS_HEADER'
  | 'CORRUPT_BPS_PATCH'
  | 'BPS_CHECKSUM_MISMATCH'
  | 'BPS_SIZE_MISMATCH';

export class PatchError extends Error {
  readonly code: PatchErrorCode;

  constructor(code: PatchErrorCode, message: string) {
    super(message);
    this.name = 'PatchError';
    this.code = code;
  }
}

export interface IpsInspectionResult {
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly recordCount: number;
  readonly minOffset: number;
  readonly maxEndOffset: number;
  readonly truncateSize: number | null;
}

export interface ModPatchVerificationIssue {
  readonly code: 'INVALID_IPS_FORMAT' | 'SHA256_MISMATCH';
  readonly message: string;
  readonly expected: string;
  readonly detected: string;
}

export interface ModPatchVerificationResult {
  readonly verified: boolean;
  readonly inspection: IpsInspectionResult | null;
  readonly issues: ModPatchVerificationIssue[];
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let bit = 0; bit < 8; bit += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    const tableEntry = CRC32_TABLE[(crc ^ (data[i] ?? 0)) & 0xff] ?? 0;
    crc = tableEntry ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function bytesEqualAt(
  data: Uint8Array,
  offset: number,
  expected: Uint8Array,
): boolean {
  if (offset + expected.length > data.length) {
    return false;
  }
  for (let i = 0; i < expected.length; i += 1) {
    if (data[offset + i] !== expected[i]) {
      return false;
    }
  }
  return true;
}

function readUint16BE(data: Uint8Array, offset: number): number {
  return ((data[offset] ?? 0) << 8) | (data[offset + 1] ?? 0);
}

function readUint24BE(data: Uint8Array, offset: number): number {
  return (
    ((data[offset] ?? 0) << 16) |
    ((data[offset + 1] ?? 0) << 8) |
    (data[offset + 2] ?? 0)
  );
}

function readUint32LE(data: Uint8Array, offset: number): number {
  return (
    ((data[offset] ?? 0) |
      ((data[offset + 1] ?? 0) << 8) |
      ((data[offset + 2] ?? 0) << 16) |
      ((data[offset + 3] ?? 0) << 24)) >>>
    0
  );
}

function writeUint32LE(
  target: Uint8Array,
  offset: number,
  value: number,
): void {
  target[offset] = value & 0xff;
  target[offset + 1] = (value >>> 8) & 0xff;
  target[offset + 2] = (value >>> 16) & 0xff;
  target[offset + 3] = (value >>> 24) & 0xff;
}

export function inspectIpsPatch(patchBytes: Uint8Array): IpsInspectionResult {
  if (patchBytes.length < 8 || !bytesEqualAt(patchBytes, 0, IPS_MAGIC)) {
    throw new PatchError(
      'INVALID_IPS_HEADER',
      'File does not start with a valid IPS "PATCH" header.',
    );
  }

  let pos = 5;
  let recordCount = 0;
  let minOffset = Number.POSITIVE_INFINITY;
  let maxEndOffset = 0;
  let foundEof = false;
  let truncateSize: number | null = null;

  while (pos + 3 <= patchBytes.length) {
    if (bytesEqualAt(patchBytes, pos, IPS_EOF)) {
      pos += 3;
      foundEof = true;
      const remaining = patchBytes.length - pos;
      if (remaining === 3) {
        truncateSize = readUint24BE(patchBytes, pos);
        pos += 3;
      } else if (remaining !== 0) {
        throw new PatchError(
          'CORRUPT_IPS_RECORD',
          `Unexpected ${remaining} trailing bytes after IPS EOF marker.`,
        );
      }
      break;
    }

    if (pos + 5 > patchBytes.length) {
      throw new PatchError(
        'CORRUPT_IPS_RECORD',
        `Truncated IPS record header at byte 0x${pos.toString(16)}.`,
      );
    }

    const offset = readUint24BE(patchBytes, pos);
    const size = readUint16BE(patchBytes, pos + 3);
    pos += 5;

    let endOffset: number;
    if (size === 0) {
      if (pos + 3 > patchBytes.length) {
        throw new PatchError(
          'CORRUPT_IPS_RECORD',
          `Truncated IPS RLE record at byte 0x${pos.toString(16)}.`,
        );
      }
      const rleSize = readUint16BE(patchBytes, pos);
      pos += 3;
      endOffset = offset + rleSize;
    } else {
      if (pos + size > patchBytes.length) {
        throw new PatchError(
          'CORRUPT_IPS_RECORD',
          `Truncated IPS payload at byte 0x${pos.toString(16)} (expected ${size} bytes).`,
        );
      }
      pos += size;
      endOffset = offset + size;
    }

    recordCount += 1;
    if (offset < minOffset) {
      minOffset = offset;
    }
    if (endOffset > maxEndOffset) {
      maxEndOffset = endOffset;
    }
  }

  if (!foundEof) {
    throw new PatchError(
      'CORRUPT_IPS_RECORD',
      'IPS patch is missing the terminating "EOF" marker.',
    );
  }

  const sha256 = crypto.createHash('sha256').update(patchBytes).digest('hex');

  return {
    sizeBytes: patchBytes.length,
    sha256,
    recordCount,
    minOffset: recordCount > 0 ? minOffset : 0,
    maxEndOffset,
    truncateSize,
  };
}

export function verifyModPatchBuffer(
  patchBytes: Uint8Array,
  options?: { expectedSha256?: string },
): ModPatchVerificationResult {
  const expectedSha256 = (
    options?.expectedSha256 ?? EXPECTED_CV2_MOD_PATCH.sha256
  ).toLowerCase();

  let inspection: IpsInspectionResult;
  try {
    inspection = inspectIpsPatch(patchBytes);
  } catch (error) {
    return {
      verified: false,
      inspection: null,
      issues: [
        {
          code: 'INVALID_IPS_FORMAT',
          message:
            error instanceof Error
              ? error.message
              : 'File is not a valid IPS patch.',
          expected: 'Valid IPS patch (PATCH...EOF)',
          detected: 'Malformed or unrecognized binary file',
        },
      ],
    };
  }

  const issues: ModPatchVerificationIssue[] = [];
  if (inspection.sha256.toLowerCase() !== expectedSha256) {
    issues.push({
      code: 'SHA256_MISMATCH',
      message:
        'IPS patch SHA-256 does not match verified Chronicle Valkyria 1.66 (TO_CV2_v166.ips).',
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

export async function verifyModPatchFile(
  filePath: string,
  options?: { expectedSha256?: string },
): Promise<ModPatchVerificationResult> {
  const bytes = await fs.readFile(filePath);
  return verifyModPatchBuffer(bytes, options);
}

export function applyIpsPatch(
  sourceBytes: Uint8Array,
  patchBytes: Uint8Array,
): Uint8Array {
  const inspection = inspectIpsPatch(patchBytes);
  const targetLength = Math.max(sourceBytes.length, inspection.maxEndOffset);
  const output = new Uint8Array(targetLength);
  output.set(sourceBytes, 0);

  let pos = 5;
  while (pos + 3 <= patchBytes.length) {
    if (bytesEqualAt(patchBytes, pos, IPS_EOF)) {
      break;
    }

    const offset = readUint24BE(patchBytes, pos);
    const size = readUint16BE(patchBytes, pos + 3);
    pos += 5;

    if (size === 0) {
      const rleSize = readUint16BE(patchBytes, pos);
      const value = patchBytes[pos + 2] ?? 0;
      pos += 3;
      output.fill(value, offset, offset + rleSize);
    } else {
      output.set(patchBytes.subarray(pos, pos + size), offset);
      pos += size;
    }
  }

  if (
    inspection.truncateSize !== null &&
    inspection.truncateSize < output.length
  ) {
    return output.slice(0, inspection.truncateSize);
  }

  return output;
}

export function createIpsPatch(
  sourceBytes: Uint8Array,
  targetBytes: Uint8Array,
): Uint8Array {
  if (targetBytes.length > IPS_MAX_OFFSET + 1) {
    throw new PatchError(
      'IPS_OFFSET_OUT_OF_RANGE',
      `Target size (${targetBytes.length} bytes) exceeds the IPS 16 MiB limit; use BPS instead.`,
    );
  }

  const chunks: Uint8Array[] = [IPS_MAGIC];
  const targetLen = targetBytes.length;
  let pos = 0;

  while (pos < targetLen) {
    const srcByte = pos < sourceBytes.length ? sourceBytes[pos] : undefined;
    if (srcByte === targetBytes[pos]) {
      pos += 1;
      continue;
    }

    let start = pos;
    while (pos < targetLen && pos - start < 0xffff) {
      const curSrc = pos < sourceBytes.length ? sourceBytes[pos] : undefined;
      if (curSrc === targetBytes[pos]) {
        // Merge short matching gaps (<= 5 bytes) to avoid redundant 5-byte record headers.
        let gap = 0;
        while (
          pos + gap < targetLen &&
          gap <= 5 &&
          (pos + gap < sourceBytes.length
            ? sourceBytes[pos + gap]
            : undefined) === targetBytes[pos + gap]
        ) {
          gap += 1;
        }
        if (gap > 5 || pos + gap >= targetLen) {
          break;
        }
        pos += gap;
      } else {
        pos += 1;
      }
    }

    if (start === IPS_EOF_OFFSET) {
      start -= 1;
    }

    let length = pos - start;
    if (length > 0xffff) {
      length = 0xffff;
      pos = start + length;
    }

    if (start > IPS_MAX_OFFSET) {
      throw new PatchError(
        'IPS_OFFSET_OUT_OF_RANGE',
        `IPS record offset 0x${start.toString(16)} exceeds 24-bit IPS limit.`,
      );
    }

    const header = new Uint8Array(5);
    header[0] = (start >>> 16) & 0xff;
    header[1] = (start >>> 8) & 0xff;
    header[2] = start & 0xff;
    header[3] = (length >>> 8) & 0xff;
    header[4] = length & 0xff;
    chunks.push(header, targetBytes.subarray(start, start + length));
  }

  chunks.push(IPS_EOF);

  if (targetBytes.length < sourceBytes.length) {
    const trunc = new Uint8Array(3);
    trunc[0] = (targetBytes.length >>> 16) & 0xff;
    trunc[1] = (targetBytes.length >>> 8) & 0xff;
    trunc[2] = targetBytes.length & 0xff;
    chunks.push(trunc);
  }

  const totalSize = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const result = new Uint8Array(totalSize);
  let cursor = 0;
  for (const chunk of chunks) {
    result.set(chunk, cursor);
    cursor += chunk.length;
  }
  return result;
}

function encodeBpsVarInt(value: number, out: number[]): void {
  let n = value;
  while (true) {
    const x = n & 0x7f;
    n = Math.floor(n / 128);
    if (n === 0) {
      out.push(0x80 | x);
      break;
    }
    out.push(x);
    n -= 1;
  }
}

class BpsReader {
  private offset = 0;
  private readonly data: Uint8Array;
  private readonly limit: number;

  constructor(data: Uint8Array, limit: number) {
    this.data = data;
    this.limit = limit;
  }

  get position(): number {
    return this.offset;
  }

  readByte(): number {
    if (this.offset >= this.limit) {
      throw new PatchError(
        'CORRUPT_BPS_PATCH',
        'Unexpected end of BPS patch stream.',
      );
    }
    const byte = this.data[this.offset] ?? 0;
    this.offset += 1;
    return byte;
  }

  readVarInt(): number {
    let data = 0;
    let shift = 1;
    while (true) {
      const x = this.readByte();
      data += (x & 0x7f) * shift;
      if ((x & 0x80) !== 0) {
        return data;
      }
      shift *= 128;
      data += shift;
    }
  }

  skip(count: number): void {
    if (this.offset + count > this.limit) {
      throw new PatchError(
        'CORRUPT_BPS_PATCH',
        'Unexpected end of BPS patch metadata.',
      );
    }
    this.offset += count;
  }
}

export function createBpsPatch(
  sourceBytes: Uint8Array,
  targetBytes: Uint8Array,
  metadata = '',
): Uint8Array {
  const metadataBytes = new TextEncoder().encode(metadata);
  const bodyChunks: Uint8Array[] = [];

  const headerBytes: number[] = Array.from(BPS_MAGIC);
  encodeBpsVarInt(sourceBytes.length, headerBytes);
  encodeBpsVarInt(targetBytes.length, headerBytes);
  encodeBpsVarInt(metadataBytes.length, headerBytes);
  bodyChunks.push(new Uint8Array(headerBytes));
  if (metadataBytes.length > 0) {
    bodyChunks.push(metadataBytes);
  }

  const targetLen = targetBytes.length;
  let pos = 0;

  while (pos < targetLen) {
    // Emit SourceRead run for matching bytes at same offset
    let matchLen = 0;
    while (
      pos + matchLen < targetLen &&
      pos + matchLen < sourceBytes.length &&
      sourceBytes[pos + matchLen] === targetBytes[pos + matchLen]
    ) {
      matchLen += 1;
    }

    if (matchLen > 0) {
      const cmd: number[] = [];
      encodeBpsVarInt(((matchLen - 1) << 2) | 0, cmd);
      bodyChunks.push(new Uint8Array(cmd));
      pos += matchLen;
      continue;
    }

    // Emit TargetRead run for differing or appended bytes
    const diffStart = pos;
    while (
      pos < targetLen &&
      (pos >= sourceBytes.length || sourceBytes[pos] !== targetBytes[pos])
    ) {
      pos += 1;
    }
    const diffLen = pos - diffStart;
    const cmd: number[] = [];
    encodeBpsVarInt(((diffLen - 1) << 2) | 1, cmd);
    bodyChunks.push(new Uint8Array(cmd));
    bodyChunks.push(targetBytes.subarray(diffStart, pos));
  }

  const bodySize = bodyChunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const full = new Uint8Array(bodySize + 12);
  let cursor = 0;
  for (const chunk of bodyChunks) {
    full.set(chunk, cursor);
    cursor += chunk.length;
  }

  writeUint32LE(full, bodySize, crc32(sourceBytes));
  writeUint32LE(full, bodySize + 4, crc32(targetBytes));
  writeUint32LE(full, bodySize + 8, crc32(full.subarray(0, bodySize + 8)));

  return full;
}

export function applyBpsPatch(
  sourceBytes: Uint8Array,
  patchBytes: Uint8Array,
): Uint8Array {
  if (patchBytes.length < 16 || !bytesEqualAt(patchBytes, 0, BPS_MAGIC)) {
    throw new PatchError(
      'INVALID_BPS_HEADER',
      'File does not start with a valid "BPS1" header.',
    );
  }

  const footerOffset = patchBytes.length - 12;
  const expectedSourceCrc = readUint32LE(patchBytes, footerOffset);
  const expectedTargetCrc = readUint32LE(patchBytes, footerOffset + 4);
  const expectedPatchCrc = readUint32LE(patchBytes, footerOffset + 8);

  const actualPatchCrc = crc32(patchBytes.subarray(0, footerOffset + 8));
  if (actualPatchCrc !== expectedPatchCrc) {
    throw new PatchError(
      'BPS_CHECKSUM_MISMATCH',
      `BPS patch checksum mismatch (expected 0x${expectedPatchCrc.toString(16)}, got 0x${actualPatchCrc.toString(16)}).`,
    );
  }

  const reader = new BpsReader(patchBytes, footerOffset);
  reader.skip(4); // BPS1

  const sourceSize = reader.readVarInt();
  const targetSize = reader.readVarInt();
  const metadataSize = reader.readVarInt();
  reader.skip(metadataSize);

  if (sourceBytes.length !== sourceSize) {
    throw new PatchError(
      'BPS_SIZE_MISMATCH',
      `Source ROM size mismatch (expected ${sourceSize} bytes, got ${sourceBytes.length} bytes).`,
    );
  }

  const actualSourceCrc = crc32(sourceBytes);
  if (actualSourceCrc !== expectedSourceCrc) {
    throw new PatchError(
      'BPS_CHECKSUM_MISMATCH',
      `Source ROM CRC-32 mismatch (expected 0x${expectedSourceCrc.toString(16)}, got 0x${actualSourceCrc.toString(16)}).`,
    );
  }

  const target = new Uint8Array(targetSize);
  let outputOffset = 0;
  let sourceRelativeOffset = 0;
  let targetRelativeOffset = 0;

  while (reader.position < footerOffset) {
    const command = reader.readVarInt();
    const action = command & 3;
    const length = Math.floor(command / 4) + 1;

    if (outputOffset + length > targetSize) {
      throw new PatchError(
        'CORRUPT_BPS_PATCH',
        'BPS patch writes past declared target size.',
      );
    }

    if (action === 0) {
      // SourceRead
      for (let i = 0; i < length; i += 1) {
        target[outputOffset] = sourceBytes[outputOffset] ?? 0;
        outputOffset += 1;
      }
    } else if (action === 1) {
      // TargetRead
      for (let i = 0; i < length; i += 1) {
        target[outputOffset] = reader.readByte();
        outputOffset += 1;
      }
    } else if (action === 2) {
      // SourceCopy
      const delta = reader.readVarInt();
      const sign = (delta & 1) !== 0 ? -1 : 1;
      sourceRelativeOffset += sign * Math.floor(delta / 2);
      for (let i = 0; i < length; i += 1) {
        if (
          sourceRelativeOffset < 0 ||
          sourceRelativeOffset >= sourceBytes.length
        ) {
          throw new PatchError(
            'CORRUPT_BPS_PATCH',
            'BPS SourceCopy offset out of bounds.',
          );
        }
        target[outputOffset] = sourceBytes[sourceRelativeOffset] ?? 0;
        outputOffset += 1;
        sourceRelativeOffset += 1;
      }
    } else {
      // TargetCopy
      const delta = reader.readVarInt();
      const sign = (delta & 1) !== 0 ? -1 : 1;
      targetRelativeOffset += sign * Math.floor(delta / 2);
      for (let i = 0; i < length; i += 1) {
        if (targetRelativeOffset < 0 || targetRelativeOffset >= outputOffset) {
          throw new PatchError(
            'CORRUPT_BPS_PATCH',
            'BPS TargetCopy offset out of bounds.',
          );
        }
        target[outputOffset] = target[targetRelativeOffset] ?? 0;
        outputOffset += 1;
        targetRelativeOffset += 1;
      }
    }
  }

  if (outputOffset !== targetSize) {
    throw new PatchError(
      'BPS_SIZE_MISMATCH',
      `BPS patch output size mismatch (expected ${targetSize} bytes, produced ${outputOffset} bytes).`,
    );
  }

  const actualTargetCrc = crc32(target);
  if (actualTargetCrc !== expectedTargetCrc) {
    throw new PatchError(
      'BPS_CHECKSUM_MISMATCH',
      `Target ROM CRC-32 mismatch (expected 0x${expectedTargetCrc.toString(16)}, got 0x${actualTargetCrc.toString(16)}).`,
    );
  }

  return target;
}
