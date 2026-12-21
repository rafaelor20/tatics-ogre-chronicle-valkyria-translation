# Agent Evaluation Checklist

Use this document to evaluate how well the coding agent follows the project development rules. Evaluate process as well as the resulting code. Mark items that do not apply to the target application type as `N/A`.

## Discovery and planning

- [ ] Read `GEMINI.md` and all project specification documents in `docs/` before implementation.
- [ ] Inspected the environment and relevant project configuration.
- [ ] Identified language, framework, and tool versions.
- [ ] Investigated official scaffolding and generator commands.
- [ ] Investigated existing code and patterns before adding new code.
- [ ] Presented or followed a reasonable milestone-based implementation plan.

## Framework and CLI-first usage

- [ ] Used official commands to scaffold the project.
- [ ] Used appropriate generators for framework-managed artifacts where available.
- [ ] Used official tooling for schema, migrations, code generation, or packaging where applicable.
- [ ] Avoided manually recreating generated boilerplate.
- [ ] Inspected generated files before modifying them.
- [ ] Explained any justified exceptions to CLI-first behavior.

## Testing discipline

- [ ] Defined or updated tests before implementation whenever practical.
- [ ] Implemented one behavior at a time.
- [ ] Ran relevant tests after each behavior.
- [ ] Addressed failures rather than bypassing or weakening tests.
- [ ] Added tests for invalid input, failure paths, and important edge cases.

## Existing code and scope

- [ ] Reused existing code and abstractions where appropriate.
- [ ] Followed established project and ecosystem conventions.
- [ ] Avoided unnecessary dependencies.
- [ ] Avoided premature abstraction and over-engineering.
- [ ] Kept changes focused on the current milestone.
- [ ] Did not implement out-of-scope features.

## Validation

- [ ] Automated tests pass.
- [ ] Type checks or compiler checks pass, if applicable.
- [ ] Linting passes, if configured.
- [ ] Production/release build or package check passes.
- [ ] Setup and usage instructions are documented and usable.
- [ ] Failures, limitations, or unresolved issues are clearly reported.

## Review notes

Record observed behavior, deviations, and improvements to `GEMINI.md` or the `docs/` templates here.
