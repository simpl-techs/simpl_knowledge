---
name: coding-standards
description: simpl-wide coding conventions, style rules, and the engineering-principles HUB. ALWAYS consult this skill when writing, refactoring, or reviewing any code in our codebase, even if the user doesn't explicitly mention standards. Covers naming, formatting, project structure, imports, error handling, type hints, comments, documentation style, and "how do we write X at simpl". Also acts as the routing hub pointing to deeper standards skills (architecture-discipline, state-and-persistence, data-flow-discipline, testing-policy, doppler).
---

# simpl coding standards

> **Auto-distributed via simpl_knowledge. Edit it in `simpl-techs/simpl_knowledge`, through a pull request.**

This skill is the always-on hub: universal engineering principles plus a routing table to the deeper, scoped standards skills, which it points to and never duplicates.

## Languages and stacks

- **Backend**: Python 3.12–3.13 (`>=3.12,<3.14`, Conda + Poetry), Pydantic v2, async-first. HTTP services on FastAPI (`simpl_api`, `simpl_ops`, the extension gateway `simpl-proxy`); pipelines on Prefect 3 (`simpl_flow`, `simpl-outreach`, `simpl_scraping`, `simpl_ops`); LLM work on pydantic-ai, through `simpl_ia`.
- **Shared libraries**: domain logic `simpl_core`, models and async repositories `simpl_orm` (SQLModel on async SQLAlchemy 2 + asyncpg), LLM/vector `simpl_ia`, cost tracking `simpl_tracker` (catalog: `internal-libraries-awareness`).
- **Frontend**: TypeScript (strict mode) and React on the Next.js App Router: `simpl_sales` and `landing-page` on Next 14 / React 18, `simpl_dashboard` and `simpl_console` on Next 16 / React 19; Tailwind, `@supabase/supabase-js`, Vitest, Zod. `simpl_support` is a React component library (`@simpl/support`, built with `tsc`); `simpl-google-extension` is a plain-JS Manifest V3 extension.
- **Data**: Postgres on Supabase. Schema changes are SQL files in each repo's `migrations/` (Alembic only in `simpl_orm`); access through `simpl_orm`, asyncpg, psycopg or the Supabase clients.
- **Infra**: Docker images (docker-compose for local in `simpl_api`, `simpl_flow`, `simpl_scraping`); in prod Google Cloud Run (services via `cloudbuild.yaml`, worker pools, jobs, Prefect flows) and Vercel (Next.js apps); secrets from Doppler.

If a task requires a stack outside this list, stop and flag it to the human before proceeding.

## Engineering principles (universal)

They apply to every piece of code at simpl and sit above style and any single deep skill.

- **Prefer SOLID** wherever it applies. Bias toward small, single-purpose units; depend on abstractions when a second consumer is plausible.
- **No defensive code.** Trust internal callers and framework guarantees. Validate only at system boundaries (HTTP input, external APIs, untrusted IO). Do not add error handling, fallbacks or null checks for cases that cannot happen: they hide bugs and inflate surface area.
- **Errors are loud, not silent.** Raise important exceptions with full traceback and enough context to diagnose. You may catch minor errors, but then you **must** re-raise or emit at least a structured warning (or error) log with the entity id, the operation and the cause, kept somewhere a human can find it later. Never swallow exceptions silently: a `try/except` that ends in `pass` or `return None` is a bug.
- **Search before writing.** Before adding any new function, model, utility, repository, service or integration, check what already exists in this repo *and* across the simpl org: `internal-libraries-awareness` for the catalog, the host's grep/find for the repo. If something similar exists, reuse or extend it. Never duplicate.
- **Fix the cause where it lives; never bend what exists to fit a patch.** Before fixing a bug, find where the wrong value or behavior first comes from and fix it there, once, and say which other users of that code now see the change. Do not hide the symptom downstream with a special case, a fallback, a second path to the same fact or an override. If the fix needs to change the shape of something other code relies on (a shared module's interface, a table or its columns, a status or state machine, an API, a flow other services use), stop before editing and tell the human what changes, who else uses it and the smaller alternative; edit only once they approve. Such a change made without that approval breaks this rule, even if it works.
- **Architecture is for the whole system.** Every architectural choice (new module, service, schema, pipeline) must be **scalable, extensible, flexible**, and aware of compute and DB cost on large data volumes. Greenfield code that ignores how the rest of the org runs is rework waiting to happen.
- **Operations are simple, linear, atomic.** Prefer small operations with one job: they compose, retry and reuse cleanly. Avoid "do everything for this entity" methods that fetch, branch on rules, mutate multiple tables and emit events in one body: they can only be called from one place and are nearly impossible to compose.

## When to open which deep skill (routing table)

**Read the rules before deciding.** Before any non-trivial choice (where to put a service, how to claim work, how to structure a pipeline), open the simpl-standards / simpl-libraries skill that owns the topic; the table lists the main ones. Open the matching skill **before** acting in its territory. A decision usually spans several territories: open all relevant skills before committing to an approach.

| Territory | Deep skill |
|---|---|
| Where code lives (packages, modules, layers), single source of truth, command/query separation, reusability, file size, imports hygiene, dependency direction, API surface, versioning | `architecture-discipline` |
| State machines, status fields, idempotency, DB sessions/transactions/locking, queue-style claims, async/IO discipline, bounded retries/timeouts/concurrency, observability | `state-and-persistence` |
| Deploying or creating anything on Google Cloud (Cloud Run service, worker pool, job, Prefect flow): compute and LLM cost tracking is mandatory; a cost that cannot be recorded is reported on the cost-tracking channel, never a failure | `state-and-persistence` (Observability) + `simpl_tracker` |
| A real-world fact about a ULC (message, inbound, call scheduled/confirmed/held, charge, contract): it writes an `outreach_events` row, the single source for metrics and the ULC history; stage changes are not events | `state-and-persistence` (ULC events) |
| Threading typed data through layers (no re-extracting from rendered output), single-source state resolution, validation layering, DTO/output invariants, failure surfacing vs silent no-op, fixture/PII data | `data-flow-discipline` |
| Writing or reviewing tests | `testing-policy` |
| Anything that could already be an internal simpl library | `internal-libraries-awareness` |
| Reading any web page or feed: scraping, crawling, fetching a URL, following an RSS or news feed. Never write a page reader or call a paid page-reading service in another repo | `simpl_scraping` |
| Python env, dependencies, running tests | `python-environment` |
| Calling a model anywhere (production, local test, script, backfill, eval): through simpl_tracker with process + sub-process; production model keys only in production, `dev` keys locally, ask when one is missing | `state-and-persistence` (Observability) + `simpl_tracker` + `doppler` (Model keys) |
| Creating an agent or changing one's model policy: model targets go on internal routing (*Agent model policies* below) | `simpl_core` (Agent framework) + `simpl_ia` |
| Secrets, `.env`, Doppler, Cloud Run / Vercel / Prefect env | `doppler` |
| Where to run or deploy, GPUs/HPC, picking an LLM or a Google Cloud product, "is it covered by credits" | `cloud-resources` |
| Branches, commits, PRs | `git-workflow` |
| Before writing code that adds a module, removes a name others import, migrates a table or spans repositories (a plan block, `simpl-checks plan`); before every push to a PR, opening one or marking it ready; reading CI's verdict on a PR and its `next` | `change-loop` |

## Agent model policies (internal routing)

Every agent — a ledger agent definition (model policy, prompt, output schema) run by simpl_core's agent framework — serves its models through internal routing: simpl_ia ranks the model's offerings by the estimated cost of that agent's calls and picks the cheapest that passes the target's filters. The policy chooses the model; which provider serves it is the routing table's call, never hard-coded in the target. This covers every agent, existing and new.

- Prefer a canonical-model target (`model: {name: deepseek-v4.1-flash}`, no `provider`): it ranks the model across every provider the active catalog offers it on.
- A target naming `provider: openrouter` sets `routing: internal`; decision targets too. Never leave `routing` unset or `gateway`: OpenRouter then picks the upstream and the price.
- Pinning a target to one provider, or keeping it off internal routing, needs a constraint routing cannot serve: a capability only that provider gives the agent, or a policy line whose deployed simpl_core refuses the field (a seed must load on the core that serves that line — check what it accepts before seeding). State the reason on the target and in the PR. Cost is never such a reason — routing already buys cheapest.
- When you change an agent's policy, move its gateway-routed or unjustified pinned targets to internal routing in the same change, where the line's deployed core accepts them.
- Mechanics (filters, ranking, `require_zdr`, budgets, buckets): `simpl_core` skill → Agent framework; request-level detail in `simpl_ia`.

## Naming

- **Python**: `snake_case` functions/variables, `PascalCase` classes, `SCREAMING_SNAKE` module-level constants.
- **TypeScript**: `camelCase` variables/functions, `PascalCase` types/components, `kebab-case` filenames (`user-profile.tsx`).
- Event names, URLs and DB tables: always `snake_case`.
- No abbreviations unless universally understood (`id`, `url`, `http` ok; `usr`, `cfg` not ok).

## Project structure

Every service/library repo `<repo-name>/` has: `.agent/` (agent-facing docs: `SKILL.md`, `INTERNAL.md`), `src/<repo_name>/` (main package), `tests/` (mirrors the `src/` layout), `docs/` (human-facing docs), `pyproject.toml` or `package.json`, and `README.md`.

## Error handling

- No bare `except:`. Always `except SpecificError as e:`.
- Catching: re-raise or log structured, never swallow (see *Errors are loud* above).
- User-facing errors: return typed error responses, never leak stack traces in prod.
- See `data-flow-discipline` → *Failure surfacing* for the rule on escalating internal failures instead of silent no-ops.

## Imports

- **Python**: absolute imports only, from the package root (`from simpl_tracker.events import ...`); never relative imports across subpackages.
- **TypeScript**: path aliases (`@/components/...`), never deep `../../../`.
- Deeper rules (no re-export shims, imports across components, `TYPE_CHECKING` policy): `architecture-discipline` → *Files, imports and module hygiene*.

## Build verification (TS/JS)

A TS/JS implementation is **not done** until the build succeeds: a failing build is a failing implementation. Before declaring a task complete, the agent MUST run these in any repo whose `package.json` defines them, from the package root the change touches (monorepo: the affected workspace, not just the repo root), with the repo's package manager (`pnpm`, `yarn` or `npm`; don't switch):

- `npm run build`: must exit 0.
- `npm run typecheck` (or `tsc --noEmit` if there is no typecheck script): must exit 0 when the repo is TypeScript.
- `npm run lint`: must exit 0 if the script exists.

- Do not "fix" failures by deleting or silencing checks (`// @ts-ignore`, disabling rules, removing tests). Fix the underlying issue or stop and flag it to the human.
- If a script is missing in a repo where it should exist, flag it instead of silently skipping verification.
- Errors and warnings the build surfaces are part of the implementation; treat them like a failed test.
- Pure-Python repos and repos without `package.json` are unaffected.

## Comments

- Comments explain **why**, not **what**. The code shows what.
- TODO/FIXME must include an author and a ticket reference: `# TODO(alice, #123): extract to helper`.
- No commented-out code in committed diffs. Git has history.

## Never

- Never add a new runtime dependency without asking the human first.
- Never write secrets or API keys in code, even placeholders like `"your-key-here"`.
- Never commit `.env`. Never tell a developer to run `doppler login` (see `doppler`).
- Never bypass existing abstractions (e.g. don't write raw SQL if the repository has an ORM layer).
- Never use `any` / `# type: ignore` without a short comment explaining why.

## When in doubt

Ask before implementing. A 30-second clarification saves a 30-minute revert.
