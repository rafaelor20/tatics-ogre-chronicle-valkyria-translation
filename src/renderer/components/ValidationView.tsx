import { useState } from 'react';
import type {
  LocaleProfile,
  TextCategory,
  ValidationSeverity,
} from '../../core/schemas';
import type { ValidationReport } from '../../core/validationService';

interface ValidationViewProps {
  readonly projectDir: string;
  readonly locales: readonly LocaleProfile[];
  readonly activeLocale: string;
  readonly categories: readonly TextCategory[];
  readonly onChangeLocale: (locale: string) => void;
  readonly onNavigateToEntry: (entryId: string) => void;
  readonly onNotify: (kind: 'success' | 'error', message: string) => void;
}

export function ValidationView(props: ValidationViewProps) {
  const {
    projectDir,
    locales,
    activeLocale,
    categories,
    onChangeLocale,
    onNavigateToEntry,
    onNotify,
  } = props;

  const [scopeCategory, setScopeCategory] = useState<TextCategory | ''>('');
  const [severityFilter, setSeverityFilter] = useState<ValidationSeverity | ''>(
    '',
  );
  const [report, setReport] = useState<ValidationReport | null>(null);
  const [busy, setBusy] = useState<boolean>(false);

  async function handleRunValidation(): Promise<void> {
    if (!window.workbench) return;
    setBusy(true);
    try {
      const res = await window.workbench.runValidation({
        projectDir,
        locale: activeLocale,
        category: scopeCategory || undefined,
      });
      if (!res.ok) {
        onNotify('error', `${res.error.code}: ${res.error.message}`);
        return;
      }
      setReport(res.data);
      onNotify(
        res.data.buildable ? 'success' : 'error',
        res.data.buildable
          ? `Validation passed for "${activeLocale}" (0 blocking errors, ${res.data.warningCount} warnings).`
          : `Validation found ${res.data.blockingErrorCount} blocking error(s) and ${res.data.warningCount} warning(s).`,
      );
    } finally {
      setBusy(false);
    }
  }

  const visibleIssues = (report?.issues ?? []).filter((issue) =>
    severityFilter ? issue.severity === severityFilter : true,
  );

  return (
    <section className="workbench-card" aria-label="Content validation">
      <div className="card-header-row">
        <div>
          <h2>Content Validation ({activeLocale})</h2>
          <p className="muted">
            Checks schema integrity, orphaned IDs, error statuses, control-code
            parity, character encoding, and byte limits before compilation.
          </p>
        </div>
        <button
          type="button"
          className="btn-primary"
          disabled={busy}
          onClick={() => void handleRunValidation()}
        >
          {busy ? 'Validating…' : 'Run Validation'}
        </button>
      </div>

      <div className="filter-bar">
        <select
          aria-label="Validation locale"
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
          aria-label="Validation category scope"
          value={scopeCategory}
          onChange={(e) =>
            setScopeCategory(e.target.value as TextCategory | '')
          }
        >
          <option value="">Full locale (all categories)</option>
          {categories.map((cat) => (
            <option key={cat} value={cat}>
              {cat}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by severity"
          value={severityFilter}
          onChange={(e) =>
            setSeverityFilter(e.target.value as ValidationSeverity | '')
          }
        >
          <option value="">All severities</option>
          <option value="error">Blocking errors only</option>
          <option value="warning">Warnings only</option>
        </select>
        <div className="filter-group">
          {report ? (
            <span
              className={`badge ${report.buildable ? 'badge-verified' : 'status-error'}`}
            >
              {report.buildable ? '✓ Buildable' : '✕ Blocked'}
            </span>
          ) : null}
        </div>
      </div>

      {report ? (
        <>
          <div className="status-strip monospace">
            Validated: {report.validatedAt} | Blocking Errors:{' '}
            {report.blockingErrorCount} | Warnings: {report.warningCount} |
            Showing: {Math.min(visibleIssues.length, 200)} of{' '}
            {visibleIssues.length}
          </div>

          {visibleIssues.length > 0 ? (
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Severity</th>
                    <th>Code</th>
                    <th>Entry / File</th>
                    <th>Message</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleIssues.slice(0, 200).map((issue) => (
                    <tr key={issue.id}>
                      <td>
                        <span
                          className={`badge ${
                            issue.severity === 'error'
                              ? 'status-error'
                              : 'badge-pending'
                          }`}
                        >
                          {issue.severity === 'error' ? '✕ Error' : '⚠ Warning'}
                        </span>
                      </td>
                      <td className="monospace">{issue.code}</td>
                      <td className="monospace">
                        <div>{issue.entryId ?? '—'}</div>
                        <div className="muted">{issue.filePath}</div>
                      </td>
                      <td>{issue.message}</td>
                      <td>
                        {issue.entryId ? (
                          <button
                            type="button"
                            className="btn-secondary"
                            onClick={() =>
                              onNavigateToEntry(issue.entryId ?? '')
                            }
                          >
                            Inspect
                          </button>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">No validation issues match this filter.</p>
          )}
        </>
      ) : (
        <p className="muted">
          Click <strong>Run Validation</strong> to inspect blocking errors and
          human-review warnings.
        </p>
      )}
    </section>
  );
}
