# Reusable AI Software Specification & Prompt Kit

A stack-agnostic starter kit of rules, specification templates, and prompts for building any kind of software application (web apps, APIs, CLI tools, libraries/SDKs, mobile/desktop apps, workers, or pipelines) incrementally with an AI coding agent.

## Repository Structure

| File | Purpose |
| --- | --- |
| [GEMINI.md](GEMINI.md) | Permanent engineering rules for the coding agent (workflow, CLI-first scaffolding, TDD/testing discipline, scope control, validation). |
| [PROJECT_BRIEF.md](PROJECT_BRIEF.md) | Single intake form where you describe your new software idea, goals, features, and stack preferences. |
| [BOOTSTRAP_PROMPT.md](BOOTSTRAP_PROMPT.md) | Ready-to-use prompts for bootstrapping specs from `PROJECT_BRIEF.md`, executing milestones one by one, and evaluating agent output. |
| [docs/PRODUCT_SPEC.md](docs/PRODUCT_SPEC.md) | Template for product overview, goals, core domain concepts, functional behavior, UX/DX expectations, and out-of-scope boundaries. |
| [docs/TECHNICAL_REQUIREMENTS.md](docs/TECHNICAL_REQUIREMENTS.md) | Template for target stack, architectural boundaries, interfaces/contracts, optional persistence/UI, validation, testing, and quality constraints. |
| [docs/USER_STORIES.md](docs/USER_STORIES.md) | Template for actor-based user stories and verifiable acceptance criteria. |
| [docs/DEVELOPMENT_PLAN.md](docs/DEVELOPMENT_PLAN.md) | Template for sequential, small, verifiable milestones plus milestone execution rules. |
| [docs/AGENT_EVALUATION.md](docs/AGENT_EVALUATION.md) | Checklist for auditing how well the coding agent followed both process rules and code quality standards. |

## How to Use

### 1. Start a new project from this kit

Copy these files into your new project directory (or clone/use this folder as a template).

### 2. Populate the specifications in `docs/`

Choose either approach:

- **AI-assisted (recommended):** Fill in [PROJECT_BRIEF.md](PROJECT_BRIEF.md) with your project details, then run **Prompt 1 (Bootstrap Specifications Prompt)** from [BOOTSTRAP_PROMPT.md](BOOTSTRAP_PROMPT.md) with your coding agent. Review and adjust the generated files in `docs/` before writing any code.
- **Manual:** Edit the files in `docs/` directly, replacing all `{{PLACEHOLDER}}` tokens, removing template comment blocks, and pruning optional sections that do not apply to your software type.

### 3. Build one milestone at a time

Use the **Milestone Execution Prompt** in [BOOTSTRAP_PROMPT.md](BOOTSTRAP_PROMPT.md) starting with **Milestone 0** (Discovery and setup), then proceed sequentially through **Milestone 1**, **Milestone 2**, ..., **Milestone N**.

> Note: Once Milestone 0 runs, the agent should update this `README.md` with project-specific setup, test, lint, type-check, and build commands (or move this usage guide out of the way).

### 4. Evaluate and refine

Run the **Agent Evaluation Prompt** in [BOOTSTRAP_PROMPT.md](BOOTSTRAP_PROMPT.md) (or fill out [docs/AGENT_EVALUATION.md](docs/AGENT_EVALUATION.md) manually) to verify tests, builds, CLI-first compliance, and scope discipline, and to feed improvements back into [GEMINI.md](GEMINI.md).
