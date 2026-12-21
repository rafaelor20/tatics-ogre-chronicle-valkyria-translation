import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  PatchError,
  applyBpsPatch,
  applyIpsPatch,
  crc32,
  createBpsPatch,
  createIpsPatch,
  inspectIpsPatch,
  verifyModPatchBuffer,
} from '../../src/adapters/patchAdapter';

describe('patchAdapter', () => {
  it('computes standard IEEE 802.3 CRC-32', () => {
    const bytes = new TextEncoder().encode('123456789');
    expect(crc32(bytes)).toBe(0xcbf43926);
  });

  it('creates, inspects, and applies IPS patches including ROM expansion and RLE records', () => {
    const source = new Uint8Array(64).fill(0x11);
    const target = new Uint8Array(96).fill(0x11);
    target.set([0xde, 0xad, 0xbe, 0xef], 10);
    target.fill(0x42, 64, 96);

    const ips = createIpsPatch(source, target);
    const info = inspectIpsPatch(ips);
    expect(info.recordCount).toBeGreaterThan(0);
    expect(info.maxEndOffset).toBe(96);

    const patched = applyIpsPatch(source, ips);
    expect(patched).toEqual(target);
    // Input buffer must never be mutated
    expect(source[10]).toBe(0x11);

    // Explicit RLE IPS patch verification
    const rleIps = new Uint8Array([
      0x50,
      0x41,
      0x54,
      0x43,
      0x48, // PATCH
      0x00,
      0x00,
      0x04, // offset 4
      0x00,
      0x00, // RLE marker
      0x00,
      0x08, // RLE length 8
      0x77, // value 0x77
      0x45,
      0x4f,
      0x46, // EOF
    ]);
    const rlePatched = applyIpsPatch(source, rleIps);
    expect(Array.from(rlePatched.subarray(4, 12))).toEqual(
      Array.from({ length: 8 }, () => 0x77),
    );
  });

  it('handles the IPS 0x454F46 ("EOF") offset edge case cleanly', () => {
    const size = 0x454f50;
    const source = new Uint8Array(size);
    const target = new Uint8Array(size);
    target[0x454f46] = 0xaa;

    const ips = createIpsPatch(source, target);
    const patched = applyIpsPatch(source, ips);
    expect(patched[0x454f46]).toBe(0xaa);
    expect(patched[0x454f45]).toBe(0x00);
  });

  it('rejects malformed IPS patches and mismatched mod patch SHA-256', () => {
    const invalidHeader = new TextEncoder().encode('NOPE');
    expect(() => inspectIpsPatch(invalidHeader)).toThrow(PatchError);

    const truncated = new Uint8Array([
      0x50, 0x41, 0x54, 0x43, 0x48, 0x00, 0x01,
    ]);
    expect(() => inspectIpsPatch(truncated)).toThrow(PatchError);

    const validIps = createIpsPatch(
      new Uint8Array([1, 2, 3]),
      new Uint8Array([1, 9, 3]),
    );
    const sha = crypto.createHash('sha256').update(validIps).digest('hex');

    const ok = verifyModPatchBuffer(validIps, { expectedSha256: sha });
    expect(ok.verified).toBe(true);
    expect(ok.issues).toEqual([]);

    const wrongSha = verifyModPatchBuffer(validIps);
    expect(wrongSha.verified).toBe(false);
    expect(wrongSha.issues.some((i) => i.code === 'SHA256_MISMATCH')).toBe(
      true,
    );
  });

  it('creates and applies BPS1 patches with metadata and CRC-32 integrity checks', () => {
    const source = new Uint8Array(4096);
    for (let i = 0; i < source.length; i += 1) {
      source[i] = i & 0xff;
    }

    const target = new Uint8Array(5120);
    target.set(source);
    target.set([0xaa, 0xbb, 0xcc, 0xdd], 100);
    target.set([0x10, 0x20, 0x30, 0x40], 2048);
    target.fill(0x55, 4096, 5120);

    const bps = createBpsPatch(
      source,
      target,
      JSON.stringify({ locale: 'en', mod: 'TO_CV2_v166' }),
    );
    const patched = applyBpsPatch(source, bps);
    expect(patched).toEqual(target);

    // Wrong source must fail CRC-32 check
    const wrongSource = new Uint8Array(source);
    wrongSource[0] = (wrongSource[0] ?? 0) ^ 0x01;
    expect(() => applyBpsPatch(wrongSource, bps)).toThrow(PatchError);

    // Tampered patch byte must fail patch CRC-32 check
    const tamperedBps = new Uint8Array(bps);
    const lastIdx = tamperedBps.length - 1;
    tamperedBps[lastIdx] = (tamperedBps[lastIdx] ?? 0) ^ 0xff;
    expect(() => applyBpsPatch(source, tamperedBps)).toThrow(PatchError);
  });
});
