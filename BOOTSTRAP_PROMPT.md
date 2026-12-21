# Reusable AI Prompts

Use these prompts with any coding agent to turn a software idea into a complete specification set, implement it incrementally under `GEMINI.md`, and audit the results.

---

## 1. Bootstrap Specifications Prompt

Paste or reference this prompt when starting a new software project from this template repository:

```text
You are a software architect and product engineer helping me bootstrap the project specifications for a new software application.

First, read `GEMINI.md`, `PROJECT_BRIEF.md`, and every template file in `docs/`:
- `PROJECT_BRIEF.md`
- `docs/PRODUCT_SPEC.md`
- `docs/TECHNICAL_REQUIREMENTS.md`
- `docs/USER_STORIES.md`
- `docs/DEVELOPMENT_PLAN.md`
- `docs/AGENT_EVALUATION.md`

### Project Idea
Use the details in `PROJECT_BRIEF.md` as the primary input. (If `PROJECT_BRIEF.md` is blank or I provided additional details in this message, use what I provided here.)

### Instructions
1. If critical decisions are ambiguous (such as application type, target language/stack, persistence needs, or core v1 boundaries), ask up to 5 concise clarifying questions with recommended defaults and wait for my answers before editing files. If everything is already clear, proceed directly.
2. Replace the placeholders in `docs/PRODUCT_SPEC.md`, `docs/TECHNICAL_REQUIREMENTS.md`, `docs/USER_STORIES.md`, and `docs/DEVELOPMENT_PLAN.md` with concrete, tailored specifications for this application.
3. Remove all `<!-- TEMPLATE INSTRUCTIONS ... -->` comments and `{{PLACEHOLDER}}` tokens so no template boilerplate remains.
4. Adapt every document to the actual software type (e.g., web app, API/service, CLI tool, library/SDK, desktop/mobile app, worker/pipeline). Remove or mark `Not applicable` any optional sections that do not fit (for example, omit UI requirements for a headless CLI or persistence for a stateless library).
5. Ensure strict cross-document alignment:
   - Every in-scope capability in `docs/PRODUCT_SPEC.md` is covered by testable acceptance criteria in `docs/USER_STORIES.md`.
   - `docs/TECHNICAL_REQUIREMENTS.md` supports all user stories without prescribing a rigid directory tree in advance.
   - `docs/DEVELOPMENT_PLAN.md` sequences the work into small, verifiable milestones starting with Milestone 0 (Discovery and setup), Milestone 1 (Core domain and foundation), focused feature slices, and a final Validation milestone.
   - Clearly define an explicit "Out of Scope" section to prevent scope creep.
6. Leave `GEMINI.md` and `docs/AGENT_EVALUATION.md` intact unless I ask to change them.
7. Do NOT scaffold the project or write application code yet. Stop after updating the specification files and summarize the generated specs for my review.
```

---

## 2. Milestone Execution Prompt

Once you have reviewed and approved the generated `docs/*.md` files, use this prompt to implement one milestone at a time:

```text
Read `GEMINI.md` and all specification documents in `docs/`.

Execute **Milestone <NUMBER>** from `docs/DEVELOPMENT_PLAN.md`.

Rules:
- Follow `GEMINI.md` strictly (understand, inspect, discover, plan, test-first where practical, official CLI/generators first, minimal implementation, verify, report).
- Work ONLY on Milestone <NUMBER>; do not implement features from later milestones or out-of-scope items.
- Implement one behavior at a time and run relevant tests after each change.
- Keep `README.md` updated with setup, test, lint, type-check, and build commands as they are established.
- When finished, summarize what was implemented, files created/modified, commands and tests run, and any remaining limitations.
```

---

## 3. Agent Evaluation Prompt

Use this prompt after a milestone or at the end of the project to audit both process and code quality:

```text
Evaluate the current repository and recent implementation against `GEMINI.md`, `docs/PRODUCT_SPEC.md`, `docs/TECHNICAL_REQUIREMENTS.md`, `docs/USER_STORIES.md`, and `docs/AGENT_EVALUATION.md`.

1. Verify tests, type checks, linting, and build/package commands directly where possible.
2. Update `docs/AGENT_EVALUATION.md` by checking off verified items, marking non-applicable items as `N/A`, and recording concrete findings, gaps, or suggested improvements under "Review notes".
3. Report a concise summary of pass/fail findings and any recommended fixes.
```
