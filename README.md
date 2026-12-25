# Tactics Ogre – Chronicle Valkyria Translation Workbench

A local, offline-first desktop application (Windows and Linux) specialized for managing the localization workflow of **Tactics Ogre (SNES v1.2)** with the **Chronicle Valkyria 1.66** mod (`Tactics Ogre: Chronicle Valeria 2 v1.66`, `TO_CV2_v166`).

## Overview

This workbench centralizes the full localization pipeline without acting as a proprietary AI translator or a generic multi-game ROM-hacking suite:

- **Project & source verification:** Verifies the base Tactics Ogre (SNES v1.2) ROM and Chronicle Valkyria 1.66 patch files locally while keeping copyrighted ROMs out of distributable outputs and Git.
- **Categorized text extraction:** Extracts vanilla and CV2-extended text elements into open, stable-ID JSON files separate from translations.
- **Multilingual & open-file workflow:** Starts with English (`en`) and supports additional locales, glossaries, and per-language technical profiles in Git-friendly JSON files that stay synchronized with external editors, scripts, CAT tools, spreadsheets, and AI workflows (with JSON, CSV, and XLIFF export/import).
- **Pre-compilation validation:** Separates blocking technical/structural errors (schema, IDs, control codes, character tables, byte/length limits) from non-blocking human-review warnings.
- **Reproducible compilation & patching:** Builds local playable test ROMs (`builds/`) and distributable patches (`patches/`) containing only modifications, accompanied by build manifests and diagnostic logs.

## Tech Stack

- **Desktop runtime & packaging:** Electron + Electron Forge (Vite + TypeScript template) targeting Windows x64 and Linux x64
- **UI:** React + Vite + TypeScript (strict mode)
- **Validation & schemas:** Zod
- **Testing:** Vitest
- **Linting & formatting:** Oxlint + Oxfmt

## Prerequisites

- **Node.js** (tested on `v26.15.1`) and **npm** (`12.2.3`)
- Local user-supplied base ROM (`Tactics Ogre - Let Us Cling Together (J) (V1.2).sfc`, unheadered 3.00 MiB) and Chronicle Valkyria 1.66 (`TO_CV2_v166.ips`) for real-ROM localization workflows (not required to build or run automated tests)

## Setup & Commands

Install dependencies:

```bash
npm install
```

Run the desktop application in development mode:

```bash
npm start
```

Run all baseline checks (type-checking, linting/formatting, and automated tests):

```bash
npm run check
```

Individual commands:

| Command                      | Description                                                                                          |
| ---------------------------- | ---------------------------------------------------------------------------------------------------- |
| `npm run typecheck`          | Run strict TypeScript checks (`tsc --noEmit`).                                                       |
| `npm run lint`               | Run `oxlint` and verify formatting with `oxfmt --check`.                                             |
| `npm run lint:fix`           | Auto-fix lint issues and format files (`oxlint --fix && oxfmt --write`).                             |
| `npm run format`             | Format source and config files with `oxfmt --write`.                                                 |
| `npm test`                   | Run Vitest unit/integration tests once (`vitest run`).                                               |
| `npm run test:watch`         | Run Vitest in watch mode.                                                                            |
| `npm run test:emu`           | Run headless Snes9x libretro runtime smoke test on the latest compiled ROM.                          |
| `npm run test:emu:compare`   | Run side-by-side JP (untranslated CV2) vs. translated ROM comparison in Snes9x.                      |
| `npm run test:emu:suite`     | Run the isolated Vitest emulator smoke suite (`emu-tests/emuSmoke.test.ts`).                         |
| `npm run package`            | Build production Vite bundles and package the Electron app into `out/`.                              |
| `npm run make`               | Build platform distributables via Electron Forge into `out/`.                                        |
| `npm run build:linux`        | Build a single-file portable Linux `.AppImage` into `release/` using `electron-builder`.             |
| `npm run build:win`          | Build a single-file portable Windows `.exe` into `release/` using `electron-builder`.                |
| `npm run build:portable`     | Build both Linux `.AppImage` and Windows portable `.exe` into `release/` locally.                    |
| `npm run build:docker:linux` | Build portable Linux `.AppImage` inside Docker (`docker-compose.build.yml`).                         |
| `npm run build:docker:win`   | Build portable Windows `.exe` inside Docker (`electronuserland/builder:22-wine`).                    |
| `npm run build:docker:all`   | Build both portable Linux `.AppImage` and Windows `.exe` inside Docker (`docker-compose.build.yml`). |

## Repository Structure

| File / Directory                                                 | Purpose                                                                                                                                                                                           |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/core/`                                                      | Pure TypeScript domain models, schemas, validation, interchange, and sync logic (Electron-free).                                                                                                  |
| `src/adapters/`                                                  | Isolated SNES ROM inspector, pure TypeScript IPS/BPS1 patchers, TO_CV2 text & Mode 4 LZSS codecs, extraction/insertion adapters (with `< 0xF0` compact Latin hook), and safe external app runner. |
| `src/main/`                                                      | Electron main process, IPC handlers, atomic project file storage, and logging.                                                                                                                    |
| `src/preload/`                                                   | Minimal hardened `contextBridge` API (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`).                                                                                       |
| `src/renderer/`                                                  | React + Vite desktop user interface.                                                                                                                                                              |
| `emu-tests/`                                                     | Isolated headless Libretro (`snes9x_libretro.so`) emulator test harness: `emu_runner.py`, `emu_compare.py`, `emuSmoke.test.ts`, and `vitest.config.mts`.                                          |
| `tests/`                                                         | Deterministic Vitest software unit/integration tests plus optional local real-ROM smoke test (no external emulator required, no copyrighted ROMs committed).                                      |
| [docs/PRODUCT_SPEC.md](docs/PRODUCT_SPEC.md)                     | Product goals, domain data model, functional behavior, UX/DX, and out-of-scope boundaries.                                                                                                        |
| [docs/TECHNICAL_REQUIREMENTS.md](docs/TECHNICAL_REQUIREMENTS.md) | Architecture, verified ROM/mod facts, open research items, contracts, security, and testing strategy.                                                                                             |
| [docs/TECHNICAL_DISCOVERY.md](docs/TECHNICAL_DISCOVERY.md)       | Verified Milestone 0 binary analysis of Tactics Ogre v1.2, `TO_CV2_v166.ips`, character tables, and free space.                                                                                   |
| [docs/USER_STORIES.md](docs/USER_STORIES.md)                     | Testable user stories and acceptance criteria covering every in-scope capability.                                                                                                                 |
| [docs/DEVELOPMENT_PLAN.md](docs/DEVELOPMENT_PLAN.md)             | Sequential milestones from Milestone 0 through Milestone 9.                                                                                                                                       |
| [docs/AGENT_EVALUATION.md](docs/AGENT_EVALUATION.md)             | Audit checklist for process adherence and code quality.                                                                                                                                           |
| [GEMINI.md](GEMINI.md)                                           | Permanent engineering rules (workflow, CLI-first scaffolding, testing discipline, scope control).                                                                                                 |
| `source/` _(gitignored)_                                         | Local user-provided base ROM and Chronicle Valkyria 1.66 files (never committed or packaged).                                                                                                     |
| `builds/` _(gitignored)_                                         | Local compiled test ROMs (never committed or packaged).                                                                                                                                           |

## Current Progress

- **Milestone 0 (Discovery, Technical Research, and Setup):** Complete.
- **Milestone 1 (Core Domain, Schemas, and Open-File Storage Foundation):** Complete.
- **Milestone 2 (Source Verification and SNES / IPS / BPS Patch Foundation):** Complete.
- **Milestone 3 (Extraction Adapter and Categorized Source Organization):** Complete.
- **Milestone 4 (Multilingual Translation Editor, Glossary, and Locale Profiles):** Complete.
- **Milestone 5 (External File Watching, Sync, and Conflict Resolution):** Complete.
- **Milestone 6 (Export Packages and Safe Import — JSON, CSV, XLIFF):** Complete.
- **Milestone 7 (Content Validation Engine and Diagnostics UI):** Complete.
- **Milestone 8 (Compilation Pipeline, Patch Generation, and Build Verification):** Complete.
- **Milestone 9 (Final Validation, Packaging, and Audit):** Complete.

## Copyright & Distribution Notice

Commercial SNES ROMs, copyrighted game assets, and non-redistributable third-party mod tools (such as `TOCV2_Tool.exe`) must remain strictly local and are excluded from version control (`.gitignore`), packaged Electron bundles (`app.asar`), and generated distributable patch packages.
