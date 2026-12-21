# Technical Requirements

## 1. Target Stack

`PROJECT_BRIEF.md` leaves the technology stack open to recommendations for a cross-platform Windows and Linux local desktop application. Based on project constraints (offline-first desktop UX, heavy local JSON/file synchronization, binary 3–4 MiB SNES ROM manipulation, external process orchestration, cross-platform packaging, and the verified local Node.js toolchain), the **recommended target stack** is:

- **Application type:** Cross-platform Desktop Application (Windows and Linux) with a decoupled headless Core Library
- **Primary language(s):** TypeScript (strict mode) across desktop shell, UI, and core domain/ROM pipeline; optional external adapter scripts/tools invoked through process boundaries when needed
- **Runtime / Platform:** Electron (Node.js main process + Chromium renderer) targeting Windows x64 and Linux x64
- **Framework(s) / Scaffolding:**
  - Desktop shell & packaging: **Electron Forge** (official CLI `npm init electron-app@latest -- --template=vite-typescript`)
  - UI framework: **React** + **Vite** (bundled via Electron Forge Vite plugin)
  - Schema validation: **Zod** (with JSON Schema generation for documenting project file schemas)
  - File watching: **chokidar** (cross-platform recursive watching with atomic-write tolerance)
- **Interface / Protocol:** Typed Electron IPC bridge (`contextBridge` + `preload`, `contextIsolation: true`, `nodeIntegration: false`) between React UI and Node.js domain services; documented local JSON/CSV/XLIFF file formats as the external interchange contract
- **Persistence / Storage:** Open UTF-8 JSON files in the user's project directory as the canonical source of truth; optional local SQLite (e.g., Node built-in `node:sqlite` or `better-sqlite3`) strictly as a disposable, rebuildable search/filter index if dataset size warrants it (never the primary store)
- **Package manager / Build tool:** `npm` + Electron Forge makers (Windows installer/ZIP and Linux AppImage/DEB/ZIP) + Vitest for unit/integration testing

> **Stack Confirmation Note:** Because `PROJECT_BRIEF.md` marks the stack as *Open to recommendations*, this Electron + TypeScript + React stack is the proposed baseline (leveraging the Node.js + npm runtime already present in the workspace environment without requiring a separate Rust/C++ desktop toolchain). Alternative options (e.g., Tauri v2 with Rust + React, or Python + PySide6) remain viable if preferred before Milestone 0 begins.

Choose compatible versions based on the current tooling and official documentation available in the environment during Milestone 0.

## 2. Verified Domain Facts vs. Open Technical Research

Per `PROJECT_BRIEF.md`, this specification strictly separates **verified facts** (confirmed directly from the local files in `source/`) from **open technical research questions** that must be resolved during Milestone 0 and the Extraction/Compilation discovery phases rather than invented.

### 2.1 Verified Facts (Inspected from Local Workspace Artifacts)

1. **Base Source ROM (`source/original-rom/Tactics Ogre - Let Us Cling Together (J) (V1.2).sfc`):**
   - File size: **3,145,728 bytes (3.00 MiB)** — **unheadered** (no 512-byte SMC copier header).
   - SNES mapping: **LoROM FastROM** (`mapMode = 0x30`), internal header at `0x7FC0`.
   - Internal header metadata: Title `'Tactics Ogre         '`, ROM type `0x02` (ROM + RAM + Battery), country `0x00` (Japan), version `0x02` (v1.2), checksum `0x4C4F` (complement `0xB3B0`, valid).
   - SHA-256: `e5f123142d3239da71be8cee1891f92b8074dea8324186562c5ff3144fa76cd3`.
2. **Non-Base Reference ROM Present Locally (`Tactics Ogre - Let Us Cling Together (Eng. Patched).sfc`):**
   - File size: **4,194,304 bytes (4.00 MiB)**, unheadered LoROM, checksum `0xCC7E`, SHA-256 `5088e25563c154f59a14ccb578e70dc79b02515945f45f6c1ee1f884ae06aac1`.
   - **Incompatible as a direct base for CV2 1.66** (CV2 readme explicitly warns against combining `TO_CV2_v166.ips` with other patches, and both expand the ROM to 4 MiB). May only serve as an optional human/research reference outside the build input.
3. **Chronicle Valkyria 1.66 Mod Package (`source/mod/TO_CV2_v166_repacked/`):**
   - Official mod title in `00_readme.txt`: **Tactics Ogre: Chronicle Valeria 2 (`TO_CV2`) v1.66** (referred to as *Chronicle Valkyria 1.66* in `PROJECT_BRIEF.md`).
   - Primary patch file: `TO_CV2_v166.ips` — 1,500,666 bytes, 13,747 IPS records, SHA-256 `8b44f3dc3597626074f389477721aa0fc6cab3103e48f4ac19c94b0c9c5c0c0d`.
   - **Verified IPS targeting:** Patches unheadered LoROM offsets (header edits fall within `0x7FC1–0x7FE0`, with zero hits in headered `0x81C0–0x81FF`), expanding the ROM from 3.00 MiB (`0x300000`) to **4.00 MiB (`0x400000`)** and expanding SRAM.
   - **Documented CV2-extended ROM regions (`02_ROM&RAMアドレス.txt`):** The `$300000–$400000` bank range is heavily occupied by CV2, including:
     - `$300C20–$300D0F`: Extended class help address list
     - `$306240–$30656F`: Extended class names (IDs `0xCF–0xFE`)
     - `$306590–$3067FF`: Extended item names (IDs `0xD9–0xFF`)
     - `$30A220–$30A918`: Extended magic/SP names (IDs `0x96–0xF8`)
     - `$31A0A3–$31A117`: Extended item help address list (IDs `0xD9–0xFF`)
     - `$320000–$347FFF` & `$3498C0–$367FFF`: TODC usage areas
     - `$348000–$3498BF`: Custom/external character compressed font data (up to 256 custom characters; `03_書き込み済みファイル/TODC_v161/追加文字CV.txt` lists 48 custom characters)
     - `$39E200–$39E4FF`: Extended CC help address list (IDs `0x1D–0xFF`; some IDs also host additional CV2 event dialogue)
     - `$39E500–$3A3FFF`: Extended help-related compressed data
     - `$3F0000–$3F7FFF`: Event writing header (`$3F0000–$3F0004`), event address list (`$3F0010–$3F0B6D`), and additional event data area (`$3F0B70–$3F7FFF`)
   - **Legacy Mod Tools & Constraints (`00_専用ツール_TOCV2_Tool/readme.txt`, `04_使用ツール&パッチ&グラフィック.txt`):**
     - `TOCV2_Tool.exe` (Ver 1.0.8.3) is a Windows-only VB.NET / .NET Framework 4.0 GUI utility whose readme explicitly states **redistribution is not permitted**.
     - `TODC` (v1.15) edits vanilla regions, while `TOCV2_Tool` edits CV2 extended regions. Saving with `TODC` overwrites `$E9F3` and `$EA09` and requires `TODC後処理.txt` post-processing (restoring CV2 jumps and copying Denim/Barbas graphic pointer tables into `$3A8xxx–$3A9xxx`) to prevent freezes.
     - Optional patches exist under `05_追加パッチ（任意）/` (e.g., 35-unit army, ZOC, Tactics Auto, Shelley event modification, skill rename).
     - Emulator caveat documented by CV2 author: Snes9x is the reference test emulator and requires `BlockInvalidVRAMAccess = FALSE` to avoid formation/opening graphical glitches.

### 2.2 Open Technical Research Questions & Pending Decisions

The following items are **not yet verified** and MUST be investigated and documented before implementing binary text extraction/insertion (do not invent ROM structures, opcodes, or pointer formats):

1. **Vanilla & CV2 Text Encoding / Compression / Pointers:** Exact binary layout of vanilla Tactics Ogre (J) v1.2 text tables (dialogue/events, menus, names, descriptions), pointer formats (16-bit/24-bit LoROM banked pointers), compression scheme (e.g., LZ/Huffman/dictionary/DTE if present), and control-code byte sequences.
2. **Latin / Variable-Width Font (VWF) & Multi-Language Rendering:** Tactics Ogre (J) uses Japanese fixed-width glyphs (plus CV2's 48 custom characters and Kanji Class Name Patch v1.03). Supporting readable English and future Latin/accented languages requires determining whether existing half-width/ASCII glyph tables suffice for fixed-width menus or whether a VWF/font-table expansion patch is required, and where free ROM space exists (e.g., unused `$31C100–$31FDFF` or ExHiROM/6 MiB–8 MiB ROM expansion compatibility with CV2).
3. **Extraction & Re-Insertion Tooling Strategy:** Evaluate whether any open-source cross-platform Tactics Ogre SNES extractors/inserters exist, or whether clean native TypeScript (or Python CLI) adapters implementing the verified binary formats should be authored specifically for Tactics Ogre v1.2 + CV2 1.66 (avoiding reliance on non-redistributable Windows-only GUI tools like `TOCV2_Tool.exe` and `TODC`).
4. **Distributable Patch Base & Format Decision:**
   - **Format recommendation:** Generate **BPS** patches (standardized checksum-verified delta format supporting relocation and ROMs > 4 MiB) as the primary distributable format, with optional **IPS** output where target size <= 16 MiB and legacy patcher compatibility is desired.
   - **Target base decision (pending user preference):** Whether distributable patches target (a) the clean Japanese `Tactics Ogre (J) (V1.2).sfc` ROM (producing a single combined CV2 1.66 + translation patch — note: confirm redistribution etiquette/terms for bundling CV2 delta vs. patching on top of CV2), or (b) the already-patched `TO_CV2_v166` ROM (producing a translation-only patch applied after `TO_CV2_v166.ips`), or optionally supporting both modes cleanly.
5. **Optional CV2 Add-on Patches:** Decide whether v1 targets base `TO_CV2_v166.ips` only, or allows optional registration of select text-affecting patches from `05_追加パッチ（任意）/` (such as `CV_Shelley_v101.ips` or skill-name patches).

## 3. Architecture and Project Structure

- Maintain strict separation of concerns across four layers:
  1. **Core Domain & Schemas (UI-independent TypeScript):** Project model, entry/translation/glossary/locale schemas, validation engine, diff/conflict resolver, JSON/CSV/XLIFF serializers, export package builder, build manifest generator.
  2. **ROM & Tooling Adapters (Isolated Infrastructure):** Pluggable adapter interfaces for:
     - `RomInspector` (SNES header parsing, SMC header detection, SHA-256 verification, LoROM checksum calculation/repair)
     - `PatchAdapter` (IPS apply/create, BPS create/apply — pure TypeScript implementation or validated external tool like `flips`)
     - `ExtractionAdapter` (reads verified ROM + CV2 state and emits canonical `SourceTextEntry[]` by category)
     - `InsertionAdapter` (writes validated locale translations + locale font/table assets into working ROM copy)
     - `ExternalToolRunner` (safe, sandboxed-argument process runner for optional local CLI tools and user-configured editors)
  3. **Desktop Host / Application Services (Electron Main Process):** Filesystem persistence (atomic writes + backup snapshots), `chokidar` external-change watcher, optional rebuildable SQLite search index, IPC handlers, native file/folder dialogs, structured logging.
  4. **Presentation Layer (React Renderer):** Stateless/view-model components consuming typed IPC APIs via `preload`, never touching Node `fs` or `child_process` directly.
- Keep the Core Domain and ROM/Patch Adapters runnable headlessly (for deterministic automated testing and optional CLI verification) without launching Electron.

The agent should inspect Electron Forge's current Vite + TypeScript scaffolding in Milestone 0 and propose an idiomatic repository layout (e.g., `src/core`, `src/adapters`, `src/main`, `src/preload`, `src/renderer`, or workspace packages) without hard-coding a rigid directory tree before inspecting generated output.

## 4. Interfaces and Contracts

The software must support all operations required by `docs/USER_STORIES.md` through two well-defined contracts:

### 4.1 Internal Desktop IPC Contract (Renderer <-> Main)

- `project.*`: `create`, `open`, `getSummary`, `updateSettings`, `registerSourceRom`, `registerModFiles`, `verifySources`
- `extract.*`: `runExtraction`, `getExtractionStatus`, `listCategories`
- `translations.*`: `listLocales`, `addLocale`, `getLocaleProfile`, `updateLocaleProfile`, `queryEntries`, `saveEntry`, `batchUpdateStatus`
- `glossary.*`: `listTerms`, `upsertTerm`, `deleteTerm`
- `sync.*`: `getSyncState`, `reloadFromDisk`, `resolveConflict`, `openInExternalApp`, `revealInFileManager`
- `interchange.*`: `generateExportPackage`, `previewImport`, `applyImport` (supports JSON, CSV, XLIFF)
- `validation.*`: `runValidation` (file, category, or full locale scope)
- `build.*`: `checkBuildReadiness`, `runBuild`, `listBuilds`, `getBuildLog`

Contract requirements:
- Validate every IPC payload at the main-process boundary with Zod schemas.
- Return structured, typed error objects (`code`, `message`, `details`, `recoverable`) rather than raw stack traces.
- Emit progress/log events over typed IPC channels for long-running operations.

### 4.2 Open Project File Format Contract (Source of Truth)

Files inside a user's localization project directory follow versioned, documented JSON Schemas (exported alongside the project, e.g., in `schemas/` or `docs/schemas/`):

- `project.json`: project metadata, source fingerprints, locales, adapter/tool settings, external app launchers.
- `extracted/<category>.json`: deterministic array/map of `SourceTextEntry` records sorted by stable ID.
- `translations/<locale>/locale.json`: `LocaleProfile` technical metadata.
- `translations/<locale>/<category>.json`: deterministic array/map of `TranslationEntry` records sorted by `entryId`.
- `metadata/glossary.json`: glossary terms and per-locale mappings.
- `builds/<buildId>/manifest.json` & `build.log`: reproducible build record and full logs (test ROM `.sfc` stored in `builds/`, gitignored).
- `patches/<name>.bps` (or `.ips`) + `<name>.manifest.json`: distributable patch + base-ROM verification metadata (never contains commercial ROMs).
- Interchange exports/imports:
  - **JSON package:** self-contained bundle with `README_INSTRUCTIONS.md`, `glossary.json`, and category entry files.
  - **CSV:** RFC 4180 UTF-8 CSV with stable header columns (`entryId`, `category`, `sourceText`, `translatedText`, `status`, `context`, `notes`, `maxBytes`).
  - **XLIFF:** XLIFF 1.2 or 2.0 (standard `<trans-unit id="...">` / `<unit id="...">` mapping `source`, `target`, state, and `<note>` context) for CAT tool interoperability.

All JSON files written by the workbench must use canonical key ordering, 2-space indentation, UTF-8 without BOM, and LF (`\n`) line endings so Git diffs remain minimal and readable.

## 5. Persistence and State

- **Canonical Storage:** Local UTF-8 JSON files inside the user's project directory. Every write uses atomic write semantics (write to temp file in same directory, flush, rename) so crashes cannot leave half-written JSON.
- **Schema Evolution:** Every JSON file carries a `schemaVersion` field; explicit, tested migration functions upgrade older project schemas with automatic pre-migration backups.
- **External Change Synchronization:** Watch project JSON files for out-of-band modifications. Track content hashes (`lastKnownDiskHash`) per file/entry so the app can distinguish clean external updates (reload safely) from true conflicts (unsaved UI edit + changed disk file -> prompt explicit resolution).
- **Auxiliary Index (Optional):** If search/filtering across all entries exceeds responsiveness targets, maintain a local SQLite cache in an ignored/cache subdirectory that is fully rebuildable on demand from the JSON files.
- **Backups:** Before bulk imports, re-extractions that alter entries, or schema migrations, write timestamped backups inside a local backup directory (e.g., `.workbench/backups/`).
- **Development Reset:** Provide a documented fixture/sample project generator or test workspace setup command in `README.md` for local development without requiring real copyrighted ROMs in Git.

## 6. Client / User Interface Behavior

- Keep React presentation components decoupled from Electron IPC calls via a thin client service/hook layer.
- Provide clear workflow stage navigation (Project Setup, Extraction, Translations, Glossary, Export/Import, Validation, Build & Patch) with live progress badges and compilation readiness indicator.
- Support virtualized table rendering (or paginated/windowed lists) so thousands of dialogue/item entries scroll smoothly without lag.
- Display explicit loading, empty, sync-conflict, validation-error, and success states.
- Provide non-color-only status indicators (icons + text badges) and keyboard navigation for editing, saving, filtering, and stepping through untranslated or invalid entries.
- Surface real-time streaming logs and collapsible technical details for extraction, validation, and build jobs.

## 7. Validation, Error Handling, and Security

- **Boundary Validation:** Validate all IPC payloads, project files, imported JSON/CSV/XLIFF files, ROM binaries, and patch files at system boundaries using shared schemas.
- **Domain Validation Rules:**
  - Reject blank or duplicate entry IDs; reject unknown IDs during import (flag clearly in preview instead of silently dropping or inventing entries).
  - Verify control-code / placeholder token parity between source and translation entries.
  - Enforce known locale character-set and byte/character/line constraints (blocking error vs. warning configurable by rule severity).
  - Verify exact base ROM size, headerless/headered state, LoROM internal header, and SHA-256 hash; verify `TO_CV2_v166.ips` SHA-256 hash and valid IPS record bounds before patching.
  - Refuse to execute compilation if any blocking validation error exists.
- **Security Rules:**
  - Zero credentials or external API keys stored or transmitted; core workflow runs 100% offline.
  - Strictly resolve and normalize all file paths and verify they remain inside the active project root (reject `..` path traversal or symlink escapes on import/extraction).
  - Treat imported translation packages strictly as inert data: never `eval`, never execute embedded scripts/macros, sanitize CSV formula-injection risks when exporting if relevant, and escape rendered text in React UI.
  - Launch external configured applications and CLI adapters using `child_process.spawn` with explicit executable validation and argument arrays (`shell: false`) to prevent command injection.
  - Electron security hardening: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` on renderer windows, strict Content-Security-Policy (no remote scripts/network calls).
  - Never copy or commit copyrighted ROM files (`source/`, `builds/`) into distributable patch artifacts or version control.

## 8. Testing

The project must include deterministic automated tests runnable locally without requiring copyrighted ROM files in the repository:

- **Unit tests (Core Domain & Validation):** Schema validation, stable ID rules, status transitions, glossary operations, control-code/placeholder parity checks, byte/character limit checks, conflict detection logic.
- **Unit & Integration tests (ROM & Patch Adapters):** Synthetic SNES LoROM fixture ROMs (generated programmatically in tests) verifying header parsing, SMC header detection, LoROM checksum recalculation, IPS apply/create, BPS create/apply, and extraction/insertion round-trips.
- **Integration tests (Filesystem Sync & Interchange):** Atomic writes, backup creation, external file edit detection, conflict resolution, JSON/CSV/XLIFF export and import round-trips, path-traversal rejection.
- **UI & End-to-End tests:** Key workbench workflows (project creation/validation, filtering/editing translations, conflict banner, import preview, validation navigation, build readiness gating) using component/integration tests (e.g., React Testing Library) and optional Electron smoke tests.
- **Optional Local Verification Suite (Git-ignored):** Documented local smoke test script that runs against user-supplied local ROM + CV2 1.66 files in `source/` when present, skipped cleanly in CI or clean clones.

## 9. Tooling and Project Commands

- Use official CLI commands (`npm init electron-app@latest`, Vite/TypeScript/Vitest/ESLint/Prettier tooling) to initialize and scaffold framework-managed artifacts.
- Inspect installed package versions and official Electron Forge / Vite documentation in Milestone 0 before locking configuration.
- Document install, dev run, unit/integration tests, lint, type-check, and Windows/Linux packaging commands in `README.md` as they are established in Milestone 0.

## 10. Quality Constraints

- Keep implementation simple, modular, and strictly scoped to Tactics Ogre (SNES v1.2) + Chronicle Valkyria 1.66.
- Isolate binary ROM/mod operations behind clean adapter interfaces so evolving ROM-hacking discoveries do not couple to UI components.
- Avoid unnecessary dependencies and premature generic multi-game abstractions.
- Ensure all configured static checks (`tsc`, linter, formatter), automated tests, and desktop packaging checks pass before completing milestones.
- Ensure the application builds and runs locally on Linux and Windows using documented commands.
