import { useState } from 'react';
import type { GlossaryTerm } from '../../core/schemas';

interface GlossaryViewProps {
  readonly projectDir: string;
  readonly activeLocale: string;
  readonly terms: readonly GlossaryTerm[];
  readonly onNotify: (kind: 'success' | 'error', message: string) => void;
  readonly onReloadGlossary: () => Promise<void>;
}

export function GlossaryView(props: GlossaryViewProps) {
  const { projectDir, activeLocale, terms, onNotify, onReloadGlossary } = props;

  const [search, setSearch] = useState<string>('');
  const [termId, setTermId] = useState<string>('');
  const [sourceTerm, setSourceTerm] = useState<string>('');
  const [category, setCategory] = useState<string>('');
  const [localeValues, setLocaleValues] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [doNotTranslate, setDoNotTranslate] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);

  const visibleTerms = terms.filter((t) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return [
      t.id,
      t.sourceTerm,
      t.category ?? '',
      t.notes ?? '',
      ...Object.values(t.translations).flat(),
    ].some((field) => field.toLowerCase().includes(q));
  });

  function loadIntoForm(term: GlossaryTerm): void {
    setTermId(term.id);
    setSourceTerm(term.sourceTerm);
    setCategory(term.category ?? '');
    setLocaleValues((term.translations[activeLocale] ?? []).join(', '));
    setNotes(term.notes ?? '');
    setDoNotTranslate(term.doNotTranslate);
  }

  function resetForm(): void {
    setTermId('');
    setSourceTerm('');
    setCategory('');
    setLocaleValues('');
    setNotes('');
    setDoNotTranslate(false);
  }

  async function handleSave(): Promise<void> {
    if (!window.workbench) return;
    const normalizedId =
      termId.trim() ||
      `term.${sourceTerm.trim().toLowerCase().replaceAll(/\s+/g, '_')}`;
    const existing = terms.find((t) => t.id === normalizedId);
    const parsedValues = localeValues
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    const translations: Record<string, string[]> = {
      ...existing?.translations,
    };
    if (parsedValues.length > 0) {
      translations[activeLocale] = parsedValues;
    }

    setBusy(true);
    try {
      const res = await window.workbench.upsertGlossaryTerm({
        projectDir,
        term: {
          id: normalizedId,
          sourceTerm: sourceTerm.trim(),
          category: category.trim() || undefined,
          translations,
          notes: notes.trim() || undefined,
          doNotTranslate,
        },
      });
      if (!res.ok) {
        onNotify('error', `${res.error.code}: ${res.error.message}`);
        return;
      }
      onNotify('success', `Saved glossary term "${res.data.id}".`);
      resetForm();
      await onReloadGlossary();
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(id: string): Promise<void> {
    if (!window.workbench) return;
    setBusy(true);
    try {
      const res = await window.workbench.deleteGlossaryTerm({
        projectDir,
        termId: id,
      });
      if (!res.ok) {
        onNotify('error', `${res.error.code}: ${res.error.message}`);
        return;
      }
      onNotify('success', `Deleted glossary term "${id}".`);
      await onReloadGlossary();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="workbench-card" aria-label="Glossary manager">
      <h2>Glossary (metadata/glossary.json)</h2>
      <p className="muted">
        Shared terminology across languages. Matching terms appear automatically
        in the Translation Editor and external export packages.
      </p>

      <div className="split-editor">
        <div className="entry-list-pane">
          <div className="form-row-full">
            <input
              type="search"
              aria-label="Search glossary"
              placeholder="Filter glossary terms…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          {visibleTerms.length > 0 ? (
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Source</th>
                    <th>{activeLocale}</th>
                    <th>Category</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleTerms.map((term) => (
                    <tr key={term.id}>
                      <td>
                        <div>{term.sourceTerm}</div>
                        <div className="muted monospace">{term.id}</div>
                      </td>
                      <td>
                        {term.doNotTranslate
                          ? '(Do not translate)'
                          : (term.translations[activeLocale]?.join(', ') ??
                            '—')}
                      </td>
                      <td>{term.category ?? '—'}</td>
                      <td>
                        <div className="action-row">
                          <button
                            type="button"
                            className="btn-secondary"
                            onClick={() => loadIntoForm(term)}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="btn-secondary"
                            disabled={busy}
                            onClick={() => void handleDelete(term.id)}
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">No glossary terms yet.</p>
          )}
        </div>

        <div className="entry-detail-pane">
          <h3>{termId ? `Edit Term (${termId})` : 'Add Glossary Term'}</h3>
          <div className="form-row-full">
            <label htmlFor="glossary-id-input">Term ID (optional)</label>
            <input
              id="glossary-id-input"
              type="text"
              placeholder="e.g. term.denim"
              value={termId}
              onChange={(e) => setTermId(e.target.value)}
            />
          </div>
          <div className="form-row-full">
            <label htmlFor="glossary-source-input">Source Term</label>
            <input
              id="glossary-source-input"
              type="text"
              placeholder="e.g. デニム"
              value={sourceTerm}
              onChange={(e) => setSourceTerm(e.target.value)}
            />
          </div>
          <div className="form-row-full">
            <label htmlFor="glossary-category-input">Category</label>
            <input
              id="glossary-category-input"
              type="text"
              placeholder="character, class, item, skill, lore…"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            />
          </div>
          <div className="form-row-full">
            <label htmlFor="glossary-values-input">
              Preferred translations for {activeLocale} (comma-separated)
            </label>
            <input
              id="glossary-values-input"
              type="text"
              placeholder="e.g. Denam, Denim"
              value={localeValues}
              onChange={(e) => setLocaleValues(e.target.value)}
            />
          </div>
          <div className="form-row-full">
            <label htmlFor="glossary-notes-input">Notes</label>
            <textarea
              id="glossary-notes-input"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={doNotTranslate}
              onChange={(e) => setDoNotTranslate(e.target.checked)}
            />
            Do not translate (keep verbatim)
          </label>
          <div className="action-row">
            <button
              type="button"
              className="btn-primary"
              disabled={busy || sourceTerm.trim().length === 0}
              onClick={() => void handleSave()}
            >
              Save Term
            </button>
            <button type="button" className="btn-secondary" onClick={resetForm}>
              Clear
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
