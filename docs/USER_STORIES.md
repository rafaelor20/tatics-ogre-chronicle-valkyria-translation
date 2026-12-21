# User Stories and Acceptance Criteria

## Story 1 — Project Initialization and Source File Verification

As a localization maintainer, I want to create or open a local workbench project and register my Tactics Ogre (SNES v1.2) base ROM and Chronicle Valkyria 1.66 files so that I can verify input compatibility before starting localization work.

### Acceptance criteria

- Given an empty target directory, when I create a new project, then the workbench creates `project.json`, the default English (`en`) locale profile, `metadata/glossary.json`, and the documented project directory structure (`extracted/`, `translations/en/`, `metadata/`, `builds/`, `patches/`), and opens the project dashboard.
- Given an existing valid project directory, when I open it, then the workbench loads project metadata, registered source verification status, configured locales, and localization progress counts without modifying existing files.
- Given a clean unheadered `Tactics Ogre - Let Us Cling Together (J) (V1.2).sfc` (3,145,728 bytes, valid LoROM header at `0x7FC0`, matching verified SHA-256) and `TO_CV2_v166.ips` (matching verified SHA-256), when I register and verify them, then both inputs show a verified status with recorded hashes, sizes, and version details.
- If I register an incompatible ROM (such as a wrong revision, corrupted checksum, unexpected 512-byte SMC header mismatch, or a pre-patched English vanilla 4 MiB ROM) or an unrecognized mod patch file, then the workbench rejects it as incompatible and displays a clear diagnostic comparing expected vs. detected properties.
- Source ROMs and mod binaries are referenced locally and are never copied into translation directories or distributable patch outputs.

## Story 2 — Text Extraction and Categorized Organization

As a localization maintainer, I want to extract textual elements from the verified Tactics Ogre v1.2 + Chronicle Valkyria 1.66 combination into organized, stable-ID source files so that I have a reliable baseline for translation and rebuilding.

### Acceptance criteria

- Given verified base ROM and Chronicle Valkyria 1.66 inputs, when I trigger extraction, then the workbench invokes the isolated extraction adapter, displays live progress, and writes extracted entries grouped by category (such as dialogue/events, characters, classes, items, skills/SP, help text, menus, and messages) into open JSON files under `extracted/`.
- Every extracted entry contains a deterministic stable `id`, original `sourceText`, `category`, `origin` (`vanilla` vs. `mod_cv2`), and technical `location`/rebuild metadata (offsets, pointers, indices, encoding/constraints where known).
- Given existing translations in `translations/<locale>/`, when I re-run extraction, then existing translation entries matched by stable `id` are preserved untouched, while any newly added, changed, or removed source entries are clearly reported in an extraction summary rather than silently deleted.
- If the extraction adapter encounters a missing prerequisite, unreadable region, or parse failure, then the workbench aborts cleanly without corrupting previously extracted files and shows actionable error details plus the full technical log.

## Story 3 — Multilingual Management, Manual Editing, and Glossary

As a localization maintainer, I want to manage English and future additional target languages separately from original source text, edit translations and statuses manually, and maintain a shared glossary and per-language technical rules so that localization stays consistent and scalable.

### Acceptance criteria

- Given an initialized project with extracted source text, English (`en`) is available immediately as the default target locale with its own `translations/en/` files while `extracted/` remains unmodified.
- When I add a new locale (e.g., `pt-BR` or `es`), then the workbench creates `translations/<locale>/locale.json` and translation files linked by stable `entryId` without duplicating `extracted/` source data.
- When browsing entries for a selected locale, I can search by text/ID and filter by category, file, origin (`vanilla` vs. `mod_cv2`), validation status, and translation status (`untranslated`, `translated`, `in_review`, `approved`, `error`).
- When I edit an entry's translated text, status, or contextual notes and save, then the corresponding open JSON file in `translations/<locale>/` is updated atomically with deterministic formatting and updated metadata (`updatedAt`, `updatedBy`).
- I can create, edit, search, and delete glossary terms in `metadata/glossary.json` (source term, category, per-locale translations, notes, `doNotTranslate` flag), and relevant glossary matches are surfaced alongside entries while editing.
- I can view and update each locale's technical profile (`locale.json`) to record language-specific character tables, font/glyph notes, and length/encoding constraints.

## Story 4 — Open File Source of Truth and External Change Synchronization

As a translator or developer working with external editors, scripts, or Git, I want project files to remain open, schema-documented JSON files that stay synchronized with the desktop workbench without silently overwriting my work.

### Acceptance criteria

- All extracted source files, translation files, glossary data, locale profiles, and `project.json` conform to documented JSON Schemas shipped with/referenced by the project and use deterministic UTF-8 (LF) formatting suitable for Git diffs.
- Given the workbench is open with no unsaved in-app edits for a file, when I edit and save that translation or glossary JSON file externally (e.g., in VS Code or via script), then the workbench detects the change and reloads the updated values into the UI while preserving stable IDs and metadata.
- Given I have unsaved in-app edits for an entry or file, when the same file changes on disk externally, then the workbench does NOT silently overwrite either copy; instead, it displays a conflict prompt allowing me to inspect differences and choose to reload from disk, keep in-app edits, or resolve manually.
- If an external edit introduces invalid JSON, violates the schema, or creates duplicate/unknown IDs, then the workbench flags the file with a clear diagnostic pointing to the error without crashing or overwriting the user's file on disk.

## Story 5 — External Tool Interoperability and Export/Import Packages

As a localization maintainer, I want to export self-contained translation packages for external tools (ChatGPT, Gemini, Claude, local LLMs, VS Code, spreadsheets, CAT tools), open files in configured local applications, and safely import reviewed translations back into the workbench.

### Acceptance criteria

- Given a selected locale and scope (entire locale, category, single file, or filtered subset such as `untranslated`), when I export a translation package, then I can choose **JSON package**, **CSV**, or **XLIFF** format, and the output includes stable IDs, source text, current translations, context notes, technical constraints, relevant glossary terms, and plain-text/Markdown formatting instructions for external tools or AI agents.
- The workbench requires no AI provider account, API key, or internet connection to generate or import translation packages.
- Given an edited external file (JSON, CSV, or XLIFF), when I initiate an import, then the workbench validates the file as inert data (never executing scripts or commands) and displays a pre-apply preview showing matched updates, unchanged entries, conflicts against current translations, unknown IDs, and schema/field warnings.
- Only after I explicitly confirm the import preview does the workbench create a backup snapshot and apply the approved updates to the open translation JSON files, preserving stable IDs and untouched fields.
- If an imported file contains unknown IDs, duplicate IDs, malformed syntax, or path-traversal references, then invalid records are blocked/highlighted in the preview and never silently corrupted or dropped.
- Given I configure a local external application (e.g., VS Code or a spreadsheet/CAT tool) with a validated executable path, when I click "Open in External App" on a translation file or project folder, then the workbench launches the configured tool safely (without shell interpolation) targeting that file or directory.

## Story 6 — Content Validation (Blocking Errors vs. Warnings)

As a localization maintainer, I want the workbench to validate translation integrity, control codes, encoding compatibility, and technical limits before compilation so that broken text cannot silently corrupt the ROM.

### Acceptance criteria

- When I run validation on a file, category, or full locale, the workbench checks for:
  - Schema errors, duplicate IDs, unknown/orphaned IDs, and missing required fields;
  - Missing (`untranslated`) or `error`-status translations;
  - Control-code, placeholder, and terminator parity against `sourceText`;
  - Known locale character-table/encoding compliance and byte/character/line-length limits.
- Validation results explicitly separate **blocking errors** (which prevent ROM compilation) from **non-blocking warnings** (which require human review).
- Each issue displays its severity, rule code, file path, entry ID, and actionable message, and selecting an issue navigates directly to the affected entry or file.
- Given zero blocking errors and one or more warnings, the validation summary shows the locale as buildable with warnings clearly listed for human review.

## Story 7 — Reproducible ROM Compilation and Distributable Patch Generation

As a localization maintainer, I want to compile a local playable ROM containing Chronicle Valkyria 1.66 plus my selected language translation, and generate a distributable patch containing no copyrighted ROM data, with full logs and post-build verification.

### Acceptance criteria

- Given verified source ROM and `TO_CV2_v166.ips`, a target locale with zero blocking validation errors, and available build adapters, when I run a build, then the workbench:
  1. Verifies prerequisites and input hashes before writing any output;
  2. Applies `TO_CV2_v166.ips` to a clean working copy of the base ROM without modifying the original file in `source/`;
  3. Inserts the selected locale's translations via the isolated insertion adapter;
  4. Performs required SNES LoROM checksum recalculation and post-processing;
  5. Writes the local playable test ROM under `builds/` and a distributable patch (BPS and/or IPS) under `patches/`.
- Every build produces a `BuildManifest` recording build ID, timestamp, locale, verified input hashes, adapter versions/parameters, validation summary, output hashes, and a link to the complete execution log.
- Post-build verification checks output ROM size, SNES internal LoROM header and checksum validity, and adapter-reported write boundaries, reporting pass/fail results in the UI.
- Applying the generated distributable patch to the documented target base ROM reproduces the exact SHA-256 hash of the compiled local test ROM, and the generated patch directory contains zero copies of the original or compiled commercial ROM.
- If prerequisites fail (e.g., blocking validation errors exist, base ROM is missing/modified, or an adapter fails), then compilation halts cleanly before overwriting previous valid builds and surfaces the exact failure reason and technical log.

## Story 8 — Desktop Experience, Diagnostics, Security, and Accessibility

As a localization maintainer on Windows or Linux, I want the desktop workbench to be responsive, transparent, keyboard-accessible, and safe against accidental data loss or unsafe external inputs so that I can rely on it throughout a long translation project.

### Acceptance criteria

- The desktop application starts and operates fully offline on both Windows (x64) and Linux (x64) with zero authentication or cloud prompts.
- The dashboard clearly displays workflow stages, per-locale translation progress (counts and percentages by status), sync state, validation readiness, and direct links to open the project directory and logs.
- Long-running operations (extraction, bulk import, validation, build/patch) display live progress, remain non-freezing in the UI, and record full structured logs (including any external adapter commands, exit codes, and stdout/stderr).
- Destructive actions (bulk import overwrite, re-extraction updates, conflict resolution) require explicit confirmation and create recoverable local backups before mutating files.
- Primary workflows support keyboard navigation, visible focus states, clear empty/loading/error states, and non-color-only status indicators (icons and labels alongside color cues).
- Any file path input escaping the project root (path traversal) or invalid external executable configuration is rejected cleanly with an understandable error message.
