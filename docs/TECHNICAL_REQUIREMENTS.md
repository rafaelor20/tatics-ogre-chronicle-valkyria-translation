# Technical Requirements

<!--
TEMPLATE INSTRUCTIONS (remove this comment block once populated):
- Replace all {{PLACEHOLDERS}} with the target architecture and technology choices.
- Remove optional sections that do not apply to this application type (or explicitly
  mark them "Not applicable" with a brief reason).
- Do not prescribe an exact directory tree in advance unless strictly required; let the
  agent inspect the chosen tooling and propose a standard structure.
-->

## 1. Target Stack

Use the following target technologies:

- **Application type:** `{{APPLICATION_TYPE}}`
- **Primary language(s):** `{{LANGUAGES}}`
- **Runtime / Platform:** `{{RUNTIME_OR_PLATFORM}}`
- **Framework(s) / Scaffolding:** `{{FRAMEWORKS_AND_TOOLS}}`
- **Interface / Protocol:** `{{INTERFACE_TYPE}}` <!-- e.g., REST API, GraphQL, gRPC, CLI, Public Library API, Web UI, Native UI -->
- **Persistence / Storage:** `{{STORAGE_OR_NONE}}` <!-- e.g., SQLite + Prisma, PostgreSQL + Drizzle, local files, or None (stateless) -->
- **Package manager / Build tool:** `{{PACKAGE_MANAGER_AND_BUILD_TOOL}}`

Choose compatible versions based on the current tooling and official documentation available in the environment.

## 2. Architecture and Project Structure

- Maintain clear separation of concerns between domain logic, interfaces/delivery layers, and infrastructure/persistence (as applicable to `{{APPLICATION_TYPE}}`).
- `{{ARCHITECTURAL_GUIDELINES}}` <!-- e.g., Separate frontend and backend packages; keep core domain logic independent of CLI/HTTP transport. -->

The agent is expected to investigate the selected frameworks and propose an appropriate repository structure before implementation. Do not prescribe a rigid directory tree in advance unless required by a specific constraint.

## 3. Interfaces and Contracts

<!--
Adapt this section to whichever external surfaces the software exposes:
- APIs: operations, HTTP methods/status codes or RPC signatures, pagination/filtering, error format.
- CLIs: subcommands, flags, stdin/stdout/stderr conventions, exit codes.
- Libraries/SDKs: exported modules/functions/types, compatibility guarantees.
- Event/Worker systems: message schemas, triggers, idempotency, retry semantics.
-->

The software must support the operations required by `docs/USER_STORIES.md`:

- `{{OPERATION_1}}`
- `{{OPERATION_2}}`
- `{{OPERATION_3}}`

Contract requirements:

- Validate incoming data at system boundaries.
- Keep error responses, exceptions, or exit codes consistent and avoid leaking internal details.
- Document established public contracts (API endpoints, CLI usage, or library exports) in the project once defined.

## 4. Persistence and State (Optional)

<!-- Keep if the application stores state; otherwise replace with "Not applicable — this application is stateless." -->

- Persist data using `{{PERSISTENCE_TECHNOLOGY}}`.
- Manage schema or storage format changes through versioned migrations or explicit migration tooling where applicable.
- Do not rely on in-memory persistence for required durable application behavior.
- Provide a documented way to initialize or reset local development state.

## 5. Client / User Interface Behavior (Optional)

<!-- Keep if the application has a Web, Mobile, Desktop, or TUI interface; otherwise remove or mark Not applicable. -->

- Keep presentation components and data-access/business logic cleanly separated.
- Provide appropriate loading, empty, error, and success states where applicable.
- Avoid duplicating validation or protocol logic unnecessarily across layers.
- Prefer accessible native controls and semantic structure when suitable.

## 6. Validation, Error Handling, and Security

- Validate untrusted input at every external boundary (server/API, CLI arguments, file input, public library entry points, and client UI where applicable).
- Keep validation rules consistent across layers where appropriate.
- `{{DOMAIN_VALIDATION_RULES}}` <!-- e.g., Reject blank required fields, enforce schema constraints, sanitize paths -->
- `{{SECURITY_AND_CONFIG_RULES}}` <!-- e.g., Keep secrets out of source control, use environment variables for configuration -->

## 7. Testing

The project must include appropriate automated tests for:

- Core domain logic and validation rules
- Public interfaces and contracts (API endpoints, CLI commands, or exported library APIs)
- Persistence or external adapter boundaries, where applicable
- UI behavior and user interactions, where applicable
- End-to-end or cross-layer integration where practical

Tests must be deterministic, runnable locally, and independent of external live services (use local test doubles, fixtures, or isolated test storage when needed).

## 8. Tooling and Project Commands

- Use official framework and tool commands to initialize and generate framework-managed files whenever possible.
- Inspect the selected tools' documentation and available commands rather than assuming flags, templates, or versions.
- Document development, testing, linting, formatting, type-checking, build, and setup/database commands in the project `README.md` as they become established.

## 9. Quality Constraints

- Keep the implementation straightforward and maintainable.
- Avoid unnecessary dependencies.
- Avoid premature abstractions and over-engineering.
- Do not implement out-of-scope product features.
- Use consistent error handling.
- Ensure all configured static checks (type-checking, linting, compilation) and tests pass.
- Ensure the application can be built and run locally using documented instructions.
