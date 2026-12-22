# Translation Package Instructions

- **Project:** Tactics Ogre CV2 Localization
- **Target Game & Mod:** Tactics Ogre (SNES v1.2) + Chronicle Valkyria 1.66 (TO_CV2_v166)
- **Target Language:** English (`en`)
- **Primary File:** `translations-en.json`
- **Glossary Reference:** `glossary.json`

## Rules for Translators, Editors, CAT Tools, and AI Agents

1. **Preserve every `entryId` verbatim.** Never rename, renumber, merge, or delete `entryId` values.
2. **Preserve all control-code and placeholder tokens verbatim** (for example: `[VAR:PROTAGONIST]`, `[VAR:ORDER]`, `[ICON:SWEAT]`, `[ICON:HEART]`, `[ICON:FLAG]`, and any `[XX]` / `[PP:XX]` byte tokens).
3. **Respect `maxBytes` constraints** when specified (especially CV2 fixed-stride names where space is limited).
4. **Follow `glossary.json`** for consistent character, class, item, skill, and location terminology. Terms marked `doNotTranslate: true` must remain unchanged.
5. **Update `translatedText` and `status`** (`translated`, `in_review`, `approved`, or `untranslated`). Do not add executable scripts or alter file structure.
6. When finished, import `translations-en.json` back into the **Tactics Ogre – Chronicle Valkyria Translation Workbench** (Export & Import tab) to preview diffs and conflicts before applying changes.
