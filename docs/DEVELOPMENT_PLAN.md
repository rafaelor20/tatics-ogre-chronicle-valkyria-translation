# Development Plan

Implement the project in small, verifiable milestones. Do not attempt to implement everything in a single task.

The milestones provide sequencing, not a detailed implementation recipe. Investigate the project, ROM/mod technical details, and selected tools, and adapt the plan when justified.

## Milestone 0 — Discovery, Technical Research, and Setup

- Read `GEMINI.md` and all specification documents in `docs/`.
- Confirm the target desktop stack (recommended: Electron + TypeScript + React via official Electron Forge Vite + TypeScript CLI) and inspect installed local toolchains (`node`, `npm`, OS build dependencies for Linux and Windows).
- Conduct focused technical discovery on the local Tactics Ogre (J) v1.2 ROM and `TO_CV2_v166` package to document answers to the open research questions in `docs/TECHNICAL_REQUIREMENTS.md` Section 2.2:
  - Verify vanilla vs. CV2-extended text table locations, pointer formats, compression, character encoding, and control codes;
  - Document Latin/English font & space strategy (fixed-width vs. VWF / ROM space allocation);
  - Confirm distributable patch base target mode (against clean v1.2 ROM, against CV2-patched ROM, or both) and patch format(s) (BPS / IPS);
  - Record findings in a technical architecture/discovery note without guessing unverified binary details.
- Propose an idiomatic repository layout separating headless core domain logic, ROM/patch adapters, Electron main process, and React renderer.
- Scaffold the initial desktop application using official framework CLIs (`npm init electron-app@latest` or confirmed alternative).
- Configure linting, formatting, strict TypeScript checking, Vitest unit/integration test runner, and build/package scripts.
- Update `README.md` with setup, dev run, test, lint, type-check, and packaging commands.
- Verify the initial scaffold builds, launches, and passes baseline checks.

## Milestone 1 — Core Domain, Schemas, and Open-File Storage Foundation

- Define versioned core domain types and Zod schemas (`Project`, `SourceTextEntry`, `TranslationEntry`, `LocaleProfile`, `GlossaryTerm`, `ValidationIssue`, `BuildManifest`) and export documented JSON Schemas.
- Implement deterministic UTF-8 LF JSON serialization, atomic file writes (temp + rename), path-traversal guards, and local backup snapshots.
- Implement project lifecycle operations (`create`, `open`, `getSummary`, `updateSettings`) initializing the documented project directory structure with English (`en`) as default locale.
- Add unit and integration tests for schemas, deterministic serialization, atomic writes, backup creation, and path security before implementation.
- Verify all core foundation tests and static checks pass.

## Milestone 2 — Source Verification and SNES / IPS / BPS Patch Foundation

- Implement `RomInspector` adapter: SNES LoROM header parser (`0x7FC0`), SMC 512-byte header detector, SHA-256 verification against verified `Tactics Ogre (J) (V1.2)` fingerprint, and SNES LoROM checksum recalculation/verification.
- Implement `PatchAdapter`: IPS patch reader/validator/applier/creator (verifying `TO_CV2_v166.ips` SHA-256 and record bounds) and BPS patch creator/applier (CRC32 verified), testable against synthetic fixture ROMs.
- Wire `project.registerSourceRom`, `project.registerModFiles`, and `project.verifySources` through typed IPC and build the Project Setup & Source Verification desktop view.
- Add automated tests using synthetic LoROM fixture binaries (happy path, wrong revision, SMC header mismatch, pre-patched incompatible ROM, corrupted IPS, patch round-trip) plus an optional gitignored local verification test against real `source/` artifacts when present.
- Verify against Story 1 acceptance criteria.

## Milestone 3 — Extraction Adapter and Categorized Source Organization

- Define the `ExtractionAdapter` contract and implement extraction for Tactics Ogre (J) v1.2 + Chronicle Valkyria 1.66 text categories based on verified Milestone 0 findings (distinguishing `vanilla` and `mod_cv2` origin, deterministic stable IDs, offsets/pointers/constraints).
- Implement idempotent re-extraction reconciliation so existing translations matched by stable ID are preserved while added/changed/removed source entries are surfaced cleanly.
- Wire extraction execution, progress reporting, and structured logging into Electron IPC and build the Extraction view (trigger, progress, category summary, logs, error states).
- Add automated tests covering extraction output schema, deterministic IDs, re-extraction preservation, and adapter failure handling.
- Verify against Story 2 acceptance criteria.

## Milestone 4 — Multilingual Translation Editor, Glossary, and Locale Profiles

- Implement headless translation querying, filtering (locale, category, file, origin, status, validation state, text/ID search), manual editing, status transitions, adding new locales without duplicating `extracted/`, glossary CRUD (`metadata/glossary.json`), and `LocaleProfile` management (`locale.json`).
- Build the desktop Translation Workbench view (virtualized/fast list, side-by-side source vs. translation editor, constraint counters, inline glossary hints, status workflow controls) and Glossary / Locale Settings views.
- Add tests for multi-locale separation, status transitions, glossary matching, and UI interactions.
- Verify against Story 3 acceptance criteria.

## Milestone 5 — External File Watching, Sync, and Conflict Resolution

- Implement filesystem watcher (`chokidar`) tracking `lastKnownDiskHash` for open project JSON files, reloading clean external modifications into application state automatically.
- Implement conflict detection and safe error handling for concurrent unsaved UI edits vs. external disk edits, malformed JSON, schema violations, or duplicate/unknown IDs (never silently overwriting user files).
- Build the Sync Status indicator and Conflict Resolution review dialog (side-by-side comparison: reload from disk, keep local edits, or inspect raw file) plus configurable External App launcher (`shell.openPath` / validated `spawn` with `shell: false`).
- Add integration tests simulating external file writes, concurrent edit conflicts, malformed external JSON, and unsafe executable/path rejection.
- Verify against Story 4 and Story 5 (external app launch) acceptance criteria.

## Milestone 6 — Export Packages and Safe Import (JSON, CSV, XLIFF)

- Implement export package generator for a chosen locale and scope (full locale, category, file, filtered subset) producing:
  - Self-contained JSON packages with `README_INSTRUCTIONS.md`, relevant glossary subset, context notes, and schema reference;
  - RFC 4180 UTF-8 CSV exports;
  - XLIFF (1.2/2.0) exports preserving stable IDs, source/target, state, and notes.
- Implement safe import parser and pre-apply diff preview (`previewImport` -> user confirmation -> backup snapshot -> `applyImport`), rejecting code execution, flagging unknown/duplicate IDs, missing fields, and conflicts before mutating files.
- Build the Export & Import desktop workflow with clear diff preview and confirmation controls.
- Add round-trip and security tests for JSON, CSV, and XLIFF (including malformed inputs, unknown IDs, and conflict handling).
- Verify against Story 5 acceptance criteria.

## Milestone 7 — Content Validation Engine and Diagnostics UI

- Implement the extensible validation engine checking structural integrity (schema, unknown/duplicate/orphaned IDs), completeness (`untranslated`/`error`), control-code/placeholder parity, and known locale character-table/byte/character/line constraints.
- Enforce clear separation between **blocking errors** (block compilation) and **non-blocking warnings** (human review).
- Build the Validation report view with severity/code/category filters, summary badges, and click-to-navigate links directly to offending entries/files.
- Add comprehensive unit tests for every validation rule, edge case, and error vs. warning classification.
- Verify against Story 6 acceptance criteria.

## Milestone 8 — Compilation Pipeline, Patch Generation, and Build Verification

- Define and implement the `InsertionAdapter` for Tactics Ogre v1.2 + Chronicle Valkyria 1.66 translations (and locale character-table/font integration per Milestone 0 findings) operating strictly on a clean working copy of the verified ROM.
- Implement the full build orchestrator: prerequisite & hash check -> blocking-validation gate -> apply `TO_CV2_v166.ips` -> insert translations -> post-processing & SNES LoROM checksum recalculation -> write local test ROM (`builds/`) -> generate distributable patch (`patches/`, BPS and/or IPS with zero copyrighted ROM material) -> post-build verification -> write reproducible `BuildManifest` and `build.log`.
- Build the Build & Patch desktop view (readiness checklist, locale selector, live stage progress, log viewer, manifest history, patch verification status).
- Add automated integration tests verifying end-to-end build pipeline on synthetic fixture ROMs, patch-apply hash equivalence, blocking-error gating, and copyright-boundary enforcement (no ROM bytes leaked into `patches/`).
- Verify against Story 7 acceptance criteria.

## Milestone 9 — Final Validation, Polish, and Cross-Platform Packaging

- Run the full automated unit, integration, and UI test suites.
- Run strict TypeScript checks, linting, and formatting checks.
- Build and test desktop distribution artifacts for Linux (x64) and Windows (x64) using official Electron Forge packaging commands.
- Audit usability, keyboard navigation, accessibility (focus indicators, non-color status badges), offline behavior, path/process security hardening, and backup/recovery flows against Story 8.
- Review codebase for dead code, unnecessary dependencies, and scope discipline; verify clean-clone setup and run instructions in `README.md`.
- Complete `docs/AGENT_EVALUATION.md` audit and report any remaining technical limitations or known issues.

## Milestone execution rules

- Work on one milestone at a time.
- Within a milestone, implement one behavior at a time.
- Write or update tests before implementation whenever practical.
- Run relevant tests after each behavior.
- Do not proceed while relevant tests are failing without explicitly documenting the reason.
- Avoid unrelated changes.
