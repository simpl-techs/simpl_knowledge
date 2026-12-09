# simpl internal libraries catalog

Auto-generated at `2026-12-09T18:49:18.707Z`. Do not edit by hand: every library sync regenerates it, or run `node scripts/ci/generate-catalog.js`.

Each entry summarizes an integration plugin (`*-context`). Install the plugin in Claude Code for the full SKILL. Until then, use this file to decide whether a library fits the current task.

## simpl_agent_sandbox-context

- **Skill**: `simpl_agent_sandbox`
- **Summary**: simpl_agent_sandbox integration guide
- **When to use**: Use this skill whenever the user asks about running agent-written code, or a
  browser on the public web, inside an isolated sandbox (Vercel Sandbox), about
  sandbox providers, or about code that imports `simpl_agent_sandbox`. ALWAYS
  consult it before adding sandbox or VM execution code to another repo. It is
  NOT about `simpl_sandbox`, the local stack that runs simpl repos against a
  local database.
- **Install full context (Claude Code)**: `/plugin install simpl_agent_sandbox-context@simpl`
- **Skill path in cache**: `~/.simpl_knowledge/cache/plugins/simpl_agent_sandbox-context/skills/`

## simpl_api-context

- **Skill**: `simpl_api`
- **Summary**: simpl_api integration guide
- **When to use**: Use this skill whenever the user asks about the simpl FastAPI backend, API routes, customer/admin endpoints, agent endpoints, prompt templates, exports, webhooks, background jobs, or code that calls `simpl_api` service behavior. This is primarily an app/service repo, not a reusable library.
- **Install full context (Claude Code)**: `/plugin install simpl_api-context@simpl`
- **Skill path in cache**: `~/.simpl_knowledge/cache/plugins/simpl_api-context/skills/`

## simpl_core-context

- **Skill**: `simpl_core`
- **Summary**: simpl_core integration guide
- **When to use**: Use this skill whenever the user asks about shared simpl platform domain logic, autopilot services, CRM/email/reports services, Reply Confidence data (the settings table, the authorization resolver and its SQL functions, return to review, the recall, the send-time check, the queued-reply counts, the what-if of a settings change), entity resolution (matching, creating or merging companies and leads: `ResolutionService`, placement, the merge door), or code that imports `simpl_core`. ALWAYS consult
- **Install full context (Claude Code)**: `/plugin install simpl_core-context@simpl`
- **Skill path in cache**: `~/.simpl_knowledge/cache/plugins/simpl_core-context/skills/`

## simpl_flow-context

- **Skill**: `simpl_flow`
- **Summary**: simpl_flow integration guide
- **When to use**: Use this skill whenever the user asks about simpl Prefect flows, lead generation pipelines, job offer/company enrichment, ICP workflows, onboarding/customer-success pipelines, opportunity scoring/matching, or code that imports `simpl_flow`. This is primarily a workflow service repo.
- **Install full context (Claude Code)**: `/plugin install simpl_flow-context@simpl`
- **Skill path in cache**: `~/.simpl_knowledge/cache/plugins/simpl_flow-context/skills/`

## simpl_foundry-context

- **Skill**: `simpl_foundry`
- **Summary**: Model training for simpl: run tracking in Postgres, recipes and dataset snapshots, Batch, Cloud Run and Leonardo jobs, sweeps ranked on a held-out split, and a promotion step that writes a recipe patch and activates nothing.
- **When to use**: Any code that trains a model, logs metrics or artifacts of a training run, declares a recipe or an evaluator, launches a training job or a sweep, or reads run, experiment or evaluation data. Also when adding a new kind of data source for recipes.
- **Required when**: Model training at simpl is recorded through simpl_foundry. No ad hoc run tables, no untracked training jobs.
- **Install full context (Claude Code)**: `/plugin install simpl_foundry-context@simpl`
- **Skill path in cache**: `~/.simpl_knowledge/cache/plugins/simpl_foundry-context/skills/`

## simpl_ia-context

- **Skill**: `simpl_ia`
- **Summary**: simpl_ia integration guide
- **When to use**: Use this skill whenever the user asks about embeddings, reranking, chunking, structured LLM clients, the deprecated Milvus/Qdrant stores, or code that imports `simpl_ia`. Search over simpl's data is not here: it goes through simpl_seek (simpl_core `row_store.query`). ALWAYS consult this skill before adding ad hoc embedding/search/LLM wrappers in simpl repos. Triggers on phrases like "vector search", "embed text", "Milvus", "chunk documents", "structured LLM output", "pydantic-ai agent".
- **Install full context (Claude Code)**: `/plugin install simpl_ia-context@simpl`
- **Skill path in cache**: `~/.simpl_knowledge/cache/plugins/simpl_ia-context/skills/`

## simpl_orm-context

- **Skill**: `simpl_orm`
- **Summary**: simpl_orm integration guide
- **When to use**: Use this skill whenever the user asks about PostgreSQL/Supabase database access, SQLModel models, async repositories, database sessions, pagination, RLS context, or code that imports `simpl_orm`. ALWAYS consult before writing new database access patterns in simpl Python repos.
- **Install full context (Claude Code)**: `/plugin install simpl_orm-context@simpl`
- **Skill path in cache**: `~/.simpl_knowledge/cache/plugins/simpl_orm-context/skills/`

## simpl_outreach-context

- **Skill**: `simpl_outreach`
- **Summary**: simpl_outreach integration guide
- **When to use**: REPLACE ME. The description is the primary trigger — be explicit about
  WHEN to use this skill. Example template:

  Use this skill whenever the user asks to [main use case], [secondary use case],
  or integrate with our internal `simpl_outreach` library. ALWAYS consult this skill
  before writing any code that imports or calls `simpl_outreach` — even when the
  user doesn't mention the library by name. Triggers on phrases like
  "[paraphrase 1]", "[paraphrase 2]", "[paraphrase 3]".
- **Install full context (Claude Code)**: `/plugin install simpl_outreach-context@simpl`
- **Skill path in cache**: `~/.simpl_knowledge/cache/plugins/simpl_outreach-context/skills/`

## simpl_sales-context

- **Skill**: `simpl-sales`
- **Summary**: Next.js 14 sales frontend; tenant-scoped Supabase `sales` schema; never CASCADE-drop views that power API routes.
- **When to use**: Tasks touching SimpL Sales UI, API routes under `app/api/`, Supabase `sales` or `sales_view` objects, or CRM/outreach data models.
- **Required when**: Any migration or SQL that DROPs or replaces objects in `sales` / `sales_view` must follow the no-cascade checklist in this skill before merging.
- **Install full context (Claude Code)**: `/plugin install simpl_sales-context@simpl`
- **Skill path in cache**: `~/.simpl_knowledge/cache/plugins/simpl_sales-context/skills/`

## simpl_support-context

- **Skill**: `simpl_support`
- **Summary**: simpl_support integration guide
- **When to use**: First-party in-app support chat (@simpl/support). Use when wiring customer
  support messaging in simpl_sales, the staff inbox in simpl_dashboard, applying
  the support schema migration, screenshot/context capture, or replacing Intercom.
  Triggers: "support chat", "in-app support", "Intercom replacement", "support inbox".
- **Install full context (Claude Code)**: `/plugin install simpl_support-context@simpl`
- **Skill path in cache**: `~/.simpl_knowledge/cache/plugins/simpl_support-context/skills/`

## simpl_tracker-context

- **Skill**: `simpl_tracker`
- **Summary**: Mandatory cost ledger for every simpl service. Records LLM spend per request, paid data-provider calls and Cloud Run compute in Supabase, reports any untracked cost on its own Discord channel, and ships structured logging and Discord notifications.
- **When to use**: Any code that spends money: a model call (pydantic-ai, OpenAI, OpenRouter, DeepSeek, Cheaper Inference or any other provider), an LLM batch job, a paid enrichment or scraping API, compute on Google Cloud (Cloud Run service, worker pool, job, Prefect flow), or a Vercel sandbox. Also when adding logging with Discord alerts, or when checking recorded costs against a provider's billing export.
- **Required when**: Always. Every cost a simpl service incurs is recorded through simpl_tracker before merging: LLM spend through CostRecordingModel request receipts (attributed by @track_cost or an LLMAccountingScope; batch results through @track_batch_cost), paid data providers through @track_cost, Google Cloud compute through track_instance_lifetime (services, worker pools) or @track_compute (jobs, Prefect flows), and each Vercel sandbox through record_sandbox_usage. No custom cost tables and no untracked paid calls.
- **Install full context (Claude Code)**: `/plugin install simpl_tracker-context@simpl`
- **Skill path in cache**: `~/.simpl_knowledge/cache/plugins/simpl_tracker-context/skills/`
