import { useState } from 'react';
import type { ExternalAppConfig } from '../../core/schemas';

interface ExternalAppsPanelProps {
  readonly projectDir: string;
  readonly apps: readonly ExternalAppConfig[];
  readonly onNotify: (kind: 'success' | 'error', message: string) => void;
  readonly onReloadProject: () => Promise<void>;
}

export function ExternalAppsPanel(props: ExternalAppsPanelProps) {
  const { projectDir, apps, onNotify, onReloadProject } = props;

  const [name, setName] = useState<string>('');
  const [executablePath, setExecutablePath] = useState<string>('');
  const [argsText, setArgsText] = useState<string>('{file}');
  const [busy, setBusy] = useState<boolean>(false);

  async function handlePickExecutable(): Promise<void> {
    if (!window.workbench) return;
    const picked = await window.workbench.pickFile({
      title: 'Select External Editor or Tool Executable',
    });
    if (!picked.ok) {
      onNotify('error', picked.error.message);
      return;
    }
    if (picked.data) {
      setExecutablePath(picked.data);
    }
  }

  async function handleAddApp(): Promise<void> {
    if (!window.workbench) return;
    const trimmedName = name.trim();
    const trimmedExe = executablePath.trim();
    if (!trimmedName || !trimmedExe) return;

    const id = trimmedName
      .toLowerCase()
      .replaceAll(/[^a-z0-9]+/g, '-')
      .replaceAll(/^-+|-+$/g, '');
    const argsTemplate = argsText
      .split(/\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    const nextApps: ExternalAppConfig[] = [
      ...apps.filter((a) => a.id !== id),
      {
        id: id || `app-${Date.now()}`,
        name: trimmedName,
        executablePath: trimmedExe,
        argsTemplate: argsTemplate.length > 0 ? argsTemplate : ['{file}'],
      },
    ];

    setBusy(true);
    try {
      const res = await window.workbench.updateProjectSettings({
        projectDir,
        patch: { externalApps: nextApps },
      });
      if (!res.ok) {
        onNotify('error', `${res.error.code}: ${res.error.message}`);
        return;
      }
      setName('');
      setExecutablePath('');
      setArgsText('{file}');
      onNotify('success', `Saved external app "${trimmedName}".`);
      await onReloadProject();
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveApp(appId: string): Promise<void> {
    if (!window.workbench) return;
    setBusy(true);
    try {
      const res = await window.workbench.updateProjectSettings({
        projectDir,
        patch: { externalApps: apps.filter((a) => a.id !== appId) },
      });
      if (!res.ok) {
        onNotify('error', `${res.error.code}: ${res.error.message}`);
        return;
      }
      onNotify('success', `Removed external app "${appId}".`);
      await onReloadProject();
    } finally {
      setBusy(false);
    }
  }

  async function handleOpenProjectInApp(appId?: string): Promise<void> {
    if (!window.workbench) return;
    const res = await window.workbench.openInExternalApp({
      projectDir,
      relativeTarget: '.',
      appId,
    });
    if (!res.ok) {
      onNotify('error', `${res.error.code}: ${res.error.message}`);
      return;
    }
    onNotify('success', `Opened project directory in ${res.data.launched}.`);
  }

  return (
    <section className="workbench-card" aria-label="External applications">
      <h2>External Applications (Editors, Spreadsheets, CAT Tools)</h2>
      <p className="muted">
        Configure local applications to open project files directly without
        shell interpolation. Supports <code>{'{file}'}</code> and{' '}
        <code>{'{dir}'}</code> argument placeholders.
      </p>

      {apps.length > 0 ? (
        <table className="data-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Executable</th>
              <th>Args</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {apps.map((app) => (
              <tr key={app.id}>
                <td>{app.name}</td>
                <td className="monospace">{app.executablePath}</td>
                <td className="monospace">{app.argsTemplate.join(' ')}</td>
                <td>
                  <div className="action-row">
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => void handleOpenProjectInApp(app.id)}
                    >
                      Open Project
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={busy}
                      onClick={() => void handleRemoveApp(app.id)}
                    >
                      Remove
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="muted">
          No external applications configured yet. You can still open any file
          or folder with your operating system default.
        </p>
      )}

      <div className="source-item">
        <h3>Add External Application</h3>
        <div className="filter-bar">
          <input
            type="text"
            aria-label="Application name"
            placeholder="Name (e.g. VS Code)"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <input
            type="text"
            aria-label="Executable path"
            placeholder="Absolute executable path"
            value={executablePath}
            onChange={(e) => setExecutablePath(e.target.value)}
          />
          <input
            type="text"
            aria-label="Arguments template"
            placeholder="Args (e.g. {file})"
            value={argsText}
            onChange={(e) => setArgsText(e.target.value)}
          />
          <button
            type="button"
            className="btn-secondary"
            onClick={() => void handlePickExecutable()}
          >
            Browse…
          </button>
        </div>
        <button
          type="button"
          className="btn-primary"
          disabled={
            busy ||
            name.trim().length === 0 ||
            executablePath.trim().length === 0
          }
          onClick={() => void handleAddApp()}
        >
          Save External App
        </button>
      </div>
    </section>
  );
}
