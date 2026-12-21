import { useCallback, useEffect, useMemo, useState } from 'react';
import { findMatchingGlossaryTerms } from '../../core/glossaryService';
import type {
  ExternalAppConfig,
  GlossaryTerm,
  LocaleProfile,
  TextCategory,
  TextOrigin,
  TranslationStatus,
} from '../../core/schemas';
import type {
  JoinedTranslationItem,
  TranslationQueryResult,
} from '../../core/translationService';

interface TranslationsViewProps {
  readonly projectDir: string;
  readonly locales: readonly LocaleProfile[];
  readonly activeLocale: string;
  readonly glossaryTerms: readonly GlossaryTerm[];
  readonly externalApps: readonly ExternalAppConfig[];
  readonly reloadToken: number;
  readonly focusEntryId?: string | null;
  readonly onChangeLocale: (locale: string) => void;
  readonly onDirtyFileChange: (relativePath: string | null) => void;
  readonly onNotify: (kind: 'success' | 'error', message: string) => void;
  readonly onDataChanged: () => Promise<void>;
}

const PAGE_SIZE = 50;

const STATUS_OPTIONS: readonly TranslationStatus[] = [
  'untranslated',
  'translated',
  'in_review',
  'approved',
  'error',
];

export function TranslationsView(props: TranslationsViewProps) {
  const {
    projectDir,
    locales,
    activeLocale,
    glossaryTerms,
    externalApps,
    reloadToken,
    focusEntryId,
    onChangeLocale,
    onDirtyFileChange,
    onNotify,
    onDataChanged,
  } = props;

  const [category, setCategory] = useState<TextCategory | ''>('');
  const [origin, setOrigin] = useState<TextOrigin | ''>('');
  const [statusFilter, setStatusFilter] = useState<TranslationStatus | ''>('');
  const [search, setSearch] = useState<string>('');
  const [offset, setOffset] = useState<number>(0);

  useEffect(() => {
    if (focusEntryId) {
      setCategory('');
      setOrigin('');
      setStatusFilter('');
      setOffset(0);
      setSearch(focusEntryId);
    }
  }, [focusEntryId]);

  const [queryResult, setQueryResult] = useState<TranslationQueryResult | null>(
    null,
  );
  const [selected, setSelected] = useState<JoinedTranslationItem | null>(null);
  const [draftText, setDraftText] = useState<string>('');
  const [draftStatus, setDraftStatus] =
    useState<TranslationStatus>('untranslated');
  const [draftNotes, setDraftNotes] = useState<string>('');
  const [saving, setSaving] = useState<boolean>(false);

  const loadEntries = useCallback(async () => {
    if (!window.workbench) return;
    const res = await window.workbench.queryTranslationEntries({
      projectDir,
      locale: activeLocale,
      category: category || undefined,
      origin: origin || undefined,
      status: statusFilter || undefined,
      search: search || undefined,
      offset,
      limit: PAGE_SIZE,
    });
    if (!res.ok) {
      onNotify('error', `${res.error.code}: ${res.error.message}`);
      return;
    }
    setQueryResult(res.data);
    setSelected((prev) => {
      if (!prev) return res.data.items[0] ?? null;
      return (
        res.data.items.find((item) => item.entryId === prev.entryId) ??
        res.data.items[0] ??
        null
      );
    });
  }, [
    activeLocale,
    category,
    offset,
    onNotify,
    origin,
    projectDir,
    search,
    statusFilter,
  ]);

  useEffect(() => {
    void loadEntries();
  }, [loadEntries, reloadToken]);

  useEffect(() => {
    if (!selected) {
      setDraftText('');
      setDraftStatus('untranslated');
      setDraftNotes('');
      onDirtyFileChange(null);
      return;
    }
    setDraftText(selected.translation.translatedText ?? '');
    setDraftStatus(selected.translation.status);
    setDraftNotes(selected.translation.notes ?? '');
    onDirtyFileChange(null);
  }, [selected, onDirtyFileChange]);

  const isDirty = useMemo(() => {
    if (!selected) return false;
    return (
      draftText !== (selected.translation.translatedText ?? '') ||
      draftStatus !== selected.translation.status ||
      draftNotes !== (selected.translation.notes ?? '')
    );
  }, [draftNotes, draftStatus, draftText, selected]);

  useEffect(() => {
    if (isDirty && selected) {
      onDirtyFileChange(
        `translations/${activeLocale}/${selected.category}.json`,
      );
    } else {
      onDirtyFileChange(null);
    }
  }, [activeLocale, isDirty, onDirtyFileChange, selected]);

  async function handleOpenFileExternally(appId?: string): Promise<void> {
    if (!window.workbench || !selected) return;
    const rel = `translations/${activeLocale}/${selected.category}.json`;
    const res = await window.workbench.openInExternalApp({
      projectDir,
      relativeTarget: rel,
      appId,
    });
    if (!res.ok) {
      onNotify('error', `${res.error.code}: ${res.error.message}`);
      return;
    }
    onNotify('success', `Opened ${rel} in ${res.data.launched}.`);
  }

  const matchingGlossary = useMemo(() => {
    if (!selected?.source?.sourceText) return [];
    return findMatchingGlossaryTerms(selected.source.sourceText, glossaryTerms);
  }, [glossaryTerms, selected]);

  async function handleSave(): Promise<void> {
    if (!window.workbench || !selected) return;
    setSaving(true);
    try {
      const normalizedText = draftText.length > 0 ? draftText : null;
      const nextStatus: TranslationStatus =
        normalizedText && draftStatus === 'untranslated'
          ? 'translated'
          : draftStatus;

      const res = await window.workbench.saveTranslationEntry({
        projectDir,
        locale: activeLocale,
        category: selected.category,
        entryId: selected.entryId,
        translatedText: normalizedText,
        status: nextStatus,
        notes: draftNotes,
      });
      if (!res.ok) {
        onNotify('error', `${res.error.code}: ${res.error.message}`);
        return;
      }
      onNotify('success', `Saved ${selected.entryId} (${activeLocale}).`);
      await Promise.all([loadEntries(), onDataChanged()]);
    } finally {
      setSaving(false);
    }
  }

  const total = queryResult?.total ?? 0;
  const pageStart = total === 0 ? 0 : offset + 1;
  const pageEnd = Math.min(total, offset + PAGE_SIZE);
  const draftUtf8Bytes = new TextEncoder().encode(draftText).length;
  const maxBytes = selected?.source?.constraints?.maxBytes;

  return (
    <section className="workbench-card" aria-label="Translation editor">
      <div className="card-header-row">
        <div>
          <h2>Translations ({activeLocale})</h2>
          <p className="muted">
            Edits are saved atomically to{' '}
            <code>translations/{activeLocale}/*.json</code> without altering{' '}
            <code>extracted/</code>.
          </p>
        </div>
        <div className="filter-group">
          <label htmlFor="active-locale-select">Locale</label>
          <select
            id="active-locale-select"
            value={activeLocale}
            onChange={(e) => {
              setOffset(0);
              onChangeLocale(e.target.value);
            }}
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
        <input
          type="search"
          aria-label="Search entries"
          placeholder="Search ID, source, translation, or notes…"
          value={search}
          onChange={(e) => {
            setOffset(0);
            setSearch(e.target.value);
          }}
        />
        <select
          aria-label="Filter by category"
          value={category}
          onChange={(e) => {
            setOffset(0);
            setCategory(e.target.value as TextCategory | '');
          }}
        >
          <option value="">All categories</option>
          {(queryResult?.categories ?? []).map((cat) => (
            <option key={cat} value={cat}>
              {cat}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by origin"
          value={origin}
          onChange={(e) => {
            setOffset(0);
            setOrigin(e.target.value as TextOrigin | '');
          }}
        >
          <option value="">All origins</option>
          <option value="vanilla">Vanilla</option>
          <option value="mod_modified">CV2 Modified</option>
          <option value="mod_cv2">CV2 Extended</option>
        </select>
        <select
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(e) => {
            setOffset(0);
            setStatusFilter(e.target.value as TranslationStatus | '');
          }}
        >
          <option value="">All statuses</option>
          {STATUS_OPTIONS.map((st) => (
            <option key={st} value={st}>
              {st}
            </option>
          ))}
        </select>
      </div>

      {queryResult ? (
        <div className="status-strip monospace">
          Showing {pageStart}–{pageEnd} of {total} | Untranslated:{' '}
          {queryResult.statusCounts.untranslated} | Translated:{' '}
          {queryResult.statusCounts.translated} | In Review:{' '}
          {queryResult.statusCounts.in_review} | Approved:{' '}
          {queryResult.statusCounts.approved} | Error:{' '}
          {queryResult.statusCounts.error}
        </div>
      ) : null}

      <div className="split-editor">
        <div className="entry-list-pane">
          {queryResult && queryResult.items.length > 0 ? (
            <>
              <ul
                className="entry-list"
                role="listbox"
                aria-label="Text entries"
              >
                {queryResult.items.map((item) => {
                  const isSelected = selected?.entryId === item.entryId;
                  return (
                    <li key={item.entryId}>
                      <button
                        type="button"
                        className={`entry-row ${isSelected ? 'entry-row-selected' : ''}`}
                        onClick={() => setSelected(item)}
                      >
                        <div className="entry-row-top">
                          <span className="monospace">{item.entryId}</span>
                          <span
                            className={`badge status-${item.translation.status}`}
                          >
                            {item.translation.status}
                          </span>
                        </div>
                        <div className="entry-preview">
                          {item.source?.sourceText ?? '(orphaned entry)'}
                        </div>
                        {item.translation.translatedText ? (
                          <div className="entry-preview-trans">
                            {item.translation.translatedText}
                          </div>
                        ) : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
              <div className="pagination-row">
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={offset === 0}
                  onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
                >
                  Previous
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={offset + PAGE_SIZE >= total}
                  onClick={() => setOffset(offset + PAGE_SIZE)}
                >
                  Next
                </button>
              </div>
            </>
          ) : (
            <p className="muted">
              No entries match the current filters. Run Text Extraction first or
              adjust your filter criteria.
            </p>
          )}
        </div>

        <div className="entry-detail-pane">
          {selected ? (
            <>
              <div className="detail-meta monospace">
                <div>
                  <strong>ID:</strong> {selected.entryId} ({selected.category})
                </div>
                {selected.source ? (
                  <div>
                    <strong>Origin:</strong> {selected.source.origin} |{' '}
                    <strong>Offset:</strong>{' '}
                    {selected.source.location.offsetHex}
                    {maxBytes ? ` | Max bytes: ${maxBytes}` : ''}
                  </div>
                ) : (
                  <div>
                    <strong>Warning:</strong> Orphaned translation (not in
                    current extraction)
                  </div>
                )}
                {selected.isStale ? (
                  <div className="stale-tag">
                    ⚠ Source text changed since this translation was saved.
                  </div>
                ) : null}
              </div>

              <div className="form-row-full">
                <label htmlFor="source-text-box">Original Source Text</label>
                <textarea
                  id="source-text-box"
                  readOnly
                  rows={3}
                  value={selected.source?.sourceText ?? ''}
                />
              </div>

              <div className="form-row-full">
                <label htmlFor="translated-text-box">
                  Translation ({activeLocale}) — {draftText.length} chars /{' '}
                  {draftUtf8Bytes} UTF-8 bytes
                  {maxBytes ? ` (slot limit: ${maxBytes} bytes)` : ''}
                </label>
                <textarea
                  id="translated-text-box"
                  rows={4}
                  value={draftText}
                  onChange={(e) => setDraftText(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                      e.preventDefault();
                      void handleSave();
                    }
                  }}
                />
              </div>

              <div className="detail-controls-row">
                <div className="filter-group">
                  <label htmlFor="entry-status-select">Status</label>
                  <select
                    id="entry-status-select"
                    value={draftStatus}
                    onChange={(e) =>
                      setDraftStatus(e.target.value as TranslationStatus)
                    }
                  >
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
                  disabled={saving}
                  onClick={() => void handleSave()}
                >
                  {saving ? 'Saving…' : 'Save Entry (Ctrl+Enter)'}
                </button>
              </div>

              <div className="action-row" style={{ marginBottom: '0.75rem' }}>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => void handleOpenFileExternally()}
                >
                  Open JSON File Externally
                </button>
                {externalApps.map((app) => (
                  <button
                    key={app.id}
                    type="button"
                    className="btn-secondary"
                    onClick={() => void handleOpenFileExternally(app.id)}
                  >
                    Open in {app.name}
                  </button>
                ))}
              </div>

              <div className="form-row-full">
                <label htmlFor="entry-notes-box">Translator Notes</label>
                <textarea
                  id="entry-notes-box"
                  rows={2}
                  value={draftNotes}
                  onChange={(e) => setDraftNotes(e.target.value)}
                  placeholder="Optional context, tone, or review notes…"
                />
              </div>

              {matchingGlossary.length > 0 ? (
                <div className="glossary-hints">
                  <h3>Matching Glossary Hints</h3>
                  <ul>
                    {matchingGlossary.map((term) => (
                      <li key={term.id}>
                        <strong>{term.sourceTerm}</strong> &rarr;{' '}
                        {term.doNotTranslate
                          ? '(Do Not Translate)'
                          : (term.translations[activeLocale]?.join(' / ') ??
                            'No entry for locale')}
                        {term.notes ? ` — ${term.notes}` : ''}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </>
          ) : (
            <p className="muted">Select an entry on the left to edit.</p>
          )}
        </div>
      </div>
    </section>
  );
}
