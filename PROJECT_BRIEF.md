# Project Brief

Use this document as the basis for executing **Prompt 1 (Bootstrap Specifications Prompt)** from `BOOTSTRAP_PROMPT.md`. The development agent should transform this briefing into complete specifications in `docs/`.

---

## 1. Project Name

`Tactics Ogre – Chronicle Valkyria Translation Workbench`

## 2. Application Type

A desktop application for Windows and Linux, intended for local use by a single person.

## 3. Summary & Problem Statement

Develop a desktop application specialized in the localization process for **Tactics Ogre for SNES**, using the **Chronicle Valkyria 1.66** mod as a base.

The goal is to centralize and organize the workflow required to produce a version of the game containing the mod and a selected translation. The application should support the identification and extraction of textual elements, content organization, translation management, validation, compilation, and generation of distributable patches.

The project will be specialized for this game and this mod version. **Creating a generic platform for translating other games is outside the initial scope.** Nevertheless, the data architecture should support multiple translations of the same content, starting with English and allowing additional languages to be added later.

The application should function as a management and integration environment, not as a proprietary translator. It should not directly implement AI translation services or require a specific provider. The user should be able to translate manually or use external applications and services, including AI agents, CAT tools, text/code editors, and spreadsheets.

Project files should remain in open, documented formats that can be edited directly in the project directory. They will be the source of truth for textual content and translations. The application should detect and incorporate changes made externally while preserving identifiers and metadata needed to associate each translation with its original element.

The expected result is to enable the user to organize the game's content, work with tools of their choice, and, at the end, generate a local-use ROM containing Chronicle Valkyria 1.66 and the selected language, along with patches that distribute the modifications without distributing the original ROM or a modified commercial ROM.

## 4. Target Users / Consumers

- The individual responsible for the Tactics Ogre SNES + Chronicle Valkyria 1.66 localization project.
- Translators and reviewers working on language files, including through external tools.
- AI agents and external applications that consume or produce translation files in documented formats.

There is no need for multi-user support, simultaneous collaboration, or account management in the first version.

## 5. Core v1 Features (Must-Have)

- **Project and source file management**
  - Create and open the local project.
  - Register the source ROM and the required Chronicle Valkyria 1.66 files.
  - Verify the identity, version, and compatibility of input files whenever technically possible.
  - Maintain project metadata, settings, and references to the tools used.
  - Do not include or distribute commercial ROMs or other copyright-protected files in patch packages.

- **Text element extraction and organization**
  - Integrate the procedures required to identify and extract textual content from the game/mod combination.
  - Organize elements into categories where identifiable, such as dialogue, characters, items, skills, menus, and messages.
  - Maintain stable identifiers for extracted elements, along with references to their source (file, address, index, or another available technical location).
  - Preserve original text and metadata required to rebuild or update content.
  - The interface should present extraction status and processing errors in an understandable form.

- **Multilingual management**
  - Keep original content separate from translations.
  - Start with English as the first target language.
  - Allow additional languages to be added without unnecessarily duplicating source data.
  - Organize translations by language and by category/file.
  - Track states such as untranslated, translated, under review, approved, and error, as applicable.
  - Maintain a glossary, contextual notes, and translation metadata.
  - Do not assume that all languages have the same technical requirements: allow language-specific character, table, font, or limit requirements to be recorded when identified.

- **Open files as the source of truth**
  - Store extracted text, translations, and metadata in open, readable, and documented formats.
  - Allow these files to be edited directly in the project directory without depending on the desktop interface.
  - Detect external changes and synchronize them with the application view without silently overwriting user changes.
  - Preserve stable IDs, required fields, and technical references during imports and exports.
  - Document the file schema to facilitate use by editors, scripts, and AI agents.
  - Prefer JSON for structured data and provide interchange with useful formats such as CSV and XLIFF when appropriate.

- **Interoperability with external translation tools**
  - Do not directly implement an AI translation service or require an API or specific provider.
  - Allow export packages containing text, IDs, context, the glossary, and instructions for use in external tools.
  - Allow results to be imported and associated with the original elements.
  - Facilitate the use of tools such as ChatGPT, Gemini, Claude, local models, VS Code, text editors, spreadsheets, and CAT tools, without requiring proprietary integration with each one.
  - Where feasible, allow external applications to be configured and relevant files or directories to be opened in them.
  - Support fully manual translation and review.
  - Validate imported data and present conflicts or unknown fields before applying changes.

- **Content validation**
  - Identify missing translations, unknown IDs, duplicates, and structural inconsistencies.
  - Validate size limits, accepted characters, and other technical restrictions when these rules are known.
  - Identify placeholders, control codes, and special sequences that must be preserved.
  - Display errors and warnings before compilation.
  - Distinguish blocking validations from warnings that require human review.

- **Compilation and patch generation**
  - Integrate the operations required to apply Chronicle Valkyria 1.66 and the selected translation to the source ROM.
  - Generate a final local ROM for the user's testing.
  - Generate distributable patches containing the necessary modifications without including the original ROM.
  - Check prerequisites and compatibility before starting the process.
  - Record tool parameters and versions to make the process reproducible.
  - Validate the compiled result whenever technically possible and present execution logs.

- **Desktop experience and diagnostics**
  - Provide a unified interface for tracking the workflow stages.
  - Display progress, results, warnings, and errors from long-running operations.
  - Provide technical logs for investigation.
  - Keep project files accessible to the user and do not hide how external operations work.

## 6. Preferred Tech Stack & Constraints (Optional)

- **Language(s):** `Open to recommendations`
- **Framework(s) / Libraries:** `Open to recommendations`
- **Runtime / Target Platform:** Desktop application for Windows and Linux.
- **Other Constraints:**
  - Prioritize local and offline operation for core processes.
  - Do not require an account, authentication, or hosted service.
  - Do not require an AI provider or translation service.
  - Keep project data in open and portable files.
  - Isolate extraction, insertion, mod application, and patch generation operations through modules/adapters so that internal or external tools can be used without coupling the interface to a specific implementation.
  - Orchestrate external tools through the application whenever possible, avoiding the need for the user to execute commands manually.
  - Distribution and installation should consider Windows and Linux.
  - Prioritize security: validate paths, inputs, executables, and imported files; do not execute arbitrary content from translation packages.

## 7. Persistence & External Integrations (Optional)

- **Storage / Database:**
  - The project directory and its open files are the source of truth.
  - Use structured files for content, translations, glossaries, settings, and states.
  - A local database may be used only as an index, cache, or auxiliary resource, provided it can be rebuilt from the project files and is not the only copy of the data.
  - The project should be compatible with Git-based version control.

- **External APIs / Services:**
  - No external API is mandatory.
  - Optional, indirect integration with AI services and translation tools through file export/import.
  - Integration with configurable local applications, such as editors and CAT tools.
  - Specialized ROM hacking tools may be invoked as external processes when more appropriate than reimplementing the functionality.
  - The concrete extraction, insertion, mod application, and patch generation tools should be investigated during technical specification; do not assume that a compatible tool already exists.

## 8. Authentication & Security (Optional)

Local application for individual use, with no authentication in v1.

- Do not store credentials for external services, as AI integrations are not mandatory and are not part of the application's core.
- Validate input and output files, paths, and configured external tools.
- Do not execute scripts or commands originating from imported translation files.
- Prevent silent file overwrites, especially when external changes exist.
- Preserve backup copies or provide recovery before destructive operations.

## 9. Explicitly Out of Scope for v1 (Optional)

- Support for games other than Tactics Ogre for SNES.
- Support for versions of Chronicle Valkyria other than 1.66, except when needed to identify or reject incompatible input.
- A proprietary AI-powered automatic translation service.
- Mandatory direct integration with ChatGPT, Gemini, Claude, or other provider APIs.
- A complete CAT editor with advanced translation memory, alignment, and professional features equivalent to specialized suites.
- Online collaboration, simultaneous editing, user accounts, or cloud synchronization.
- Hosting or distribution of commercial ROMs or copyright-protected files.
- Publication automation for websites or communities.
- A generic plugin architecture for supporting any game. The required modularity should address this project's stages without anticipating support for other titles.

## 10. Additional Notes or References (Optional)

### Architecture and product guidelines

- The application should be a specialized **Translation Workbench**, not an automatic translator or a generic ROM hacking platform.
- Clearly separate:
  1. extracted original content;
  2. translations by language;
  3. metadata and context;
  4. processing tools and settings;
  5. generated artifacts (test ROMs and patches).
- Translation files should be open and editable directly by external applications.
- Synchronization between files and the interface should account for external changes, conflicts, and identifier integrity.
- The application should facilitate workflows with AI agents through clear export packages containing sufficient context and documented instructions, without depending on a specific integration.
- Language should be treated as configurable data. Each language's specific technical rules should be recordable and verifiable.
- The build process should be reproducible and record versions, inputs, settings, and results.
- The interface should provide the user with a clear view of localization progress and compilation readiness.

### Initial conceptual directory structure

The final structure should be proposed during bootstrapping, after investigating the real extraction and compilation requirements. As a reference, consider something similar to:

```text
project/
├── project.json
├── source/
│   ├── original-rom/       # User-provided files; do not redistribute
│   └── mod/                # Chronicle Valkyria 1.66 files
├── extracted/              # Identified/extracted original content
├── translations/
│   ├── en/
│   └── <locale>/
├── metadata/
│   ├── glossary.json
│   └── translation-status.json
├── tools/                  # Helper configurations or tools, if applicable
├── builds/                 # Local compilation results
└── patches/                # Generated patches
```

### Technical points to investigate during bootstrapping

- Format, revision, and identification of the expected source ROM.
- How Chronicle Valkyria 1.66 is distributed and applied, and which files and prerequisites are required.
- ROM internal structure and location of textual data.
- Character tables, encoding, pointers, text limits, compression, and any expansion mechanisms.
- Which text and resources are modified by the mod and how to avoid conflicts between the mod and the translation.
- Existing tools compatible with this game/mod for extraction, insertion, mod application, and patch creation.
- Appropriate patch formats and procedures for validating the final ROM.
- Distribution requirements for Windows and Linux.

**Important:** Do not invent formats, tools, addresses, ROM structures, or mod capabilities. When this information is unavailable, record it as a research question or pending decision in the specifications. Distinguish verified facts from hypotheses and recommendations.
