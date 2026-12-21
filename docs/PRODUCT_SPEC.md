# Product Specification

## 1. Product

**Name:** `Tactics Ogre – Chronicle Valkyria Translation Workbench`
**Type:** Cross-platform local desktop application (Windows and Linux)
**Target Users / Consumers:**
- Primary user: The individual managing the localization project for **Tactics Ogre (SNES)** with the **Chronicle Valkyria 1.66** mod (`Tactics Ogre: Chronicle Valeria 2 v1.66`, `TO_CV2_v166`).
- Secondary consumers: Translators, reviewers, external editors/CAT tools, scripts, and AI agents interacting with the project's documented open translation files and export/import packages.

**Summary:**
`Tactics Ogre – Chronicle Valkyria Translation Workbench` is a single-user, offline-first desktop application that centralizes the localization workflow for Tactics Ogre (SNES v1.2) combined with the Chronicle Valkyria 1.66 mod. It manages project setup and source verification, coordinates text extraction and organization, maintains open file-based multilingual translations and glossaries, exchanges structured translation packages with external tools and AI workflows without coupling to any provider, validates linguistic and technical constraints, and compiles local test ROMs alongside distributable patches that never contain copyrighted ROM material. The product is purposefully specialized for Tactics Ogre (SNES) + Chronicle Valkyria 1.66 rather than acting as a generic ROM-hacking suite or a proprietary automatic translator.

## 2. Goals

- Centralize the end-to-end localization lifecycle (project setup, extraction, translation management, validation, ROM compilation, and patch generation) in a single transparent desktop workbench.
- Keep open, human-readable, Git-friendly files in the local project directory as the canonical source of truth so external editors, spreadsheets, CAT tools, scripts, and AI agents can work directly alongside the application without silent overwrites.
- Decouple original extracted game/mod text from language-specific translations and technical rules, launching with English (`en`) as the first target language while supporting additional locales cleanly.
- Catch structural, linguistic, control-code, encoding, and ROM-capacity defects before compilation through clear separation of blocking errors and non-blocking warnings.
- Produce reproducible local test ROMs and legally distributable patch files (excluding all copyrighted ROM assets) with complete build manifests and execution diagnostics.

## 3. Core Domain Concepts / Data Model

All canonical entities are persisted as documented open files (JSON by default) inside the project directory. Any local index or cache is derived and rebuildable from these files.

### `Project` (`project.json`)

- `schemaVersion`: required semantic/integer schema version for forward-compatible migrations.
- `id`: required unique project identifier (UUID or slug).
- `name`: required non-empty display name.
- `targetGame`: fixed metadata identifying `Tactics Ogre (SNES v1.2)` and mod `Chronicle Valkyria 1.66 (TO_CV2_v166)`.
- `sourceFiles`: references to registered local source artifacts (base ROM path, SHA-256 hash, header status, ROM revision verification state; mod package/IPS path, SHA-256 hash, optional patches selection if configured).
- `locales`: list of configured target locales (starting with `en`) and active default locale.
- `externalApps`: optional user-configured local application launchers (e.g., editor, spreadsheet, CAT tool) with validated executable paths and arguments.
- `toolConfig`: references, versions, and settings for extraction, insertion, patching, and verification adapters.

### `SourceTextEntry` (Extracted Original Content)

- `id`: required, deterministic, stable unique identifier (never reused or altered on re-extraction of the same logical element).
- `category`: enum/string identifying content group (e.g., `dialogue`, `events`, `characters`, `classes`, `items`, `skills_sp`, `help_text`, `menus`, `messages`, `uncategorized`).
- `origin`: enum distinguishing `vanilla` vs `mod_cv2` (or `mod_modified`) content to track mod interactions.
- `sourceText`: required original extracted text string (preserving line breaks and control-code tokens).
- `location`: technical source reference object (ROM region/bank, file/table identifier, hex offset, pointer table address, entry index, compression/encoding profile).
- `constraints`: optional technical constraints when known (`maxBytes`, `maxChars`, `maxLines`, `maxLineWidthPx`, `encodingProfile`, `controlCodes[]`).
- `context`: optional extracted or curated metadata (speaker, scene/event ID, screen context, developer notes).
- `sourceHash`: hash of `sourceText` + relevant technical metadata to detect upstream extraction changes.

### `TranslationEntry` (Per-Locale Translation Content)

- `entryId`: required foreign reference matching a `SourceTextEntry.id`.
- `locale`: required BCP 47 locale tag (e.g., `en`, `pt-BR`, `es`).
- `translatedText`: nullable/string containing the localized text.
- `status`: required enum — `untranslated`, `translated`, `in_review`, `approved`, `error`.
- `sourceHashAtTranslation`: optional hash recorded when translated to flag stale translations if source text changes.
- `notes`: optional translator/reviewer contextual notes.
- `updatedAt`: ISO-8601 timestamp of last update.
- `updatedBy`: optional free-text label (e.g., `manual`, `import:csv`, `import:xliff`, `external-edit`).

### `LocaleProfile` (Language-Specific Technical Configuration)

- `locale`: required BCP 47 locale tag.
- `displayName`: required human-readable language name.
- `characterTable`: reference or mapping for supported characters/codepoints and ROM byte encoding (when established).
- `fontRequirements`: documented font/VWF/custom-glyph requirements and limits for this language.
- `textLimits`: default line-length, line-count, or byte-expansion overrides for this language.
- `validationRules`: locale-specific validation toggles and rule parameters.

### `GlossaryTerm` (`metadata/glossary.json`)

- `id`: required unique term identifier.
- `sourceTerm`: required original Japanese term (or canonical key term).
- `category`: optional category (e.g., `character`, `class`, `location`, `item`, `skill`, `lore`, `ui`).
- `translations`: map of `<locale>` to preferred translated term(s).
- `notes`: optional usage guidance, tone, gender/casing rules, or forbidden variants.
- `doNotTranslate`: boolean flag for terms kept verbatim.

### `ValidationIssue`

- `id`: unique issue identifier for the validation run.
- `severity`: required enum — `error` (blocking compilation) or `warning` (requires human review, non-blocking).
- `code`: machine-readable rule code (e.g., `UNKNOWN_ID`, `DUPLICATE_ID`, `MISSING_TRANSLATION`, `BYTE_LIMIT_EXCEEDED`, `INVALID_CHARACTER`, `CONTROL_CODE_MISMATCH`, `SCHEMA_INVALID`).
- `entryId`: optional reference to the affected entry.
- `filePath`: project-relative path of the affected file.
- `message`: clear, actionable explanation for the user.

### `BuildManifest` (Compilation & Patch Record)

- `buildId`: unique build identifier and timestamp.
- `locale`: target locale compiled.
- `inputs`: verified SHA-256 hashes and versions of base ROM, CV2 1.66 patch, translation snapshot, and locale profile.
- `adapters`: names, versions, and parameters of extraction/insertion/patching tools invoked.
- `validationSummary`: counts of blocking errors (must be 0 to build) and warnings acknowledged.
- `outputs`: paths, formats, and SHA-256 hashes of the generated local test ROM (`builds/`) and distributable patch (`patches/`).
- `status`: `succeeded` or `failed`, plus reference to the full execution log.

Internal implementation fields or helper types may be added when justified, provided they do not expand product scope unnecessarily.

## 4. Functional Behavior

### 4.1 Project and Source File Management

- Users can create a new local translation project in a chosen empty or existing workspace directory, initializing `project.json`, default English (`en`) locale configuration, and documented directory structure.
- Users can open an existing project directory and inspect its configuration, registered source files, verification status, and overall localization progress.
- Users can register the base Tactics Ogre SNES ROM and Chronicle Valkyria 1.66 mod files (specifically `TO_CV2_v166.ips` and optional mod assets directory).
- The application verifies input identity, size, SMC header presence/absence, SNES LoROM internal header (title, revision v1.2, checksum), and SHA-256 hash against known verified fingerprints for Tactics Ogre (J) (V1.2) and `TO_CV2_v166.ips`.
- Incompatible inputs (such as wrong ROM revision, pre-patched English vanilla ROMs, corrupted files, or unsupported CV2 versions) are rejected with clear diagnostic messages explaining what was expected versus detected.
- Source ROMs and compiled test ROMs remain strictly local; patch export routines enforce exclusion of commercial ROMs and copyrighted mod/game binary assets that must not be redistributed.

### 4.2 Text Element Extraction and Organization

- Users can trigger text extraction from the verified base ROM + Chronicle Valkyria 1.66 combination through an isolated extraction adapter pipeline.
- Extracted elements are organized into logical categories (e.g., dialogue/events, characters, classes, items, skills/SP, help text, menus, system messages) and written to structured JSON files in `extracted/`.
- Every extracted entry receives a deterministic stable ID and retains its original text plus technical location metadata (ROM offsets, pointers, indices, region origin: vanilla vs CV2-extended) required for re-insertion.
- Re-running extraction preserves existing translation mappings by stable ID, highlights newly discovered, removed, or changed source entries, and never silently deletes user translations.
- Extraction progress, per-category counts, warnings, and adapter errors are displayed clearly in the UI and logged.

### 4.3 Multilingual Management

- Original extracted content (`extracted/`) is stored independently from translations (`translations/<locale>/`).
- Projects start with English (`en`) configured by default; users can add additional target locales without duplicating extracted source data.
- Users can browse, search, and filter entries by locale, category, file, origin (vanilla vs CV2), validation state, and translation status (`untranslated`, `translated`, `in_review`, `approved`, `error`).
- Users can manually edit translations, update entry statuses, add contextual notes, and manage glossary terms (`metadata/glossary.json`) directly in the workbench.
- Users can view and edit per-locale technical profiles (character tables, font/glyph notes, length/encoding rules) as structured configuration data.

### 4.4 Open Files as Source of Truth & External Synchronization

- All extracted text, translations, glossary entries, locale profiles, and project settings are stored as formatted, deterministic, Git-friendly JSON files following published JSON Schemas stored/documented with the project.
- Users (and external editors, scripts, or AI tools) can modify translation and metadata files directly in the project directory while the application is open or closed.
- The application monitors project files for external modifications and reloads clean changes into the UI automatically or via explicit refresh.
- If an external file change conflicts with unsaved in-app edits, or introduces malformed JSON / schema errors / unknown IDs, the application never silently overwrites either version; it surfaces a conflict/error review flow allowing the user to compare, reload from disk, keep local edits, or resolve manually.
- The application supports exporting and importing tabular and localization interchange formats (**CSV** and **XLIFF**) while preserving stable IDs, technical metadata, and references.

### 4.5 Interoperability with External Translation Tools

- The application does not integrate with or require any proprietary AI API, cloud service, or translation provider.
- Users can generate structured **Translation Export Packages** for a selected locale and scope (full locale, category, file, or filtered subset such as `untranslated` entries) containing:
  - Entries with stable IDs, source text, existing translations, context notes, technical constraints, and placeholder/control-code markers;
  - Relevant glossary terms;
  - Plain-text / Markdown instructions and schema documentation suitable for ChatGPT, Gemini, Claude, local LLMs, VS Code, spreadsheets, or CAT tools.
- Users can import completed or partial translation files (JSON, CSV, XLIFF, or export-package responses) and review a pre-apply diff preview showing matched IDs, changed entries, status updates, unknown IDs, missing required fields, and conflicts before committing changes.
- Before applying bulk imports or destructive file operations, the application creates a recoverable backup snapshot.
- Users can configure external local applications (e.g., VS Code, text editor, LibreOffice Calc, CAT tool) and launch relevant project files or directories directly from the workbench.

### 4.6 Content Validation

- Users can run validation on a single file, a category, or an entire locale (and validation automatically runs as a pre-flight gate before compilation).
- Validation checks include:
  - Structural integrity: valid JSON/schema, unknown entry IDs, duplicate IDs, orphaned translations, missing required fields;
  - Completeness: untranslated or `error`-status entries;
  - Preservation rules: control codes, placeholders, terminators, and special escape sequences present in source text;
  - Technical constraints (when known for the locale/category): character table/encoding validity, maximum byte length, character count, line count, or width constraints.
- Validation results clearly distinguish **blocking errors** (which block compilation) from **non-blocking warnings** (which require human review but may be explicitly acknowledged).
- Clicking any validation issue navigates directly to the corresponding entry or file for inspection and repair.

### 4.7 Compilation and Patch Generation

- Users can select a target locale and trigger a build that validates prerequisites (source ROM hash, CV2 1.66 patch hash, adapter availability, zero blocking validation errors).
- The build pipeline orchestrates isolated adapters to:
  1. Apply Chronicle Valkyria 1.66 (`TO_CV2_v166.ips`) to a clean working copy of the verified base ROM (never mutating the original source ROM file);
  2. Insert the selected locale's validated translations (and any required locale font/table modifications supported by the insertion adapter);
  3. Perform required post-processing (such as SNES LoROM checksum recalculation and CV2 integrity checks);
  4. Write the playable local test ROM into `builds/`;
  5. Generate a distributable patch file into `patches/` (targeting the documented base file without including commercial ROM bytes).
- Every build writes a reproducible `BuildManifest` recording input hashes, locale, tool/adapter versions, parameters, validation summary, output hashes, and execution logs.
- Post-build verification validates output ROM size, SNES internal LoROM header and checksum, and adapter-reported boundary checks, displaying pass/fail diagnostics and full logs.

### 4.8 Desktop Experience and Diagnostics

- The workbench provides a clear stage-oriented navigation overview (Dashboard / Project Setup -> Extraction -> Translation & Glossary -> External Packages & Sync -> Validation -> Build & Patch) showing progress percentages, entry status breakdowns, and compilation readiness.
- Long-running operations (extraction, bulk import, validation, ROM build, patch generation) display live progress indicators, stage status, warnings, errors, and expandable technical logs.
- Users can open the project directory, individual files, build outputs, and diagnostic logs directly from the UI; all external tool invocations (binary path, arguments, exit code, stdout/stderr) are transparently logged.

## 5. User / Developer Experience

- **Clarity & Feedback:** Every view provides explicit empty states (e.g., before ROM registration or before extraction), loading/progress states, success confirmations, and actionable error banners.
- **Efficiency for Large Datasets:** Translation tables support fast search, multi-criteria filtering (category, status, origin, validation issues), keyboard navigation, and side-by-side source vs. translation editing with visible constraint counters (bytes/chars/lines) and glossary term hints.
- **Accessibility:** Keyboard-navigable primary workflows, semantic controls, clear focus outlines, readable contrast, and non-color-only indicators (icons and text labels alongside color badges) for statuses, warnings, and errors.
- **Safety & Transparency:** Destructive actions or bulk overwrites require explicit confirmation with previews; validation and runtime errors are communicated clearly without leaking sensitive host details or crashing the workbench.
- **No Unnecessary Bloat:** Keep the UI focused on the localization workflow without decorative dashboards, cloud prompts, or unused generic plugin settings.

## 6. Non-Functional Requirements

- **Security & Auth:** Local single-user desktop application with **no authentication, accounts, or stored third-party API credentials** in v1. Strict input/path validation prevents directory traversal outside the project root; external tool launches use validated executables and argument arrays (never shell string interpolation); imported translation packages are treated strictly as untrusted data and never executed as code/scripts; backups are created before destructive writes.
- **Performance / Scale:** Responsive UI and sub-second search/filtering across thousands of extracted Tactics Ogre SNES text entries (script dialogues, events, items, classes, skills, menus). Local ROM patching and build verification should complete within seconds on standard desktop hardware.
- **Compatibility / Portability:** Native desktop builds and documented run/install workflows for **Windows (x64)** and **Linux (x64)**. All project files use UTF-8 encoding, normalized relative paths, and LF line endings for seamless cross-OS and Git interoperability.
- **Reliability / Observability:** Offline-first execution for all core workflows; atomic file writes (write-temp + rename) to prevent file corruption on crash; persistent structured operation logs and reproducible build manifests for debugging.

## 7. Out of Scope

Explicitly excluded from v1 to prevent scope creep:

- Support for games other than **Tactics Ogre (SNES)**.
- Support for Chronicle Valkyria versions other than **1.66** (`TO_CV2_v166`), except identifying and rejecting incompatible versions.
- Built-in proprietary AI automatic translation services or mandatory direct API integrations with ChatGPT, Gemini, Claude, or other hosted providers.
- A full-featured professional CAT suite (e.g., advanced fuzzy translation memory engines, statistical alignment, QA server workflows).
- Multi-user collaboration, simultaneous real-time editing, user accounts, authentication, or cloud synchronization.
- Hosting, bundling, or distributing commercial SNES ROMs, copyrighted game assets, or non-redistributable third-party binaries (such as `TOCV2_Tool.exe`).
- Automated publishing to community websites, patch portals, or social platforms.
- A generic multi-game plugin architecture (modularity in v1 isolates this project's pipeline stages without designing for arbitrary other games).
