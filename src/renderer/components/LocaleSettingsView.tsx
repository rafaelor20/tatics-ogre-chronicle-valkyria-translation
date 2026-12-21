import { useEffect, useState } from 'react';
import type { LocaleProfile } from '../../core/schemas';

interface LocaleSettingsViewProps {
  readonly projectDir: string;
  readonly locales: readonly LocaleProfile[];
  readonly activeLocale: string;
  readonly onChangeLocale: (locale: string) => void;
  readonly onNotify: (kind: 'success' | 'error', message: string) => void;
  readonly onReloadLocales: () => Promise<void>;
}

export function LocaleSettingsView(props: LocaleSettingsViewProps) {
  const {
    projectDir,
    locales,
    activeLocale,
    onChangeLocale,
    onNotify,
    onReloadLocales,
  } = props;

  const currentProfile =
    locales.find((l) => l.locale === activeLocale) ?? locales[0] ?? null;

  const [newLocaleTag, setNewLocaleTag] = useState<string>('');
  const [newDisplayName, setNewDisplayName] = useState<string>('');

  const [displayName, setDisplayName] = useState<string>('');
  const [charProfileName, setCharProfileName] = useState<string>('');
  const [allowedCharacters, setAllowedCharacters] = useState<string>('');
  const [charNotes, setCharNotes] = useState<string>('');
  const [requiresCustomFont, setRequiresCustomFont] = useState<boolean>(true);
  const [fontNotes, setFontNotes] = useState<string>('');
  const [enforceControlCodeParity, setEnforceControlCodeParity] =
    useState<boolean>(true);
  const [enforceByteLimits, setEnforceByteLimits] = useState<boolean>(true);
  const [warnOnUntranslated, setWarnOnUntranslated] = useState<boolean>(true);
  const [busy, setBusy] = useState<boolean>(false);

  useEffect(() => {
    if (!currentProfile) return;
    setDisplayName(currentProfile.displayName);
    setCharProfileName(currentProfile.characterTable.profileName);
    setAllowedCharacters(currentProfile.characterTable.allowedCharacters ?? '');
    setCharNotes(currentProfile.characterTable.notes ?? '');
    setRequiresCustomFont(currentProfile.fontRequirements.requiresCustomFont);
    setFontNotes(currentProfile.fontRequirements.notes ?? '');
    setEnforceControlCodeParity(
      currentProfile.validationRules.enforceControlCodeParity,
    );
    setEnforceByteLimits(currentProfile.validationRules.enforceByteLimits);
    setWarnOnUntranslated(currentProfile.validationRules.warnOnUntranslated);
  }, [currentProfile]);

  async function handleAddLocale(): Promise<void> {
    if (!window.workbench) return;
    setBusy(true);
    try {
      const res = await window.workbench.addLocale({
        projectDir,
        locale: newLocaleTag.trim(),
        displayName: newDisplayName.trim(),
      });
      if (!res.ok) {
        onNotify('error', `${res.error.code}: ${res.error.message}`);
        return;
      }
      onNotify(
        'success',
        `Added locale "${res.data.locale}" (${res.data.displayName}) without duplicating extracted source data.`,
      );
      setNewLocaleTag('');
      setNewDisplayName('');
      await onReloadLocales();
      onChangeLocale(res.data.locale);
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveProfile(): Promise<void> {
    if (!window.workbench || !currentProfile) return;
    setBusy(true);
    try {
      const res = await window.workbench.updateLocaleProfile({
        projectDir,
        locale: currentProfile.locale,
        patch: {
          displayName: displayName.trim(),
          characterTable: {
            profileName: charProfileName.trim(),
            allowedCharacters: allowedCharacters.trim() || undefined,
            notes: charNotes.trim() || undefined,
          },
          fontRequirements: {
            requiresCustomFont,
            notes: fontNotes.trim() || undefined,
          },
          validationRules: {
            enforceControlCodeParity,
            enforceByteLimits,
            warnOnUntranslated,
          },
        },
      });
      if (!res.ok) {
        onNotify('error', `${res.error.code}: ${res.error.message}`);
        return;
      }
      onNotify(
        'success',
        `Saved technical profile for "${res.data.locale}" (translations/${res.data.locale}/locale.json).`,
      );
      await onReloadLocales();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="workbench-card" aria-label="Locale profiles">
      <h2>Target Locales &amp; Technical Profiles</h2>
      <p className="muted">
        Each language stores its own character-table, font, and validation rules
        in <code>translations/&lt;locale&gt;/locale.json</code>.
      </p>

      <div className="split-editor">
        <div className="entry-list-pane">
          <h3>Configured Locales</h3>
          <ul className="entry-list">
            {locales.map((loc) => (
              <li key={loc.locale}>
                <button
                  type="button"
                  className={`entry-row ${loc.locale === activeLocale ? 'entry-row-selected' : ''}`}
                  onClick={() => onChangeLocale(loc.locale)}
                >
                  <div className="entry-row-top">
                    <strong>{loc.displayName}</strong>
                    <span className="monospace">{loc.locale}</span>
                  </div>
                  <div className="muted monospace">
                    Table: {loc.characterTable.profileName}
                  </div>
                </button>
              </li>
            ))}
          </ul>

          <div className="source-item">
            <h3>Add New Target Locale</h3>
            <div className="form-row-full">
              <label htmlFor="new-locale-tag">BCP 47 Locale Tag</label>
              <input
                id="new-locale-tag"
                type="text"
                placeholder="e.g. pt-BR, es, fr"
                value={newLocaleTag}
                onChange={(e) => setNewLocaleTag(e.target.value)}
              />
            </div>
            <div className="form-row-full">
              <label htmlFor="new-locale-name">Display Name</label>
              <input
                id="new-locale-name"
                type="text"
                placeholder="e.g. Português (Brasil)"
                value={newDisplayName}
                onChange={(e) => setNewDisplayName(e.target.value)}
              />
            </div>
            <button
              type="button"
              className="btn-primary"
              disabled={
                busy ||
                newLocaleTag.trim().length === 0 ||
                newDisplayName.trim().length === 0
              }
              onClick={() => void handleAddLocale()}
            >
              Add Locale
            </button>
          </div>
        </div>

        <div className="entry-detail-pane">
          {currentProfile ? (
            <>
              <h3>
                Profile Settings — {currentProfile.displayName} (
                {currentProfile.locale})
              </h3>
              <div className="form-row-full">
                <label htmlFor="locale-display-name">Display Name</label>
                <input
                  id="locale-display-name"
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                />
              </div>
              <div className="form-row-full">
                <label htmlFor="locale-table-profile">
                  Character Table Profile
                </label>
                <input
                  id="locale-table-profile"
                  type="text"
                  value={charProfileName}
                  onChange={(e) => setCharProfileName(e.target.value)}
                />
              </div>
              <div className="form-row-full">
                <label htmlFor="locale-allowed-chars">
                  Allowed Characters (optional override)
                </label>
                <input
                  id="locale-allowed-chars"
                  type="text"
                  placeholder="Optional explicit character whitelist"
                  value={allowedCharacters}
                  onChange={(e) => setAllowedCharacters(e.target.value)}
                />
              </div>
              <div className="form-row-full">
                <label htmlFor="locale-char-notes">Character Table Notes</label>
                <textarea
                  id="locale-char-notes"
                  rows={2}
                  value={charNotes}
                  onChange={(e) => setCharNotes(e.target.value)}
                />
              </div>

              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={requiresCustomFont}
                  onChange={(e) => setRequiresCustomFont(e.target.checked)}
                />
                Requires custom font / VWF glyphs
              </label>

              <div className="form-row-full">
                <label htmlFor="locale-font-notes">
                  Font Requirements Notes
                </label>
                <textarea
                  id="locale-font-notes"
                  rows={2}
                  value={fontNotes}
                  onChange={(e) => setFontNotes(e.target.value)}
                />
              </div>

              <fieldset className="rules-fieldset">
                <legend>Validation Rules</legend>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={enforceControlCodeParity}
                    onChange={(e) =>
                      setEnforceControlCodeParity(e.target.checked)
                    }
                  />
                  Enforce control-code &amp; placeholder parity
                </label>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={enforceByteLimits}
                    onChange={(e) => setEnforceByteLimits(e.target.checked)}
                  />
                  Enforce known byte / length limits
                </label>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={warnOnUntranslated}
                    onChange={(e) => setWarnOnUntranslated(e.target.checked)}
                  />
                  Warn on untranslated entries
                </label>
              </fieldset>

              <button
                type="button"
                className="btn-primary"
                disabled={busy}
                onClick={() => void handleSaveProfile()}
              >
                Save Locale Profile
              </button>
            </>
          ) : (
            <p className="muted">No locale configured.</p>
          )}
        </div>
      </div>
    </section>
  );
}
