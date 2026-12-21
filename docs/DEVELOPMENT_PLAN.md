# Development Plan

<!--
TEMPLATE INSTRUCTIONS (remove this comment block once populated):
- Break the application into small, sequential, verifiable milestones aligned with
  docs/PRODUCT_SPEC.md, docs/TECHNICAL_REQUIREMENTS.md, and docs/USER_STORIES.md.
- Keep Milestone 0 (Discovery and setup), Milestone 1 (Core domain/foundation), and the
  final Validation milestone, and replace Milestones 2..N-1 with vertical slices or
  focused feature increments for this application.
-->

Implement the project in small, verifiable milestones. Do not attempt to implement everything in a single task.

The milestones provide sequencing, not a detailed implementation recipe. Investigate the project and tools, and adapt the plan when justified.

## Milestone 0 — Discovery and setup

- Read all project specification documents (`GEMINI.md` and `docs/*.md`).
- Inspect the environment, installed runtimes, and available tools.
- Research official setup and scaffolding commands for the target stack.
- Propose a repository structure appropriate for the application type.
- Create the initial project scaffolding using official generators/CLIs.
- Configure the minimum shared development workflow (linting, formatting, type-checking, test runner, and build scripts as applicable).
- Document setup and available commands in `README.md`.
- Verify the initial project builds and passes baseline checks.

## Milestone 1 — Core domain and foundation

- Define the core domain types, models, or contracts and validation rules.
- If persistence applies, define the schema and create the initial migration using official tooling.
- Add tests for core domain behavior, validation rules, and persistence/storage boundaries where applicable.
- Implement the minimum code required to pass the tests.

## Milestone 2 — `{{CAPABILITY_OR_SLICE_1}}`

- Define the contract or interface for `{{CAPABILITY_OR_SLICE_1}}` (e.g., endpoint, command, exported function, or UI flow).
- Add tests for happy paths, validation errors, and key edge cases.
- Implement the minimum behavior needed to satisfy the tests.
- Verify behavior and document the contract if public.

## Milestone 3 — `{{CAPABILITY_OR_SLICE_2}}`

- Define tests for `{{CAPABILITY_OR_SLICE_2}}` and its error/edge cases.
- Scaffold any framework-managed artifacts using official generators where available.
- Implement the capability and integrate with existing layers.
- Verify behavior against the acceptance criteria in `docs/USER_STORIES.md`.

## Milestone 4 — `{{CAPABILITY_OR_SLICE_3}}`

- Add tests for `{{CAPABILITY_OR_SLICE_3}}` and relevant edge cases.
- Implement the capability.
- Verify end-to-end or cross-layer integration.

<!-- Add or remove feature milestones (Milestone 5, 6, ...) so each user story or cohesive vertical slice gets its own verifiable milestone. -->

## Milestone N — Final validation

- Run the full automated test suite.
- Run linting, formatting, and type/static checks.
- Run production or release builds (or packaging checks for libraries/CLIs).
- Review usability, accessibility, DX, error handling, and security basics as appropriate for the application type.
- Review the codebase for unnecessary complexity, dead code, and unnecessary dependencies.
- Verify setup and run instructions from a clean state where practical.
- Report remaining limitations or known issues.

## Milestone execution rules

- Work on one milestone at a time.
- Within a milestone, implement one behavior at a time.
- Write or update tests before implementation whenever practical.
- Run relevant tests after each behavior.
- Do not proceed while relevant tests are failing without explicitly documenting the reason.
- Avoid unrelated changes.
