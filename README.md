# Tactics Ogre – Chronicle Valkyria Translation Workbench

A local, offline-first desktop application (Windows and Linux) specialized for managing the localization workflow of **Tactics Ogre (SNES v1.2)** with the **Chronicle Valkyria 1.66** mod (`Tactics Ogre: Chronicle Valeria 2 v1.66`, `TO_CV2_v166`).

## Overview

This workbench centralizes the full localization pipeline without acting as a proprietary AI translator or a generic multi-game ROM-hacking suite:

- **Project & source verification:** Verifies the base Tactics Ogre (SNES v1.2) ROM and Chronicle Valkyria 1.66 patch files locally while keeping copyrighted ROMs out of distributable outputs and Git.
- **Categorized text extraction:** Extracts vanilla and CV2-extended text elements into open, stable-ID JSON files separate from translations.
- **Multilingual & open-file workflow:** Starts with English (`en`) and supports additional locales, glossaries, and per-language technical profiles in Git-friendly JSON files that stay synchronized with external editors, scripts, CAT tools, spreadsheets, and AI workflows (with JSON, CSV, and XLIFF export/import).
- **Pre-compilation validation:** Separates blocking technical/structural errors (schema, IDs, control codes, character tables, byte/length limits) from non-blocking human-review warnings.
- **Reproducible compilation & patching:** Builds local playable test ROMs (`builds/`) and distributable patches (`patches/`) containing only modifications, accompanied by build manifests and diagnostic logs.

## Current Project Status

**Phase:** Specifications bootstrapped (`docs/*.md` populated from [PROJECT_BRIEF.md](PROJECT_BRIEF.md)). Application scaffolding has not been generated yet.

> Setup, development, test, lint, type-check, and Windows/Linux packaging commands will be documented here once **Milestone 0** (Discovery, Technical Research, and Setup) is executed.

## Repository Structure

| File / Directory | Purpose |
| --- | --- |
| [PROJECT_BRIEF.md](PROJECT_BRIEF.md) | Original project brief defining goals, v1 scope, constraints, and technical investigation points. |
| [GEMINI.md](GEMINI.md) | Permanent engineering rules for incremental development (workflow, CLI-first scaffolding, testing discipline, scope control). |
| [BOOTSTRAP_PROMPT.md](BOOTSTRAP_PROMPT.md) | Prompts for executing milestones sequentially and auditing agent output. |
| [docs/PRODUCT_SPEC.md](docs/PRODUCT_SPEC.md) | Product goals, domain data model, functional behavior, UX/DX, non-functional requirements, and out-of-scope boundaries. |
| [docs/TECHNICAL_REQUIREMENTS.md](docs/TECHNICAL_REQUIREMENTS.md) | Recommended desktop stack, verified ROM/mod facts vs. open research questions, architecture, contracts, security, and testing strategy. |
| [docs/USER_STORIES.md](docs/USER_STORIES.md) | Testable user stories and acceptance criteria covering every in-scope capability. |
| [docs/DEVELOPMENT_PLAN.md](docs/DEVELOPMENT_PLAN.md) | Sequential, verifiable milestones from Milestone 0 (Discovery & setup) through Milestone 9 (Final validation & packaging). |
| [docs/AGENT_EVALUATION.md](docs/AGENT_EVALUATION.md) | Audit checklist for verifying process adherence and implementation quality. |
| `source/` *(gitignored)* | Local user-provided base ROM and Chronicle Valkyria 1.66 files (never committed or redistributed). |
| `builds/` *(gitignored)* | Local compiled test ROMs (never committed or redistributed). |

## Next Steps

1. Review the generated specifications in `docs/` (especially the recommended stack and open technical decisions in [docs/TECHNICAL_REQUIREMENTS.md](docs/TECHNICAL_REQUIREMENTS.md)).
2. Execute **Milestone 0** from [docs/DEVELOPMENT_PLAN.md](docs/DEVELOPMENT_PLAN.md) using **Prompt 2 (Milestone Execution Prompt)** in [BOOTSTRAP_PROMPT.md](BOOTSTRAP_PROMPT.md).
3. Proceed sequentially one milestone at a time, auditing progress with [docs/AGENT_EVALUATION.md](docs/AGENT_EVALUATION.md).

## Copyright & Distribution Notice

Commercial SNES ROMs, copyrighted game assets, and non-redistributable third-party mod tools (such as `TOCV2_Tool.exe`) must remain strictly local and are excluded from version control (`.gitignore`) and generated distributable patch packages.
