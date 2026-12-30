import { useCallback, useEffect, useRef, useState } from 'react';
import { getWorkbenchInfo, type WorkbenchInfo } from '../core/appInfo';
import type {
  ExtractionRunResult,
  ExtractionStatus,
} from '../core/extractionService';
import type { ProjectSummary } from '../core/projectService';
import type { GlossaryTerm, LocaleProfile } from '../core/schemas';
import type { ProjectSourcesVerificationResult } from '../core/sourceVerificationService';
import type { ExternalSyncDiff } from '../core/syncService';
import { BuildView } from './components/BuildView';
import { GlossaryView } from './components/GlossaryView';
import { InterchangeView } from './components/InterchangeView';
import { LocaleSettingsView } from './components/LocaleSettingsView';
import { TranslationsView } from './components/TranslationsView';
import { ValidationView } from './components/ValidationView';

type WorkbenchTab =
  | 'setup'
  | 'extraction'
  | 'translations'
  | 'glossary'
  | 'locales'
  | 'interchange'
  | 'validation'
  | 'build';

interface DiagnosticIssue {
  readonly code: string;
  readonly message: string;
  readonly expected: string;
  readonly detected: string;
}

type ThemeMode = 'light' | 'dark';

const THEME_STORAGE_KEY = 'workbench-theme';

function getInitialTheme(): ThemeMode {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === 'dark' || stored === 'light') {
      return stored;
    }
  } catch {
    // Ignore storage access failures
  }
  if (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  ) {
    return 'dark';
  }
  return 'light';
}

export function App() {
  const [theme, setTheme] = useState<ThemeMode>(() => getInitialTheme());
  const [info, setInfo] = useState<WorkbenchInfo>(() => getWorkbenchInfo());
  const [projectDir, setProjectDir] = useState<string>('');
  const [newProjectName, setNewProjectName] = useState<string>(
    'Tactics Ogre CV2 Localization',
  );
  const [summary, setSummary] = useState<ProjectSummary | null>(null);
  const [sourcesStatus, setSourcesStatus] =
    useState<ProjectSourcesVerificationResult | null>(null);
  const [extractionStatus, setExtractionStatus] =
    useState<ExtractionStatus | null>(null);
  const [lastExtractionRun, setLastExtractionRun] =
    useState<ExtractionRunResult | null>(null);
  const [locales, setLocales] = useState<LocaleProfile[]>([]);
  const [activeLocale, setActiveLocale] = useState<string>('en');
  const [glossaryTerms, setGlossaryTerms] = useState<GlossaryTerm[]>([]);
  const [dirtyFilePath, setDirtyFilePath] = useState<string | null>(null);
  const [syncDiff, setSyncDiff] = useState<ExternalSyncDiff | null>(null);
  const [reloadToken, setReloadToken] = useState<number>(0);
  const [focusEntryId, setFocusEntryId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<WorkbenchTab>('setup');
  const [romIssues, setRomIssues] = useState<DiagnosticIssue[]>([]);
  const [modIssues, setModIssues] = useState<DiagnosticIssue[]>([]);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState<boolean>(false);
  const busyRef = useRef<boolean>(false);
  busyRef.current = busy;
  const [restoringProject, setRestoringProject] = useState<boolean>(() =>
    Boolean(typeof window !== 'undefined' && window.workbench),
  );

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage access failures
    }
  }, [theme]);

  useEffect(() => {
    let active = true;
    if (window.workbench) {
      void window.workbench.getAppInfo().then((result) => {
        if (active) {
          setInfo(result);
        }
      });
    }
    return () => {
      active = false;
    };
  }, []);

  const handleNotify = useCallback(
    (kind: 'success' | 'error', message: string) => {
      if (kind === 'error') {
        setBannerError(message);
        setBannerSuccess(null);
      } else {
        setBannerSuccess(message);
        setBannerError(null);
      }
    },
    [],
  );

  const refreshProject = useCallback(async (dir: string): Promise<void> => {
    if (!window.workbench) return;
    const [sumRes, verifyRes, extractRes, localesRes, glossaryRes] =
      await Promise.all([
        window.workbench.getProjectSummary({ projectDir: dir }),
        window.workbench.verifyProjectSources({ projectDir: dir }),
        window.workbench.getExtractionStatus({ projectDir: dir }),
        window.workbench.listLocales({ projectDir: dir }),
        window.workbench.listGlossaryTerms({ projectDir: dir }),
      ]);

    if (!sumRes.ok) {
      setBannerError(`${sumRes.error.code}: ${sumRes.error.message}`);
      return;
    }
    setSummary(sumRes.data);
    setProjectDir(sumRes.data.projectDir);

    if (verifyRes.ok) {
      setSourcesStatus(verifyRes.data);
    }
    if (extractRes.ok) {
      setExtractionStatus(extractRes.data);
    }
    if (localesRes.ok) {
      setLocales(localesRes.data);
      setActiveLocale((prev) =>
        localesRes.data.some((l) => l.locale === prev)
          ? prev
          : sumRes.data.project.defaultLocale,
      );
    }
    if (glossaryRes.ok) {
      setGlossaryTerms(glossaryRes.data);
    }
  }, []);

  useEffect(() => {
    let active = true;
    if (!window.workbench) {
      setRestoringProject(false);
      return;
    }

    void window.workbench
      .reopenLastProject()
      .then(async (res) => {
        if (!active) return;
        if (res.ok && res.data) {
          await refreshProject(res.data.projectDir);
        }
      })
      .finally(() => {
        if (active) {
          setRestoringProject(false);
        }
      });

    return () => {
      active = false;
    };
  }, [refreshProject]);

  const runSyncCheck = useCallback(
    async (dir: string): Promise<void> => {
      if (!window.workbench) return;
      const dirtyPaths = dirtyFilePath ? [dirtyFilePath] : [];
      const res = await window.workbench.checkSyncNow({
        projectDir: dir,
        dirtyRelativePaths: dirtyPaths,
      });
      if (!res.ok) {
        setBannerError(`${res.error.code}: ${res.error.message}`);
        return;
      }
      setSyncDiff(res.data);
      if (res.data.reloadedFiles.length > 0) {
        await refreshProject(dir);
        setReloadToken((n) => n + 1);
        setBannerSuccess(
          `Synchronized external changes: ${res.data.reloadedFiles.join(', ')}`,
        );
      }
    },
    [dirtyFilePath, refreshProject],
  );

  useEffect(() => {
    if (!window.workbench || !summary) return;
    const dir = summary.projectDir;
    const unsubscribe = window.workbench.onExternalSyncChange((payload) => {
      if (payload.projectDir === dir) {
        void runSyncCheck(dir);
      }
    });
    return unsubscribe;
  }, [runSyncCheck, summary]);

  async function handleResolveConflictReload(relPath: string): Promise<void> {
    if (!window.workbench || !summary) return;
    const res = await window.workbench.resolveConflict({
      projectDir: summary.projectDir,
      relativePath: relPath,
      resolution: 'reload_disk',
    });
    if (!res.ok) {
      setBannerError(`${res.error.code}: ${res.error.message}`);
      return;
    }
    setDirtyFilePath(null);
    await refreshProject(summary.projectDir);
    setReloadToken((n) => n + 1);
    setSyncDiff((prev) =>
      prev
        ? {
            ...prev,
            conflicts: prev.conflicts.filter((p) => p !== relPath),
          }
        : null,
    );
    setBannerSuccess(`Reloaded "${relPath}" from disk.`);
  }

  async function handleRevealProjectDir(): Promise<void> {
    if (!window.workbench || !summary) return;
    const res = await window.workbench.revealInFileManager({
      projectDir: summary.projectDir,
      relativeTarget: '.',
    });
    if (!res.ok) {
      setBannerError(`${res.error.code}: ${res.error.message}`);
    }
  }

  const handleCreateProject = useCallback(async (): Promise<void> => {
    if (!window.workbench || busyRef.current) return;
    setBannerError(null);
    setBannerSuccess(null);
    setBusy(true);
    try {
      const picked = await window.workbench.pickDirectory(
        'Choose Folder for New Localization Project',
      );
      if (!picked.ok) {
        setBannerError(picked.error.message);
        return;
      }
      if (!picked.data) {
        return;
      }

      const projectName =
        newProjectName.trim() || 'Tactics Ogre CV2 Localization';
      const created = await window.workbench.createProject({
        projectDir: picked.data,
        name: projectName,
      });
      if (!created.ok) {
        setBannerError(`${created.error.code}: ${created.error.message}`);
        return;
      }

      setRomIssues([]);
      setModIssues([]);
      setDirtyFilePath(null);
      setSyncDiff(null);
      setLastExtractionRun(null);
      setFocusEntryId(null);
      setActiveTab('setup');
      await refreshProject(picked.data);
      setReloadToken((n) => n + 1);
      setBannerSuccess(`Created project "${created.data.name}".`);
    } finally {
      setBusy(false);
    }
  }, [newProjectName, refreshProject]);

  const handleOpenProject = useCallback(async (): Promise<void> => {
    if (!window.workbench || busyRef.current) return;
    setBannerError(null);
    setBannerSuccess(null);
    setBusy(true);
    try {
      const picked = await window.workbench.pickDirectory(
        'Open Existing Localization Project Folder',
      );
      if (!picked.ok) {
        setBannerError(picked.error.message);
        return;
      }
      if (!picked.data) {
        return;
      }

      const opened = await window.workbench.openProject({
        projectDir: picked.data,
      });
      if (!opened.ok) {
        setBannerError(`${opened.error.code}: ${opened.error.message}`);
        return;
      }

      setRomIssues([]);
      setModIssues([]);
      setDirtyFilePath(null);
      setSyncDiff(null);
      setLastExtractionRun(null);
      setFocusEntryId(null);
      await refreshProject(picked.data);
      setReloadToken((n) => n + 1);
      setBannerSuccess(`Opened project "${opened.data.name}".`);
    } finally {
      setBusy(false);
    }
  }, [refreshProject]);

  useEffect(() => {
    if (!window.workbench) return;
    const offCreate = window.workbench.onMenuCreateProject(() => {
      void handleCreateProject();
    });
    const offChange = window.workbench.onMenuChangeProject(() => {
      void handleOpenProject();
    });
    return () => {
      offCreate();
      offChange();
    };
  }, [handleCreateProject, handleOpenProject]);

  async function handleRegisterBaseRom(): Promise<void> {
    if (!window.workbench || !summary) return;
    setBannerError(null);
    setBannerSuccess(null);
    setRomIssues([]);
    setBusy(true);
    try {
      const picked = await window.workbench.pickFile({
        title: 'Select Tactics Ogre (J) (V1.2) Base ROM (.sfc / .smc)',
        extensions: ['sfc', 'smc'],
      });
      if (!picked.ok) {
        setBannerError(picked.error.message);
        return;
      }
      if (!picked.data) return;

      const res = await window.workbench.registerBaseRom({
        projectDir: summary.projectDir,
        romFilePath: picked.data,
      });
      if (!res.ok) {
        setBannerError(`${res.error.code}: ${res.error.message}`);
        return;
      }

      if (!res.data.verified) {
        setRomIssues(res.data.verification.issues);
        setBannerError(
          'Selected ROM is incompatible with Tactics Ogre (J) (V1.2) + Chronicle Valkyria 1.66.',
        );
        return;
      }

      await refreshProject(summary.projectDir);
      setBannerSuccess('Base ROM verified and registered.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRegisterModPatch(): Promise<void> {
    if (!window.workbench || !summary) return;
    setBannerError(null);
    setBannerSuccess(null);
    setModIssues([]);
    setBusy(true);
    try {
      const picked = await window.workbench.pickFile({
        title: 'Select Chronicle Valkyria 1.66 Patch (TO_CV2_v166.ips)',
        extensions: ['ips'],
      });
      if (!picked.ok) {
        setBannerError(picked.error.message);
        return;
      }
      if (!picked.data) return;

      const res = await window.workbench.registerModPatch({
        projectDir: summary.projectDir,
        patchFilePath: picked.data,
      });
      if (!res.ok) {
        setBannerError(`${res.error.code}: ${res.error.message}`);
        return;
      }

      if (!res.data.verified) {
        setModIssues(res.data.verification.issues);
        setBannerError(
          'Selected IPS file does not match verified Chronicle Valkyria 1.66 (TO_CV2_v166.ips).',
        );
        return;
      }

      await refreshProject(summary.projectDir);
      setBannerSuccess(
        'Chronicle Valkyria 1.66 patch verified and registered.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleReverify(): Promise<void> {
    if (!summary) return;
    setBannerError(null);
    setBannerSuccess(null);
    setBusy(true);
    try {
      await refreshProject(summary.projectDir);
      setBannerSuccess('Source files re-verified from disk.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRunExtraction(): Promise<void> {
    if (!window.workbench || !summary) return;
    setBannerError(null);
    setBannerSuccess(null);
    setBusy(true);
    try {
      const res = await window.workbench.runExtraction({
        projectDir: summary.projectDir,
      });
      if (!res.ok) {
        setBannerError(`${res.error.code}: ${res.error.message}`);
        return;
      }
      setLastExtractionRun(res.data);
      await refreshProject(summary.projectDir);
      setBannerSuccess(
        `Extracted ${res.data.totalEntries.toLocaleString()} entries across ${res.data.categories.length} categories.`,
      );
    } finally {
      setBusy(false);
    }
  }

  const baseRomRegistered = summary?.project.sourceFiles.baseRom;
  const modPatchRegistered = summary?.project.sourceFiles.modPatch;

  return (
    <main className="workbench-shell">
      <header className="workbench-header">
        <div className="workbench-header-row">
          <div>
            <h1>{info.name}</h1>
            <p className="workbench-subtitle">
              {info.targetGame} &middot; {info.targetMod}
            </p>
          </div>
          <label className="theme-switch" htmlFor="dark-mode-toggle">
            <span className="theme-switch-label">Dark Mode</span>
            <button
              id="dark-mode-toggle"
              type="button"
              role="switch"
              aria-checked={theme === 'dark'}
              aria-label="Toggle dark mode"
              className={`theme-switch-track ${theme === 'dark' ? 'theme-switch-track-on' : ''}`}
              onClick={() =>
                setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))
              }
            >
              <span className="theme-switch-thumb" aria-hidden="true" />
            </button>
          </label>
        </div>
      </header>

      {bannerError ? (
        <div className="banner banner-error" role="alert">
          <strong>Error:</strong> {bannerError}
        </div>
      ) : null}

      {bannerSuccess ? (
        <div className="banner banner-success" role="status">
          <strong>Status:</strong> {bannerSuccess}
        </div>
      ) : null}

      {restoringProject && !summary ? (
        <section className="workbench-card" aria-label="Restoring project">
          <h2>Loading Last Project…</h2>
          <p className="muted">
            Reopening your most recently used localization project.
          </p>
        </section>
      ) : !summary ? (
        <section className="workbench-card" aria-label="Project setup">
          <h2>Open or Create Localization Project</h2>
          <p className="muted">
            All project data is stored locally in open, Git-friendly JSON files.
            Source ROMs remain local and are never included in distributable
            patches.
          </p>

          <div className="form-row">
            <label htmlFor="project-name-input">New project name</label>
            <input
              id="project-name-input"
              type="text"
              value={newProjectName}
              onChange={(event) => setNewProjectName(event.target.value)}
              disabled={busy}
            />
          </div>

          <div className="action-row">
            <button
              type="button"
              className="btn-primary"
              onClick={() => void handleCreateProject()}
              disabled={busy || newProjectName.trim().length === 0}
            >
              Create New Project…
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => void handleOpenProject()}
              disabled={busy}
            >
              Open Existing Project…
            </button>
          </div>
        </section>
      ) : (
        <div className="dashboard-grid">
          <div className="sync-bar" aria-label="File synchronization status">
            <div className="sync-bar-left">
              <span
                className={`badge ${
                  syncDiff && syncDiff.invalidFiles.length > 0
                    ? 'status-error'
                    : syncDiff && syncDiff.conflicts.length > 0
                      ? 'badge-pending'
                      : 'badge-verified'
                }`}
              >
                {syncDiff && syncDiff.invalidFiles.length > 0
                  ? `✕ External File Errors (${syncDiff.invalidFiles.length})`
                  : syncDiff && syncDiff.conflicts.length > 0
                    ? `⚠ Sync Conflicts (${syncDiff.conflicts.length})`
                    : dirtyFilePath
                      ? '● Unsaved Local Edits'
                      : '✓ Open Files In Sync'}
              </span>
              {syncDiff?.scannedAt ? (
                <span className="muted monospace">
                  Last checked: {syncDiff.scannedAt}
                </span>
              ) : null}
            </div>
            <div className="action-row">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => void runSyncCheck(summary.projectDir)}
              >
                Refresh from Disk
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => void handleRevealProjectDir()}
              >
                Open Project Folder
              </button>
            </div>
          </div>

          {syncDiff && syncDiff.conflicts.length > 0 ? (
            <div className="banner banner-warning" role="alert">
              <strong>External Change Conflict Detected:</strong> The following
              file(s) changed on disk while you have unsaved edits in the
              workbench. Neither copy has been overwritten.
              <ul className="issue-list">
                {syncDiff.conflicts.map((relPath) => (
                  <li key={relPath}>
                    <span className="monospace">{relPath}</span>{' '}
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => void handleResolveConflictReload(relPath)}
                    >
                      Reload from Disk (Discard Unsaved Draft)
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {syncDiff && syncDiff.invalidFiles.length > 0 ? (
            <div className="banner banner-error" role="alert">
              <strong>External JSON / Schema Errors:</strong> Fix the following
              project file(s) externally; the workbench has not overwritten
              them.
              <ul className="issue-list">
                {syncDiff.invalidFiles.map((bad) => (
                  <li key={bad.relativePath}>
                    <strong className="monospace">{bad.relativePath}</strong> [
                    {bad.code}]: {bad.message}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <nav className="stage-nav" aria-label="Workbench stages">
            <button
              type="button"
              className={`stage-tab ${activeTab === 'setup' ? 'stage-tab-active' : ''}`}
              onClick={() => setActiveTab('setup')}
            >
              1. Project &amp; Sources
            </button>
            <button
              type="button"
              className={`stage-tab ${activeTab === 'extraction' ? 'stage-tab-active' : ''}`}
              onClick={() => setActiveTab('extraction')}
            >
              2. Text Extraction ({extractionStatus?.totalEntries ?? 0})
            </button>
            <button
              type="button"
              className={`stage-tab ${activeTab === 'translations' ? 'stage-tab-active' : ''}`}
              onClick={() => setActiveTab('translations')}
            >
              3. Translations ({activeLocale})
            </button>
            <button
              type="button"
              className={`stage-tab ${activeTab === 'glossary' ? 'stage-tab-active' : ''}`}
              onClick={() => setActiveTab('glossary')}
            >
              4. Glossary ({glossaryTerms.length})
            </button>
            <button
              type="button"
              className={`stage-tab ${activeTab === 'locales' ? 'stage-tab-active' : ''}`}
              onClick={() => setActiveTab('locales')}
            >
              5. Locales ({locales.length})
            </button>
            <button
              type="button"
              className={`stage-tab ${activeTab === 'interchange' ? 'stage-tab-active' : ''}`}
              onClick={() => setActiveTab('interchange')}
            >
              6. Export &amp; Import
            </button>
            <button
              type="button"
              className={`stage-tab ${activeTab === 'validation' ? 'stage-tab-active' : ''}`}
              onClick={() => setActiveTab('validation')}
            >
              7. Validation
            </button>
            <button
              type="button"
              className={`stage-tab ${activeTab === 'build' ? 'stage-tab-active' : ''}`}
              onClick={() => setActiveTab('build')}
            >
              8. Build &amp; Patch
            </button>
          </nav>

          {activeTab === 'setup' ? (
            <>
              <section className="workbench-card" aria-label="Project overview">
                <div className="card-header-row">
                  <div>
                    <h2>{summary.project.name}</h2>
                    <p className="muted monospace">{projectDir}</p>
                  </div>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => void handleOpenProject()}
                    disabled={busy}
                  >
                    Switch Project…
                  </button>
                </div>

                <dl className="metrics-grid">
                  <div>
                    <dt>Default Locale</dt>
                    <dd>{summary.project.defaultLocale}</dd>
                  </div>
                  <div>
                    <dt>Configured Locales</dt>
                    <dd>{summary.project.locales.join(', ')}</dd>
                  </div>
                  <div>
                    <dt>Extracted Entries</dt>
                    <dd>
                      {summary.extractedEntryCount} (
                      {summary.extractedCategoryCount} categories)
                    </dd>
                  </div>
                  <div>
                    <dt>Glossary Terms</dt>
                    <dd>{summary.glossaryTermCount}</dd>
                  </div>
                </dl>
              </section>

              <section
                className="workbench-card"
                aria-label="Source verification"
              >
                <div className="card-header-row">
                  <h2>Source Files &amp; Compatibility Verification</h2>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => void handleReverify()}
                    disabled={busy}
                  >
                    Re-verify Sources
                  </button>
                </div>

                <p className="muted">
                  Source files are verified by SNES LoROM header and SHA-256
                  hash. Copyrighted ROM binaries stay local and are never copied
                  into <code>translations/</code> or <code>patches/</code>.
                </p>

                <div className="source-item">
                  <div className="source-item-header">
                    <h3>1. Base ROM — Tactics Ogre (J) (V1.2)</h3>
                    <span
                      className={`badge ${
                        sourcesStatus?.baseRom.status === 'checked' &&
                        sourcesStatus.baseRom.verification.verified
                          ? 'badge-verified'
                          : 'badge-pending'
                      }`}
                    >
                      {sourcesStatus?.baseRom.status === 'checked' &&
                      sourcesStatus.baseRom.verification.verified
                        ? '✓ Verified'
                        : sourcesStatus?.baseRom.status === 'missing'
                          ? '✕ File Missing'
                          : '○ Not Verified'}
                    </span>
                  </div>

                  {baseRomRegistered ? (
                    <div className="source-details monospace">
                      <div>Path: {baseRomRegistered.path}</div>
                      <div>SHA-256: {baseRomRegistered.sha256}</div>
                      <div>
                        Size: {baseRomRegistered.sizeBytes.toLocaleString()}{' '}
                        bytes ({baseRomRegistered.romVersion})
                      </div>
                    </div>
                  ) : (
                    <p className="muted">
                      Expected: Unheadered 3,145,728-byte SNES LoROM (Japan
                      v1.2).
                    </p>
                  )}

                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => void handleRegisterBaseRom()}
                    disabled={busy}
                  >
                    {baseRomRegistered
                      ? 'Change Base ROM…'
                      : 'Select Base ROM…'}
                  </button>

                  {romIssues.length > 0 ? (
                    <ul className="issue-list" aria-label="Base ROM errors">
                      {romIssues.map((issue) => (
                        <li key={issue.code}>
                          <strong>[{issue.code}]</strong> {issue.message}
                          <div className="issue-diff monospace">
                            Expected: {issue.expected} | Detected:{' '}
                            {issue.detected}
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>

                <div className="source-item">
                  <div className="source-item-header">
                    <h3>
                      2. Mod Patch — Chronicle Valkyria 1.66 (TO_CV2_v166.ips)
                    </h3>
                    <span
                      className={`badge ${
                        sourcesStatus?.modPatch.status === 'checked' &&
                        sourcesStatus.modPatch.verification.verified
                          ? 'badge-verified'
                          : 'badge-pending'
                      }`}
                    >
                      {sourcesStatus?.modPatch.status === 'checked' &&
                      sourcesStatus.modPatch.verification.verified
                        ? '✓ Verified'
                        : sourcesStatus?.modPatch.status === 'missing'
                          ? '✕ File Missing'
                          : '○ Not Verified'}
                    </span>
                  </div>

                  {modPatchRegistered ? (
                    <div className="source-details monospace">
                      <div>Path: {modPatchRegistered.path}</div>
                      <div>SHA-256: {modPatchRegistered.sha256}</div>
                      <div>
                        Size: {modPatchRegistered.sizeBytes.toLocaleString()}{' '}
                        bytes ({modPatchRegistered.modVersion})
                      </div>
                    </div>
                  ) : (
                    <p className="muted">
                      Expected: Verified IPS patch for Chronicle Valkyria 1.66.
                    </p>
                  )}

                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => void handleRegisterModPatch()}
                    disabled={busy}
                  >
                    {modPatchRegistered
                      ? 'Change Mod Patch…'
                      : 'Select TO_CV2_v166.ips…'}
                  </button>

                  {modIssues.length > 0 ? (
                    <ul className="issue-list" aria-label="Mod patch errors">
                      {modIssues.map((issue) => (
                        <li key={issue.code}>
                          <strong>[{issue.code}]</strong> {issue.message}
                          <div className="issue-diff monospace">
                            Expected: {issue.expected} | Detected:{' '}
                            {issue.detected}
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              </section>
            </>
          ) : null}

          {activeTab === 'extraction' ? (
            <section className="workbench-card" aria-label="Text extraction">
              <div className="card-header-row">
                <div>
                  <h2>Text Element Extraction</h2>
                  <p className="muted">
                    Extracts vanilla, CV2-modified, and CV2-extended text into{' '}
                    <code>extracted/*.json</code> while preserving existing
                    translations by stable ID.
                  </p>
                </div>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => void handleRunExtraction()}
                  disabled={busy || !sourcesStatus?.allVerified}
                >
                  {busy
                    ? 'Extracting…'
                    : extractionStatus?.hasExtractedData
                      ? 'Re-run Extraction'
                      : 'Run Extraction'}
                </button>
              </div>

              {!sourcesStatus?.allVerified ? (
                <div className="banner banner-warning" role="status">
                  Verify both the Tactics Ogre (J) (V1.2) base ROM and
                  TO_CV2_v166.ips under <strong>Project &amp; Sources</strong>{' '}
                  before extracting text.
                </div>
              ) : null}

              {extractionStatus?.hasExtractedData ? (
                <>
                  <dl className="metrics-grid">
                    <div>
                      <dt>Total Extracted Entries</dt>
                      <dd>{extractionStatus.totalEntries.toLocaleString()}</dd>
                    </div>
                    <div>
                      <dt>Categories</dt>
                      <dd>{extractionStatus.categories.length}</dd>
                    </div>
                    <div>
                      <dt>Last Extracted</dt>
                      <dd className="monospace">
                        {extractionStatus.lastExtractedAt ?? '—'}
                      </dd>
                    </div>
                  </dl>

                  <div className="table-scroll">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Category</th>
                          <th>Total</th>
                          <th>Vanilla</th>
                          <th>CV2 Modified</th>
                          <th>CV2 Extended</th>
                        </tr>
                      </thead>
                      <tbody>
                        {extractionStatus.categories.map((cat) => (
                          <tr key={cat.category}>
                            <td className="monospace">{cat.category}</td>
                            <td>{cat.total}</td>
                            <td>{cat.vanilla}</td>
                            <td>{cat.modModified}</td>
                            <td>{cat.modCv2}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                <p className="muted">
                  No extracted source files yet. Click{' '}
                  <strong>Run Extraction</strong> once sources are verified.
                </p>
              )}

              {lastExtractionRun ? (
                <div className="extraction-details">
                  <h3>Last Extraction Diff &amp; Diagnostics</h3>
                  <p className="monospace">
                    Adapter: {lastExtractionRun.adapterName} v
                    {lastExtractionRun.adapterVersion} | Added:{' '}
                    {lastExtractionRun.diff.addedIds.length} | Changed:{' '}
                    {lastExtractionRun.diff.changedIds.length} | Removed:{' '}
                    {lastExtractionRun.diff.removedIds.length}
                  </p>
                  {lastExtractionRun.warnings.length > 0 ? (
                    <ul className="issue-list" aria-label="Extraction warnings">
                      {lastExtractionRun.warnings.map((warning) => (
                        <li key={warning}>{warning}</li>
                      ))}
                    </ul>
                  ) : null}
                  <details>
                    <summary>
                      Technical log ({lastExtractionRun.logPath})
                    </summary>
                    <pre className="log-box">
                      {lastExtractionRun.logs.join('\n')}
                    </pre>
                  </details>
                </div>
              ) : null}
            </section>
          ) : null}

          {activeTab === 'translations' ? (
            <TranslationsView
              projectDir={summary.projectDir}
              locales={locales}
              activeLocale={activeLocale}
              glossaryTerms={glossaryTerms}
              reloadToken={reloadToken}
              focusEntryId={focusEntryId}
              onChangeLocale={setActiveLocale}
              onDirtyFileChange={setDirtyFilePath}
              onNotify={handleNotify}
              onDataChanged={() => refreshProject(summary.projectDir)}
            />
          ) : null}

          {activeTab === 'glossary' ? (
            <GlossaryView
              projectDir={summary.projectDir}
              activeLocale={activeLocale}
              terms={glossaryTerms}
              onNotify={handleNotify}
              onReloadGlossary={() => refreshProject(summary.projectDir)}
            />
          ) : null}

          {activeTab === 'locales' ? (
            <LocaleSettingsView
              projectDir={summary.projectDir}
              locales={locales}
              activeLocale={activeLocale}
              onChangeLocale={setActiveLocale}
              onNotify={handleNotify}
              onReloadLocales={() => refreshProject(summary.projectDir)}
            />
          ) : null}

          {activeTab === 'interchange' ? (
            <InterchangeView
              projectDir={summary.projectDir}
              locales={locales}
              activeLocale={activeLocale}
              categories={
                extractionStatus?.categories.map((c) => c.category) ?? []
              }
              onChangeLocale={setActiveLocale}
              onNotify={handleNotify}
              onDataChanged={async () => {
                await refreshProject(summary.projectDir);
                setReloadToken((n) => n + 1);
              }}
            />
          ) : null}

          {activeTab === 'validation' ? (
            <ValidationView
              projectDir={summary.projectDir}
              locales={locales}
              activeLocale={activeLocale}
              categories={
                extractionStatus?.categories.map((c) => c.category) ?? []
              }
              onChangeLocale={setActiveLocale}
              onNavigateToEntry={(entryId) => {
                setFocusEntryId(entryId);
                setActiveTab('translations');
              }}
              onNotify={handleNotify}
            />
          ) : null}

          {activeTab === 'build' ? (
            <BuildView
              projectDir={summary.projectDir}
              locales={locales}
              activeLocale={activeLocale}
              onChangeLocale={setActiveLocale}
              onNotify={handleNotify}
            />
          ) : null}
        </div>
      )}
    </main>
  );
}
