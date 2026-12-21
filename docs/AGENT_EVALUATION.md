# Agent Evaluation Checklist

Use this document to evaluate how well the coding agent follows the project development rules. Evaluate process as well as the resulting code. Mark items that do not apply to the target application type as `N/A`.

## Discovery and planning

- [x] Read `GEMINI.md` and all project specification documents in `docs/` before implementation.
- [x] Inspected the environment and relevant project configuration.
- [x] Identified language, framework, and tool versions (`Node v26.15.1`, `npm 12.2.3`, `Electron 45.8.2`, `Electron Forge 8.1.2`, `Vite 8.4.5`, `TypeScript 6.0.3`, `Zod 4.6.7`, `Vitest 5.1.2`, `Oxlint 1.99.0`, `Oxfmt 0.71.0`).
- [x] Investigated official scaffolding and generator commands (`create-electron-app@8.1.2 --template vite --typescript`).
- [x] Investigated existing code and patterns before adding new code (including local `source/` ROM/CV2 artifacts documented in `docs/TECHNICAL_DISCOVERY.md`).
- [x] Presented or followed a reasonable milestone-based implementation plan (`docs/DEVELOPMENT_PLAN.md`, Milestones 0–9 executed sequentially).

## Framework and CLI-first usage

- [x] Used official commands to scaffold the project (`npx create-electron-app@latest --template vite --typescript`).
- [x] Used appropriate generators for framework-managed artifacts where available.
- [x] Used official tooling for schema, migrations, code generation, or packaging where applicable (Zod v4 `z.toJSONSchema()` for project JSON Schemas; Electron Forge `package` for bundling/fuses).
- [x] Avoided manually recreating generated boilerplate.
- [x] Inspected generated files before modifying them.
- [x] Explained any justified exceptions to CLI-first behavior (`N/A` — no Electron Forge component generators exist beyond the initial template scaffold).

## Testing discipline

- [x] Defined or updated tests before implementation whenever practical (TDD red -> green across core domain, storage, ROM inspector, IPS/BPS patchers, text codec, extraction, translation, glossary, sync, external tool runner, interchange, validation, insertion, and build services).
- [x] Implemented one behavior at a time.
- [x] Ran relevant tests after each behavior.
- [x] Addressed failures rather than bypassing or weakening tests.
- [x] Added tests for invalid input, failure paths, and important edge cases (SMC headers, pre-patched 4 MiB ROM rejection, IPS `0x454F46` EOF offset, BPS CRC-32 tampering, path/symlink traversal, malformed external JSON, conflict backups, unknown/duplicate import IDs, blocking validation gates, byte-limit overflow).

## Existing code and scope

- [x] Reused existing code and abstractions where appropriate (shared Zod schemas, atomic storage, path guards, TO_CV2 codec shared across extraction, validation, and insertion).
- [x] Followed established project and ecosystem conventions.
- [x] Avoided unnecessary dependencies (runtime dependencies kept strictly to `react`, `react-dom`, `zod`, and `electron-squirrel-startup`; native Node `fs.watch`, pure TypeScript IPS/BPS/CSV/XLIFF).
- [x] Avoided premature abstraction and over-engineering.
- [x] Kept changes focused on the current milestone.
- [x] Did not implement out-of-scope features (offline-first, no AI provider APIs, no auth/cloud, no generic multi-game plugin framework, no commercial ROMs bundled).

## Validation

- [x] Automated tests pass (`vitest run`: 21 test files, 63 tests passed, including optional local real-ROM smoke test).
- [x] Type checks or compiler checks pass, if applicable (`tsc --noEmit`: 0 errors, strict mode + `noUncheckedIndexedAccess`).
- [x] Linting passes, if configured (`oxlint && oxfmt --check`: 0 warnings, 0 errors).
- [x] Production/release build or package check passes (`npm run package` built main/preload/renderer bundles and Linux x64 Electron package; verified `app.asar` excludes `source/` and `builds/`).
- [x] Setup and usage instructions are documented and usable (`README.md`).
- [x] Failures, limitations, or unresolved issues are clearly reported (see Review notes below).

## Review notes

- **Verified End-to-End Against Real Local Artifacts:** `tests/local/realRomSmoke.test.ts` (skipped automatically on clean clones without `source/`) verified `Tactics Ogre (J) (V1.2).sfc`, rejected the pre-patched English 4 MiB ROM, applied `TO_CV2_v166.ips`, extracted >2,500 verified bank `$06` + CV2-extended entries, inserted translated English strings with bank `$06` relocation and SNES LoROM checksum recalculation, generated a BPS1 patch, and verified bit-for-bit patch reconstruction and re-extraction.
- **Known Technical Limitations / Future Scope:**
  1. **Compressed Help & Dialogue Scripts:** Compressed help text (`$39E500+`) and compressed event/dialogue scripts (`$3F0010+` and vanilla script banks) are isolated behind `ExtractionAdapter` / `InsertionAdapter` and clearly flagged by extraction warnings until their compression algorithm is reverse-engineered and added as an additional adapter stage.
  2. **Variable-Width / Half-Width Latin Font:** Native Tactics Ogre / CV2 encodes Latin characters as 2-byte full-width (`0x01 xx`), capping 16–17 byte fixed-stride CV2 name slots to 7–8 characters unless a dedicated half-width/VWF font patch is authored and configured in `LocaleProfile`.
  3. **Cross-OS Packaging & Headless UI:** Linux x64 packaging (`npm run package`) was verified directly on this Linux host; Windows x64 installer packaging (`MakerSquirrel` / `MakerZIP` on Windows) and interactive GUI launch should be verified on a desktop session / Windows host.
