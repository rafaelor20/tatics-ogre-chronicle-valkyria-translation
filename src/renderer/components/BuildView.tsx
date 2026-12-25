import { useCallback, useEffect, useState } from 'react';
import type {
  BuildReadinessResult,
  BuildRunResult,
} from '../../core/buildService';
import type {
  BuildManifest,
  LocaleProfile,
  PatchFormat,
  PatchTargetMode,
} from '../../core/schemas';

interface BuildViewProps {
  readonly projectDir: string;
  readonly locales: readonly LocaleProfile[];
  readonly activeLocale: string;
  readonly onChangeLocale: (locale: string) => void;
  readonly onNotify: (kind: 'success' | 'error', message: string) => void;
}

export function BuildView(props: BuildViewProps) {
  const { projectDir, locales, activeLocale, onChangeLocale, onNotify } = props;

  const [readiness, setReadiness] = useState<BuildReadinessResult | null>(null);
  const [builds, setBuilds] = useState<BuildManifest[]>([]);
  const [lastRun, setLastRun] = useState<BuildRunResult | null>(null);
  const [selectedLog, setSelectedLog] = useState<{
    buildId: string;
    text: string;
  } | null>(null);
  const [patchTargetMode, setPatchTargetMode] =
    useState<PatchTargetMode>('cv2_patched_rom');
  const [emitBps, setEmitBps] = useState<boolean>(true);
  const [emitIps, setEmitIps] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);

  const refreshState = useCallback(async () => {
    if (!window.workbench) return;
    const [readyRes, listRes] = await Promise.all([
      window.workbench.checkBuildReadiness({
        projectDir,
        locale: activeLocale,
      }),
      window.workbench.listBuilds({ projectDir }),
    ]);
    if (readyRes.ok) {
      setReadiness(readyRes.data);
    }
    if (listRes.ok) {
      setBuilds(listRes.data);
    }
  }, [activeLocale, projectDir]);

  useEffect(() => {
    void refreshState();
  }, [refreshState]);

  async function handleRunBuild(): Promise<void> {
    if (!window.workbench) return;
    const patchFormats: PatchFormat[] = [];
    if (emitBps) patchFormats.push('bps');
    if (emitIps) patchFormats.push('ips');
    if (patchFormats.length === 0) {
      onNotify('error', 'Select at least one distributable patch format.');
      return;
    }

    setBusy(true);
    try {
      const res = await window.workbench.runBuild({
        projectDir,
        locale: activeLocale,
        patchFormats,
        patchTargetMode,
      });
      if (!res.ok) {
        onNotify('error', `${res.error.code}: ${res.error.message}`);
        return;
      }
      setLastRun(res.data);
      setSelectedLog({
        buildId: res.data.manifest.buildId,
        text: res.data.logs.join('\n'),
      });
      await refreshState();
      onNotify(
        'success',
        `Build ${res.data.manifest.buildId} succeeded! Local ROM verified (${res.data.postBuildChecks.checksumHex}) and patches round-trip verified.`,
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleViewLog(buildId: string): Promise<void> {
    if (!window.workbench) return;
    const res = await window.workbench.readBuildLog({ projectDir, buildId });
    if (!res.ok) {
      onNotify('error', `${res.error.code}: ${res.error.message}`);
      return;
    }
    setSelectedLog({ buildId, text: res.data });
  }

  async function handleRevealFolder(rel: string): Promise<void> {
    if (!window.workbench) return;
    const res = await window.workbench.revealInFileManager({
      projectDir,
      relativeTarget: rel,
    });
    if (!res.ok) {
      onNotify('error', res.error.message);
    }
  }

  return (
    <div className="dashboard-grid">
      <section className="workbench-card" aria-label="Build and patch">
        <div className="card-header-row">
          <div>
            <h2>Compilation &amp; Distributable Patch Generation</h2>
            <p className="muted">
              Compiles a local playable ROM in <code>builds/</code> and
              generates verified distributable patches in <code>patches/</code>{' '}
              without including commercial ROM data. For testing in Snes9x,
              ensure <code>BlockInvalidVRAMAccess = FALSE</code>.
            </p>
          </div>
          <div className="action-row">
            <button
              type="button"
              className="btn-secondary"
              disabled={busy}
              onClick={() => void refreshState()}
            >
              Re-check Readiness
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={busy || !readiness?.ready}
              onClick={() => void handleRunBuild()}
            >
              {busy ? 'Building…' : 'Compile ROM & Generate Patches'}
            </button>
          </div>
        </div>

        <div className="filter-bar">
          <select
            aria-label="Build target locale"
            value={activeLocale}
            onChange={(e) => onChangeLocale(e.target.value)}
          >
            {locales.map((loc) => (
              <option key={loc.locale} value={loc.locale}>
                {loc.displayName} ({loc.locale})
              </option>
            ))}
          </select>
          <select
            aria-label="Patch target base"
            value={patchTargetMode}
            onChange={(e) =>
              setPatchTargetMode(e.target.value as PatchTargetMode)
            }
          >
            <option value="cv2_patched_rom">
              Translation-only patch (targets TO_CV2_v166 ROM)
            </option>
            <option value="clean_base_rom">
              Combined patch (targets clean Tactics Ogre J v1.2 ROM)
            </option>
          </select>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={emitBps}
              onChange={(e) => setEmitBps(e.target.checked)}
            />
            BPS (Recommended, CRC-32)
          </label>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={emitIps}
              onChange={(e) => setEmitIps(e.target.checked)}
            />
            IPS (Legacy)
          </label>
        </div>

        {readiness ? (
          <div className="source-item">
            <h3>Pre-Build Readiness Checklist</h3>
            <ul className="issue-list">
              <li>
                {readiness.baseRomVerified ? '✓' : '✕'} Verified Base ROM
                (Tactics Ogre J v1.2)
              </li>
              <li>
                {readiness.modPatchVerified ? '✓' : '✕'} Verified Chronicle
                Valkyria 1.66 (TO_CV2_v166.ips)
              </li>
              <li>
                {readiness.hasExtractedData ? '✓' : '✕'} Extracted text baseline
                present
              </li>
              <li>
                {readiness.validation.buildable ? '✓' : '✕'} Validation:{' '}
                {readiness.validation.blockingErrorCount} blocking errors,{' '}
                {readiness.validation.warningCount} warnings
              </li>
            </ul>
            {readiness.blockingReasons.length > 0 ? (
              <div className="banner banner-error">
                <strong>Build Blocked:</strong>{' '}
                {readiness.blockingReasons.join(' ')}
              </div>
            ) : null}
          </div>
        ) : null}

        {lastRun ? (
          <div className="extraction-details">
            <h3>Latest Build Verification</h3>
            <div className="status-strip monospace">
              Build {lastRun.manifest.buildId} | ROM:{' '}
              {lastRun.postBuildChecks.romSizeBytes.toLocaleString()} bytes |
              Checksum: {lastRun.postBuildChecks.checksumHex} (
              {lastRun.postBuildChecks.checksumValid ? 'Valid' : 'Invalid'}) |
              Patches Verified:{' '}
              {lastRun.postBuildChecks.patchesVerified ? 'Yes' : 'No'}
            </div>
            <div className="action-row">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => void handleRevealFolder('builds')}
              >
                Open builds/ Folder
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => void handleRevealFolder('patches')}
              >
                Open patches/ Folder
              </button>
            </div>
          </div>
        ) : null}
      </section>

      <section className="workbench-card" aria-label="Build history">
        <h2>Build History &amp; Reproducible Manifests</h2>
        {builds.length > 0 ? (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Build ID</th>
                  <th>Locale</th>
                  <th>Target Mode</th>
                  <th>Patches</th>
                  <th>Status</th>
                  <th>Logs</th>
                </tr>
              </thead>
              <tbody>
                {builds.map((b) => (
                  <tr key={b.buildId}>
                    <td className="monospace">{b.buildId}</td>
                    <td>{b.locale}</td>
                    <td className="monospace">{b.patchTargetMode}</td>
                    <td className="monospace">
                      {b.outputs.patches
                        .map((p) => p.format.toUpperCase())
                        .join(', ')}
                    </td>
                    <td>
                      <span
                        className={`badge ${b.status === 'succeeded' ? 'badge-verified' : 'status-error'}`}
                      >
                        {b.status === 'succeeded' ? '✓ Succeeded' : '✕ Failed'}
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => void handleViewLog(b.buildId)}
                      >
                        View Log
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">No builds recorded yet.</p>
        )}

        {selectedLog ? (
          <div className="extraction-details">
            <h3>Execution Log — {selectedLog.buildId}</h3>
            <pre className="log-box">{selectedLog.text}</pre>
          </div>
        ) : null}
      </section>
    </div>
  );
}
