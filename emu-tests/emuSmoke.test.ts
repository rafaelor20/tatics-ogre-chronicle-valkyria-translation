import { execFileSync } from 'node:child_process';
import fsSync from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

function resolveLibretroCore(): string {
  const filename =
    process.platform === 'win32'
      ? 'snes9x_libretro.dll'
      : process.platform === 'darwin'
        ? 'snes9x_libretro.dylib'
        : 'snes9x_libretro.so';
  return path.resolve('emu-tests/libretro', filename);
}

function resolvePythonCommand(): { cmd: string; prefixArgs: string[] } {
  const envPy = process.env.PYTHON?.trim();
  if (envPy) {
    return { cmd: envPy, prefixArgs: [] };
  }
  const candidates: Array<{ cmd: string; prefixArgs: string[] }> =
    process.platform === 'win32'
      ? [
          { cmd: 'py', prefixArgs: ['-3'] },
          { cmd: 'python', prefixArgs: [] },
          { cmd: 'python3', prefixArgs: [] },
        ]
      : [
          { cmd: 'python3', prefixArgs: [] },
          { cmd: 'python', prefixArgs: [] },
        ];
  for (const candidate of candidates) {
    try {
      execFileSync(candidate.cmd, [...candidate.prefixArgs, '--version'], {
        stdio: 'ignore',
        timeout: 5_000,
      });
      return candidate;
    } catch {
      // Try next candidate
    }
  }
  return {
    cmd: process.platform === 'win32' ? 'python' : 'python3',
    prefixArgs: [],
  };
}

const LIBRETRO_CORE = resolveLibretroCore();
const RUNNER_SCRIPT = path.resolve('emu-tests/emu_runner.py');

function findLatestCompiledRom(): string | null {
  const candidates = [
    path.resolve('translation-project/builds'),
    path.resolve('builds'),
  ];
  let latestPath: string | null = null;
  let latestMtime = -1;
  for (const buildsDir of candidates) {
    if (!fsSync.existsSync(buildsDir)) continue;
    for (const entry of fsSync.readdirSync(buildsDir, {
      withFileTypes: true,
    })) {
      if (!entry.isDirectory() || entry.name === 'compare-jp-vs-en') continue;
      const dirPath = path.join(buildsDir, entry.name);
      for (const file of fsSync.readdirSync(dirPath)) {
        if (file.startsWith('tactics-ogre-cv2-') && file.endsWith('.sfc')) {
          const full = path.join(dirPath, file);
          const mtime = fsSync.statSync(full).mtimeMs;
          if (mtime > latestMtime) {
            latestMtime = mtime;
            latestPath = full;
          }
        }
      }
    }
  }
  return latestPath;
}

const LATEST_ROM = findLatestCompiledRom();
const CAN_RUN_EMU =
  fsSync.existsSync(LIBRETRO_CORE) &&
  fsSync.existsSync(RUNNER_SCRIPT) &&
  LATEST_ROM !== null;

interface EmuCheckpoint {
  readonly name: string;
  readonly frame: number;
  readonly width: number;
  readonly height: number;
  readonly nonBlackRatio: number;
  readonly frameSha256: string;
  readonly wramSha256: string;
  readonly screenshotPath: string;
}

interface EmuReport {
  readonly passed: boolean;
  readonly totalFrames: number;
  readonly effectiveFps: number;
  readonly checkpoints: EmuCheckpoint[];
  readonly failures: string[];
}

describe.skipIf(!CAN_RUN_EMU)(
  'local headless Snes9x libretro runtime verification',
  () => {
    it('boots the compiled ROM and navigates Title -> 2nd Menu -> Name Entry -> Confirm -> Birthday without crashing', () => {
      const outDir = path.join(path.dirname(LATEST_ROM!), 'screenshots');
      const python = resolvePythonCommand();
      execFileSync(
        python.cmd,
        [
          ...python.prefixArgs,
          RUNNER_SCRIPT,
          '--core',
          LIBRETRO_CORE,
          '--rom',
          LATEST_ROM!,
          '--out-dir',
          outDir,
        ],
        { encoding: 'utf8', timeout: 30_000 },
      );

      const reportPath = path.join(outDir, 'report.json');
      expect(fsSync.existsSync(reportPath)).toBe(true);
      const report = JSON.parse(
        fsSync.readFileSync(reportPath, 'utf8'),
      ) as EmuReport;

      expect(report.failures).toEqual([]);
      expect(report.passed).toBe(true);
      expect(report.checkpoints.length).toBeGreaterThanOrEqual(8);
      expect(report.effectiveFps).toBeGreaterThan(100);

      for (const cp of report.checkpoints) {
        expect(cp.width).toBe(256);
        expect(cp.height).toBe(224);
        expect(cp.nonBlackRatio).toBeGreaterThan(0.1);
        expect(fsSync.existsSync(cp.screenshotPath)).toBe(true);
      }
    }, 30_000);
  },
);
