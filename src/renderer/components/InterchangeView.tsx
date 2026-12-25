import { useState } from 'react';
import type {
  ExportPackageFormat,
  GenerateExportPackageResult,
  ImportPreviewResult,
} from '../../core/interchangeService';
import type {
  LocaleProfile,
  TextCategory,
  TextOrigin,
  TranslationStatus,
} from '../../core/schemas';

interface InterchangeViewProps {
  readonly projectDir: string;
  readonly locales: readonly LocaleProfile[];
  readonly activeLocale: string;
  readonly categories: readonly TextCategory[];
  readonly onChangeLocale: (locale: string) => void;
  readonly onNotify: (kind: 'success' | 'error', message: string) => void;
  readonly onDataChanged: () => Promise<void>;
}

const STATUS_OPTIONS: readonly TranslationStatus[] = [
  'untranslated',
  'translated',
  'in_review',
  'approved',
  'error',
];

export function InterchangeView(props: InterchangeViewProps) {
  const {
    projectDir,
    locales,
    activeLocale,
    categories,
    onChangeLocale,
    onNotify,
    onDataChanged,
  } = props;

  const [exportFormat, setExportFormat] =
    useState<ExportPackageFormat>('json_package');
  const [exportCategory, setExportCategory] = useState<TextCategory | ''>('');
  const [exportOrigin, setExportOrigin] = useState<TextOrigin | ''>('');
  const [exportStatus, setExportStatus] = useState<TranslationStatus | ''>('');
  const [lastExport, setLastExport] =
    useState<GenerateExportPackageResult | null>(null);

  const [importPreview, setImportPreview] =
    useState<ImportPreviewResult | null>(null);
  const [overwriteConflicts, setOverwriteConflicts] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);

  async function handleExport(): Promise<void> {
    if (!window.workbench) return;
    setBusy(true);
    try {
      const picked = await window.workbench.pickDirectory(
        'Select Destination Folder for Export Package',
      );
      if (!picked.ok) {
        onNotify('error', picked.error.message);
        return;
      }
      if (!picked.data) return;

      const res = await window.workbench.generateExportPackage({
        projectDir,
        locale: activeLocale,
        format: exportFormat,
        outputDir: picked.data,
        category: exportCategory || undefined,
        origin: exportOrigin || undefined,
        status: exportStatus || undefined,
      });
      if (!res.ok) {
        onNotify('error', `${res.error.code}: ${res.error.message}`);
        return;
      }
      setLastExport(res.data);
      onNotify(
        'success',
        `Exported ${res.data.entryCount} entries and ${res.data.glossaryCount} glossary terms to ${res.data.outputDir}.`,
      );
    } finally {
      setBusy(false);
    }
  }

  async function handlePreviewImport(): Promise<void> {
    if (!window.workbench) return;
    setBusy(true);
    try {
      const picked = await window.workbench.pickFile({
        title: 'Select Translation File to Import (.json, .csv, .xlf)',
        extensions: ['json', 'csv', 'xlf', 'xliff'],
      });
      if (!picked.ok) {
        onNotify('error', picked.error.message);
        return;
      }
      if (!picked.data) return;

      const res = await window.workbench.previewTranslationImport({
        projectDir,
        locale: activeLocale,
        filePath: picked.data,
      });
      if (!res.ok) {
        onNotify('error', `${res.error.code}: ${res.error.message}`);
        return;
      }
      setImportPreview(res.data);
      setOverwriteConflicts(false);
      onNotify(
        'success',
        `Preview ready: ${res.data.updates.length} updates (${res.data.conflictCount} conflicts), ${res.data.unknownIds.length} unknown IDs.`,
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleApplyImport(): Promise<void> {
    if (!window.workbench || !importPreview) return;
    setBusy(true);
    try {
      const res = await window.workbench.applyTranslationImport({
        projectDir,
        locale: activeLocale,
        filePath: importPreview.filePath,
        format: importPreview.format,
        overwriteConflicts,
      });
      if (!res.ok) {
        onNotify('error', `${res.error.code}: ${res.error.message}`);
        return;
      }
      setImportPreview(null);
      await onDataChanged();
      onNotify(
        'success',
        `Applied ${res.data.appliedCount} imported updates (skipped ${res.data.skippedConflicts} conflicts). Backup saved to ${res.data.backupDir ?? 'N/A'}.`,
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="dashboard-grid">
      <section
        className="workbench-card"
        aria-label="Export translation package"
      >
        <div className="card-header-row">
          <div>
            <h2>Export Package for External Tools &amp; AI Workflows</h2>
            <p className="muted">
              Generates self-contained packages with stable IDs, glossary, and
              instructions for ChatGPT, Gemini, Claude, local LLMs, VS Code,
              spreadsheets, or CAT tools — 100% offline, no API keys required.
            </p>
          </div>
          <div className="filter-group">
            <label htmlFor="interchange-locale">Locale</label>
            <select
              id="interchange-locale"
              value={activeLocale}
              onChange={(e) => onChangeLocale(e.target.value)}
            >
              {locales.map((loc) => (
                <option key={loc.locale} value={loc.locale}>
                  {loc.displayName} ({loc.locale})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="filter-bar">
          <select
            aria-label="Export format"
            value={exportFormat}
            onChange={(e) =>
              setExportFormat(e.target.value as ExportPackageFormat)
            }
          >
            <option value="json_package">
              JSON Package (AI &amp; Scripts)
            </option>
            <option value="csv">CSV (Spreadsheets)</option>
            <option value="xliff">XLIFF 1.2 (CAT Tools)</option>
          </select>
          <select
            aria-label="Export category filter"
            value={exportCategory}
            onChange={(e) =>
              setExportCategory(e.target.value as TextCategory | '')
            }
          >
            <option value="">All categories</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
          <select
            aria-label="Export origin filter"
            value={exportOrigin}
            onChange={(e) => setExportOrigin(e.target.value as TextOrigin | '')}
          >
            <option value="">All origins</option>
            <option value="vanilla">Vanilla</option>
            <option value="mod_modified">CV2 Modified</option>
            <option value="mod_cv2">CV2 Extended</option>
          </select>
          <select
            aria-label="Export status filter"
            value={exportStatus}
            onChange={(e) =>
              setExportStatus(e.target.value as TranslationStatus | '')
            }
          >
            <option value="">All statuses</option>
            {STATUS_OPTIONS.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          className="btn-primary"
          disabled={busy}
          onClick={() => void handleExport()}
        >
          Generate Export Package…
        </button>

        {lastExport ? (
          <div className="extraction-details monospace">
            Exported {lastExport.entryCount} entries +{' '}
            {lastExport.glossaryCount} glossary terms to {lastExport.outputDir}{' '}
            ({lastExport.filesWritten.join(', ')})
          </div>
        ) : null}
      </section>

      <section className="workbench-card" aria-label="Safe translation import">
        <div className="card-header-row">
          <div>
            <h2>Import Reviewed Translations (Preview Before Apply)</h2>
            <p className="muted">
              Imports JSON, CSV, or XLIFF strictly as inert data. Conflicts,
              unknown IDs, and duplicates are flagged before any file is
              modified, and a backup snapshot is created automatically.
            </p>
          </div>
          <button
            type="button"
            className="btn-primary"
            disabled={busy}
            onClick={() => void handlePreviewImport()}
          >
            Select File &amp; Preview Import…
          </button>
        </div>

        {importPreview ? (
          <div className="extraction-details">
            <div className="status-strip monospace">
              File: {importPreview.filePath} ({importPreview.format}) | Updates:{' '}
              {importPreview.updates.length} | Conflicts:{' '}
              {importPreview.conflictCount} | Unchanged:{' '}
              {importPreview.unchangedCount} | Unknown IDs:{' '}
              {importPreview.unknownIds.length} | Duplicates:{' '}
              {importPreview.duplicateIds.length}
            </div>

            {importPreview.unknownIds.length > 0 ? (
              <div className="banner banner-warning">
                <strong>Blocked Unknown IDs:</strong>{' '}
                {importPreview.unknownIds.slice(0, 15).join(', ')}
                {importPreview.unknownIds.length > 15 ? '…' : ''}
              </div>
            ) : null}

            {importPreview.duplicateIds.length > 0 ? (
              <div className="banner banner-error">
                <strong>Blocked Duplicate IDs:</strong>{' '}
                {importPreview.duplicateIds.join(', ')}
              </div>
            ) : null}

            {importPreview.warnings.length > 0 ? (
              <ul className="issue-list">
                {importPreview.warnings.slice(0, 10).map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            ) : null}

            {importPreview.updates.length > 0 ? (
              <>
                <div className="table-scroll">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Entry ID</th>
                        <th>Current</th>
                        <th>Incoming</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {importPreview.updates.slice(0, 30).map((u) => (
                        <tr key={u.entryId}>
                          <td className="monospace">
                            {u.entryId}
                            {u.isConflict ? ' ⚠' : ''}
                          </td>
                          <td>{u.currentTranslatedText ?? '—'}</td>
                          <td>{u.incomingTranslatedText ?? '—'}</td>
                          <td>
                            {u.currentStatus} &rarr; {u.incomingStatus}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="source-item">
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={overwriteConflicts}
                      onChange={(e) => setOverwriteConflicts(e.target.checked)}
                    />
                    Overwrite {importPreview.conflictCount} conflicting existing
                    translation(s)
                  </label>
                  <div className="action-row">
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={busy}
                      onClick={() => void handleApplyImport()}
                    >
                      Confirm &amp; Apply Import (Creates Backup)
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={busy}
                      onClick={() => setImportPreview(null)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <p className="muted">
                No applicable translation changes found in this file.
              </p>
            )}
          </div>
        ) : null}
      </section>
    </div>
  );
}
