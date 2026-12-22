---
name: simpl_tracker
description: |
  Every cost at simpl goes through simpl_tracker, always: LLM calls, paid APIs, Cloud Run compute. ALWAYS load it before code that calls a model or a paid API, or deploys to Cloud Run. Load it when the user asks to track cost or spend, add an LLM call or a new provider (OpenAI, OpenRouter, DeepSeek, Cheaper Inference, enrichment or scraping APIs), create or deploy a Cloud Run service, worker pool or job, log with Discord alerts, or reconcile costs against a provider bill, and whenever code imports `simpl_tracker`. Never add ad hoc cost tables, cost wrappers or notification helpers.
summary: |
  Mandatory cost ledger for every simpl service. Records LLM spend per request, paid data-provider calls and Cloud Run compute in Supabase, reports any untracked cost on its own Discord channel, and ships structured logging and Discord notifications.
when_to_use: |
  Any code that spends money: a model call (pydantic-ai, OpenAI, OpenRouter, DeepSeek, Cheaper Inference or any other provider), an LLM batch job, a paid enrichment or scraping API, compute on Google Cloud (Cloud Run service, worker pool, job, Prefect flow), or a Vercel sandbox. Also when adding logging with Discord alerts, or when checking recorded costs against a provider's billing export.
required_when: |
  Always. Every cost a simpl service incurs is recorded through simpl_tracker before merging: LLM spend through CostRecordingModel request receipts (attributed by @track_cost or an LLMAccountingScope; batch results through @track_batch_cost), paid data providers through @track_cost, Google Cloud compute through track_instance_lifetime (services, worker pools) or @track_compute (jobs, Prefect flows), and each Vercel sandbox through record_sandbox_usage. No custom cost tables and no untracked paid calls.
---

# simpl_tracker integration guide

> **Maintained by**: the `simpl_tracker` repo, auto-synced to simpl_knowledge.
> **Source of truth**: `simpl-techs/simpl_tracker/.agent/SKILL.md`

## What this library is

`simpl_tracker` is where simpl records what it spends. Every cost a service incurs goes through it; there is no per-repo alternative:

| Cost | Record it with |
| --- | --- |
| LLM / model calls | `CostRecordingModel` where the model is built, attributed by `@track_cost(service="ai_llm", ...)` or an `LLMAccountingScope` (see *Recording LLM spend* below) |
| LLM batch APIs | `@track_batch_cost(process=...)` on the code that retrieves the results |
| Paid data providers | `@track_cost(service="data_enrichment", ...)` or `@track_cost(service="web_scraping", ...)` with `provider` and `sku` |
| Cloud Run compute | `track_instance_lifetime(process_name=...)` for services and worker pools, `@track_compute(process=...)` for jobs and Prefect flows; with a GPU, add `gpu_type=` and `gpu_count=` |
| Sandbox compute (Vercel Sandbox) | `simpl_tracker.sandbox.record_sandbox_usage(SandboxUsage(...), process_name=...)` once per sandbox, after it stopped |

A cost that fits none of these rows is added to simpl_tracker first, not recorded somewhere else.

It also provides structured logging, Discord notifications, runtime detection and reconciliation against provider billing for simpl Python services.

## Installation

```bash
poetry add "simpl-tracker @ git+https://github.com/simpl-techs/simpl_tracker.git@main"
```

For local development against a sibling checkout:

```bash
poetry add --editable ../simpl_tracker
```

Restore the Git dependency before committing unless the PR intentionally changes dependency wiring.

## Basic usage

```python
from simpl_tracker import configure_from_yaml, LOG, track_cost

configure_from_yaml(supabase_client=existing_client)
LOG.info("Service started", repo="simpl-api", notify=True)

@track_cost(service="ai_llm", process="planner_agent")
def call_ai(prompt: str, user_id: str | None = None):
    return ai_client.run(prompt)
```

## Rules and conventions

- Prefer `configure_from_yaml()` once at process startup. Do not configure tracking inside hot paths.
- Use `LOG` or `get_logger(__name__)` instead of raw `print` or per-module logging setup.
- Logging wrappers: a module that forwards to `LOG` calls `simpl_tracker.ignore_callsite_modules("<its module prefix>")` once, before or after configuration, so `filename` / `func_name` / `lineno` name its caller. An app that builds its own structlog chain must add the same prefix to its `CallsiteParameterAdder(additional_ignores=...)`.
- Use `track_cost`, `track_batch_cost`, and `track_compute` instead of custom cost table writes.
- **Every Google Cloud workload MUST record its compute** (Cloud Run, Vertex AI custom jobs, Compute Engine VMs). Services and worker pools call `track_instance_lifetime(process_name=...)` once at startup and `close()` it on shutdown; jobs and Prefect flows use `@track_compute(process=...)` on the entry point. `infra_tracking.enabled` must be true in `tracker.yaml`. Per-request or per-task sessions on a service or worker pool undercount: Google bills the instance's whole lifetime, idle included.
- The platform is detected, so a flow passes nothing extra when it moves from Cloud Run to a Compute Engine VM: `resource_name` defaults to the detected one. A process on a Compute Engine VM (a flow run in a container on a Container-Optimized OS VM, an always-on worker VM, a Batch job) is known by the product name "Google Compute Engine" in `/sys/class/dmi/id/product_name` and recorded as `compute_engine`; a Vertex AI custom job (known by `CLOUD_ML_PROJECT_ID`) as `vertex_ai`, whose rate includes the Vertex AI management fee. The container must reach the metadata server (`docker run --network host` does): it gives the VM's id, machine type, zone and Spot flag. CPU and memory come from the machine type (`e2-standard-8` = 8 vCPU, 32 GiB; `e2-micro` = its billed 0.25 vCPU and 1 GiB), `service_type` is `job` or `spot_job`, and CPU and memory are priced at the machine family's rate (`infra_compute_pricing.machine_family`; custom types are families of their own, e.g. `e2-custom`). An always-on VM uses `track_instance_lifetime`, a flow run `@track_compute`. Rates: `compute_engine` E2 `job` and `spot_job` in `europe-west3`, `compute_engine` G2 `job`/`spot_job` in `europe-west3` and `europe-west4`, `vertex_ai` E2 `job` in `europe-west3`. These need migration `20261112233000_vm_machine_family_pricing.sql` in the database. Anything else costs 0 and is reported as `compute_tracking.unpriced`: add the rate in a simpl_tracker migration from Google's Cloud Billing Catalog, never guess it. If the metadata server cannot be read the session is not recorded and `compute_tracking.session_failed` is reported; the workload runs either way.
- On Cloud Run, Vertex AI and Compute Engine, `configure_from_yaml()` runs `require_compute_tracking()`: a report on the cost-tracking channel when infra tracking is off or no session opens within 10 minutes. It never stops the process, and the deploy-time check in simpl_knowledge only warns.
- Compute sessions that never close are closed as `timeout` by the DB sweeper and still count in reports. Do not write `infra_compute_session` rows yourself.
- **A workload with a GPU passes `gpu_type` and `gpu_count`** (default 1) to `track_compute` or `track_instance_lifetime`, e.g. `@track_compute(process="training", gpu_type="nvidia-l4")`. The GPU is not detected: without `gpu_type` only CPU and memory are priced. GPU time is priced per GPU-second from `cost_tracking.infra_gpu_pricing` (per resource, region, `service_type` and `gpu_type`) and added to the session's `total_cost_usd`; the row keeps `gpu_type`, `gpu_count` and `gpu_cost_usd`. A GPU with no rate costs 0, the session is still recorded, and the missing rate is reported as `compute_tracking.gpu_unpriced`: add the rate as a row of `infra_gpu_pricing` in a simpl_tracker migration, do not price the GPU yourself. Rates in the table: `nvidia-l4` for Cloud Run jobs in `europe-west4` and for Compute Engine `job` and `spot_job` in `europe-west3` and `europe-west4`. Cloud Run jobs in `europe-west4` also have CPU and memory rates.
- Reports take OpenAI, OpenRouter and DeepSeek from their bills on every provider-day loaded (`src/simpl_tracker/jobs/provider_bill_sync.py`): the difference to the ledger is a `provider_bill_difference` row with no repo or customer, so per-customer cost is what the ledger recorded. A call your code makes without a receipt shows up there, not under your repo. Every cost row is `production` or `development` (ran locally or in CI, or used a dev key: `cost_tracking.provider_account`, from Doppler by `scripts/sync_provider_accounts.py`); `cost_rollup` filters and groups by `environment`, and by `upstream_tag` (the gateway endpoint that served a call, `''` for none) and `cost_source` (`provider`, `pricing`, `unpriced`; `NULL` for infrastructure and provider-bill rows) too.
- Reports take Google Cloud from its bill, not from sessions, on every day the billing export is loaded (`src/simpl_tracker/jobs/gcp_billing_sync.py`, every 10 hours). Sessions still matter: they split each billed resource across repos, processes and customers, and a resource with none is reported as unattributed. A session's `service_name` must be the name the bill gives the resource: the Cloud Run service, job or worker pool (auto-detected), or for `resource_name="compute_engine"` (a Batch job's VM) the VM's `projects/<project number>/instances/<name>`, which simpl_tracker reads from the metadata server; if it cannot, the session is recorded without it, a warning is logged and the VM's bill stays unattributed. A `vertex_ai` session has no `service_name` yet (the bill's name for a custom job is not known until one is billed), so Vertex AI's billed cost is reported but not split to repos and processes.
- Notification failures must remain fail-safe; they should log but not block the workload.
- Discord webhooks are raw URLs from env (`DISCORD_ERROR_WEBHOOK_URL`, `DISCORD_WARNING_WEBHOOK_URL`, `DISCORD_SUCCESS_WEBHOOK_URL`), interpolated in `tracker.yaml`. Do not load Prefect `DiscordWebhook` blocks. Cost-tracking gaps go to their own channel through `DISCORD_COST_TRACKING_WEBHOOK_URL`, read directly from the environment (not from `tracker.yaml`).
- Notify API version 3 (`simpl_tracker.logging.NOTIFY_API_VERSION`). Every level method takes `notify: bool | "info" | "warning" | "error"` (default `NOTIFY_DEFAULT`), `error: BaseException | str | None`, `notify_fingerprint` and `notify_entities`. `True` maps the level to its channel; a string picks the channel; `False` always silences. An exception `error=` reaches every channel with its traceback. Every level method and `notify_*` helper returns a `bool`: `True` when the alert was accepted (queued, or delivered with `async_delivery` off) or skipped only because report-once found its exception already announced on that channel or a higher one; `False` when no channel applies, the silent marker applies, there is no notifier, notifications are suppressed, the service is disabled or closed, or `send` refused or raised. Accepted is not delivered.
- Exceptions notify by default: with `notifications.default_notify: exceptions` (the default), a `warning` / `error` / `exception` call carrying an exception object (`error=exc`, or the active one in `exception()`) posts to #warning with no `notify=`. `notifications.default_notify: off` or env `SIMPL_TRACKER_DEFAULT_NOTIFY=off` (env wins) turns it off. **Upgrade impact:** bumping to 0.5.0 makes every existing `LOG.exception` / `error=exc` call post to #warning, so add `notify=False` where a failure is expected, mark the exception class `__simpl_notify__ = False`, or set `default_notify: off`.
- The notification context merges bound `structlog.contextvars`, `bind()` values and the call's kwargs, with `extra={...}` flattened.
- Report once: the logger skips a notify for an exception object already announced on any channel, or raised `from` one that was (the explicit `__cause__` chain, up to 10 links). `__context__` is never followed, so an exception raised while an announced one is being handled still posts. An exception group counts as announced when the group was, or when every exception in it was (each by the same rules, nested groups included). Only an explicit higher string channel (`notify="error"` after a warning) posts it again; `notify=True` and the `notify_*` helpers never do. Only the exception passed is marked, and an accepted alert that is never delivered releases its mark again (a mark a higher channel set meanwhile stays). Boundary alerts need no check: `LOG.notify_error(msg, error=exc)` posts nothing for an exception the framework already announced, or for `AppError(...)` raised `from` it. `simpl_tracker.notifications.was_notified(exc)` reports the mark along the same chain.
- Silencing expected exceptions: an exception whose class or instance sets `__simpl_notify__ = False` is logged, but the default policy, `notify=True` and the `notify_*` helpers never notify it. The same holds when a marked exception is the `__cause__` of the logged one, never its `__context__`. An explicit string channel (`notify="warning"` / `"error"`) still posts. A non-empty exception group whose exceptions are all silent (nested groups included) is silent too. The tracker only reads the attribute, so a library sets it on its own base class without importing simpl_tracker.
- Delivery is asynchronous: `send()` queues and a daemon thread posts. Exit flushes for up to 5 s; call `simpl_tracker.flush_notifications()` before `os._exit`. In tests, use `NotificationConfig(async_delivery=False)` or `service.flush()`. An accepted alert that still fails (the backend reports failure after its own retries, delivery raises, it is dropped from a full queue, a deferred alert's claim never resolves or the deferred list overflows, or its message keeps disappearing) is not retried: its report-once mark is released, it is logged at ERROR on the stdlib `simpl_tracker` logger (level, message, error type, fingerprint, reason; never the webhook URL), it is counted in `notifier_status().failed_deliveries`, and every undelivered listener is called. `flush()` means processed, not delivered, and never waits for deferred alerts.
- Undelivered listeners: `simpl_tracker.add_undelivered_listener(callback)` / `remove_undelivered_listener(callback)`, also exported from `simpl_tracker.notifications`. Registration is process-wide, idempotent and independent of the notifier. `callback(context)` runs once per lost alert, with a read-only mapping of that alert's notification context (top-level kwargs such as `root_node_run_id` included), on the thread that settles it and with notifications suppressed. Each item folded into a failed batch edit fires on its own; delivered, accepted-pending and still-deferred alerts never fire. A raising listener is logged at WARNING and the others still run. Use it to drop state that assumed the alert arrived.
- A wrapper that replaces `NotificationService.send` must accept and forward `fingerprint=` and `entities=` keywords. Otherwise the tracker drops them for that wrapper and alerts fall back to the default fingerprint.
- Dedup edits the first message while a fingerprint keeps recurring within the window, posts a fresh message at 100 and 1000 occurrences, and escalates a warning still recurring after an hour to the error channel once. It is in-process by default.
- Supplying a DedupStore (shared dedup for short-lived processes): pass `configure_from_yaml(dedup_store=store)` / `configure_from_block(name, dedup_store=store)`, or call `simpl_tracker.install_dedup_store(store)` after configuration. It swaps the store on the notifier already installed, returns False when there is none, and is safe while alerts are queued. A store implements `hit` / `record_post` / `forget(fingerprint, *, message_id=None)`, plus optional `release` and `recheck`, and reuses `simpl_tracker.notifications.dedup_action`. A store shared across processes claims delivery atomically when it decides `post` / `repost` / `escalate`; while the claim is live it answers other processes `"pending"` (no message exists yet; `DedupHit.claim_expires_at` set) or `"edit"` (one does), `record_post` completes the claim, and `release(fingerprint)` or expiry frees it. The service calls `release` after a post the store authorised was not sent or raised. With async delivery and a store that defines `recheck(fingerprint, *, level, service_name, entities, now)`, a `"pending"` alert is deferred unsettled (its mark stays live) and its fingerprint rechecked at `min(claim_expires_at, now + 15 s)`, never sooner than 1 s. `recheck` never counts the occurrence again and answers `"edit"` (a message exists: every deferred alert is delivered, plus one best-effort count edit), `"pending"` (a live claim elsewhere, with `claim_expires_at`), or `"post"` (claimed for this process, a missing or expired row restarting at count 1: one post settles them all); never `"repost"` / `"escalate"`. Deferred for more than 600 s, or evicted past 1024 waiting alerts (oldest first), they end undelivered; close and exit settle what is left as delivered with one WARNING. Synchronously, or without `recheck`, `"pending"` is accepted as before. After a Discord 404 the service calls `forget(fingerprint, message_id=<the message it edited>)`, so a newer message or a claim is kept (a `forget` without the keyword is called without it), rereads with `recheck` (or `hit`) and follows the answer, for at most 2 rounds per alert. `release` and `recheck` are read with `getattr`, so stores without them still install. A wrapper around the notifier must delegate attribute access to the `NotificationService` or define `set_dedup_store(store)` that forwards to it. Read the installed notifier with `simpl_tracker.current_notifier()` (returned as installed, possibly a wrapper, or `None`; read-only), never `simpl_tracker.logging._GLOBAL_NOTIFIER`. Its read-only `config` gives `dedup_enabled`, `dedup_window_seconds`, `repost_thresholds`, `escalate_after_seconds` and `service_name` for sizing a shared store.
- Assert wiring at boot with `simpl_tracker.notifier_status().configured`; its `failed_deliveries` counts accepted alerts that were never delivered, and `deferred` the alerts waiting right now on another process's delivery claim. Set `notifications.strict: true` (or `SIMPL_TRACKER_STRICT_NOTIFICATIONS=1`) to raise `NotificationConfigError` on dead webhook config.

- For request accounting, use `simpl_tracker.llm_model.CostRecordingModel` and
  `simpl_tracker.llm_accounting.LLMAccountingScope`. Since 0.6.0
  `request_accounting` is on by default; only `SIMPL_REQUEST_ACCOUNTING=false`
  switches it off. See the README contract.
- Since 0.6.0 every POST to a billable provider endpoint is also seen at the httpx
  boundary (`simpl_tracker.transport`, installed on import). Since 0.8.2 that covers
  httpx2 too: openai >= 3 builds its default clients on httpx2, so before 0.8.2 an
  OpenAI SDK client made without an `http_client` (e.g. simpl_ia's Nebius embedder)
  left no receipt. A request no
  `CostRecordingModel` wrapped is still recorded (`capture='transport'`, process
  named by the scope or `unwrapped:<caller>`), and logs
  `llm_accounting.unwrapped_call` once per call site: wrap it for attribution. A
  request whose caller timed out or was cancelled keeps running in the background
  and is recorded with its real usage as outcome `abandoned`; the caller still gets
  its own timeout. Self-hosted endpoints go in `cost_tracking.llm_hosts`
  (`{host: provider}`). `SIMPL_TRANSPORT_ACCOUNTING=false` switches it off.
- `CostEntry.cost_usd` and `TrackingResult.cost_usd` may be `None` for unknown LLM
  prices. Never replace unknown amounts with a fabricated zero.
- Drain `simpl_tracker.llm_accounting.drain_llm_receipts()` during graceful shutdown.
- Request receipts bypass legacy required-ID skipping; missing attribution is
  retained. Their delivery is idempotent and suppresses enclosing run totals.

## Common pitfalls

- Do not use the older `Tracker.from_env()` event-tracker API wording; this repo exposes cost/logging/tracing helpers.
- A missing webhook URL mutes that notification level and must never raise. If notifications are enabled and no URL resolved at all, startup logs an error (strict mode raises).
- `*_webhook_block_name` keys are dead since 0.4.0; they log an error naming the `*_webhook_url` replacement.
- A test that asserts on a backend right after a notify must set `async_delivery=False` or call `flush()` first.
- Do not require `user_id` or `ulc_id` unless the repo config explicitly does so.

## Testing

```bash
conda activate simpl_tracker
poetry install
poetry run pytest
poetry run ruff check .
```

Tests marked `real_api` require real provider keys and should not be run by default.

## Recording LLM spend: the same four things in every repo

Do not invent a per-repo arrangement. Every service records LLM spend the same
way, and everything it needs is exported from `simpl_tracker` directly:

1. **`tracker.yaml`** with `cost_tracking` enabled. `request_accounting` defaults to
   true since 0.6.0, and `configure_from_yaml` runs the startup guard itself.
2. **Wrap the model where it is built**, at the one place the service constructs
   a pydantic-ai model:

   ```python
   from simpl_tracker import CostRecordingModel

   model = CostRecordingModel(
       OpenAIChatModel(name, provider=provider),
       provider=billing_provider,   # the account billed, from the host that answers
       api_key=api_key, base_url=base_url,
   )
   ```

3. **Attribution.** `@track_cost(service="ai_llm", process=...)` already opens an
   `LLMAccountingScope`, so a decorated call site needs nothing further — and the
   receipt suppresses the decorator's run-level row, so the charge is never
   counted twice. A service without those decorators opens the scope itself,
   around the agent run.
4. **Drain.** `drain_llm_receipts()` at shutdown; it also waits for abandoned
   requests still finishing. `require_request_accounting("<service>")` still
   works, but `configure_from_yaml` already calls it for the configured repo.

A call site that forgets step 2 is no longer lost: the transport records it and
names it `unwrapped:<caller>`. Step 2 is what gives it a process name and a
pre-dispatch intent tied to the model call.

**A process that loaded no tracker config still records its LLM spend.** Scripts,
notebooks, backfills and flows run on a laptop often skip step 1. Their first paid
request installs a tracker built from `SUPABASE_URL` and
`SUPABASE_SERVICE_ROLE_KEY` (`configure_fallback_tracker`): LLM receipts only, no
compute (a laptop is not billed), repo name from a discoverable `tracker.yaml`,
else the Doppler project without its `simpl_` prefix. It is never built inside a
pytest run or when `SIMPL_REQUEST_ACCOUNTING` is off. Without those credentials the
request is reported as `llm_accounting.untracked_process`, as before.

**Every receipt says where it ran, and a local one who ran it.** `record_llm_receipt`
adds `runtime` to the receipt context: `cloud_run`, `github_actions`, `prefect` or
`local`. A `local` receipt also gets `run_by`, the person (`SIMPL_RUN_BY` when set,
else git `user.name`, else the OS account's full name) and `run_host`, the machine.
Context the caller passes wins. Production model keys run only in production: a
local run uses the `dev` keys (simpl_knowledge `doppler`, "Model keys"), and names
its own process (`backfill_...`, `eval_...`), never the production flow it imitates.

**A failed call is its receipt.** When a `@track_cost(service="ai_llm")` call
raises after its request left a receipt (outcome `failed`), the decorator writes no
error event: without `provider=` that event used to land as `ai_llm/unknown` on the
cost-tracking channel for every failure.

**Code that writes a run total after `agent.run`** (a direct `track_llm_call` from
a result, outside `@track_cost`) must total only
`simpl_tracker.unrecorded_responses(result)`: since 0.6.0 every request to a known
provider already has its own receipt, and totalling the whole run counts it twice.
To attribute those receipts, run the agent inside an `LLMAccountingScope`.

`billing_provider` is decided by the host that answers, never by the label in a
config: a provider entry called "openai" pointed at a gateway bills the gateway.

**A router names the attempt each request is made for.** Open
`simpl_tracker.attempt_scope(routing_attempt_id=..., upstream_tag=...)` around one
attempt's request or stream (`simpl_ia` does, per attempt; a caller that may run against
an older simpl_tracker feature-detects it with `getattr`). Every receipt built inside
(`CostRecordingModel`, the transport, an abandoned SDK retry, `transcribe_audio`)
carries `routing_attempt_id` and `upstream_tag`, the gateway endpoint the attempt is
pinned to as the price book tags it (OpenRouter's `deepinfra/fp8`; `None`, or `""`, when
the gateway chooses). A receipt built outside carries neither; an inner scope replaces an
outer one until it closes, and the scope follows the task like any ContextVar.
`current_attempt()` returns the open one as an `AttemptContext(routing_attempt_id,
upstream_tag)`, or `None`. The ledger stores both, and the context's `agent_run_id`, as
indexed columns of `llm_request_receipt` (`NULL` when not a UUID), and prices a call
without a billed amount at its tag's rows (see *OpenRouter's price book* below). Use a
UUID string for `routing_attempt_id`: anything else is kept in the payload but not in
the column.

**Every cost entry names the run it was recorded in.** `service_cost_entry` keeps
`pipeline_run_id` (text) and `node_run_id` (uuid) as indexed columns, and `agent_run_id`,
`node_run_id` and `pipeline_run_id` at the top of `metadata`. Every recorder takes them
from the open `LLMAccountingScope` (simpl_core's agent framework opens one per node run)
unless the call names them: model receipts, `track_llm_call`, `track_data_provider` and
`track_web_scraping` (so `@track_cost`, `@track_batch_cost` and `track_custom(...).record`
too; each takes `agent_run_id=`, `node_run_id=`, `pipeline_run_id=`),
`record_assemblyai_transcript` (`AssemblyAIRequest` fields of those names),
`record_recall_bot` (keyword arguments of those names) and `record_sandbox_usage`. An id
passed to the call wins, then one already at the top of the call's `metadata`, then the
scope's. A `node_run_id` that is not a UUID is stored `NULL` in the column and kept in
`metadata`; the entry still lands. A transcript keeps the run its row first named. Spend
recorded outside every run has both columns `NULL`. A service may run this simpl_tracker
before the routing migration (`20261117120000_routing_cost_tracking.sql`, see
*OpenRouter's price book* below) is applied: an insert the ledger refuses for a column it lacks
(PostgREST `PGRST204`, Postgres `42703`) is retried once without the two columns, so the
entry lands with its ids only in `metadata`; an entry that still fails is not recorded
and is reported (`cost_tracking.insert_failed`). The migration's step
`cost_entry_run_ids` adds the columns and steps `cost_entry_pipeline_run_index` and
`cost_entry_node_run_index` build their indexes `CONCURRENTLY`.
`scripts/backfill_cost_entry_run_ids.py [--pages 200] [--from-page 0] [--pause 0.5]
[--apply]` fills both columns on older entries from their `metadata`, a range of heap
pages per call in physical order, pausing between calls and halving a batch that hits
the statement timeout (dry run by default). simpl_tracker never reads agent-framework tables:
pipeline, node and agent names are read through the ids by simpl_core.

**Audio transcription is not covered by the transport.** It records chat,
completions, responses and embeddings only; a transcription sends its model in a
multipart form, so an SDK `audio.transcriptions.create` call is billed with no
receipt. Use `simpl_tracker.clients.openai_audio.transcribe_audio(api_key=..., body=...,
filename=..., mime=..., client=httpx.AsyncClient())` inside an `LLMAccountingScope`:
one attempt (`gpt-4o-mini-transcribe`), intent before dispatch, usage from the
response, the audio/text token split kept in `context.audio_usage`.

**Untracked cost is reported, never refused.** No request is refused, no service
refuses to start and no run fails because a cost is not recorded. Every gap goes to
the cost-tracking Discord channel through `simpl_tracker.report_tracking_gap(event,
message, fingerprint=...)`, which reads `DISCORD_COST_TRACKING_WEBHOOK_URL` on each
call (falling back to #error when it is unset), works without a `notifications`
section in `tracker.yaml`, deduplicates by fingerprint and never raises.
Reported there: a missing or disabled tracker and receipts switched off
(`require_request_accounting` / `reassert_request_accounting` now return False and
report), missing Supabase credentials, paid requests in a process with no tracker
and no Supabase credentials,
receipts lost or still undelivered at shutdown, a backed-up receipt queue, compute
sessions that fail or never open on Cloud Run, and cost entries skipped or not
inserted. The scheduled cost jobs (`reconciliation_alert.py`,
`cheaper_inference_costs.py --apply`, `provider_spend.py --apply`) post their problems
there too and always exit 0.
Silence means recorded. Use `report_tracking_gap` for any new "cost not recorded"
path; never raise, exit non-zero or fail a job for it.

**A request is never held up by its receipt.** The intent before dispatch gets one
attempt of at most 2 s (`PRE_DISPATCH_DEADLINE_S`); if it fails the request is made
and `llm_accounting.dispatched_unrecorded` logged as a warning, not alerted: nothing is
lost yet, because the completion receipt alone records the charge, and a completion
that cannot land either is reported as `llm_accounting.reconciliation_required`. After the response, synchronous clients
write the receipt on a background thread; `flush_sync_receipts()` waits for them and
`drain_llm_receipts()` includes them. `cost_tracking.block_when_unrecordable` is
still accepted in `tracker.yaml` and has no effect.

## Reconciling the ledger against provider billing

`simpl_tracker.reconciliation` classifies ledger rows against a provider's own export:
`aligned`, `missing_in_ledger`, `missing_at_provider`, `amount_differs`, and the
unrecorded amount per group. It is pure and has no dependencies beyond the standard
library; the exports, database and arguments live in `scripts/reconcile_providers.py`:

```bash
doppler run -- python scripts/reconcile_providers.py \
    --openrouter ~/Downloads/openrouter.csv --deepseek ~/Downloads/deepseek.zip \
    --from 2026-08-20 --to 2026-09-18 --out report.json
```

The script is read-only and needs `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.
OpenRouter matches per request, on the `generation_id` the tracker stores in
`external_request_id`. DeepSeek publishes daily totals and bills on Europe/Rome days,
so the ledger is bucketed into Rome days and compared on tokens as well as cost —
tokens are what separate a wrong rate from a request that never reached the ledger.

A number that agrees on cost but not on tokens is not reconciled. Report the
difference; do not append an export to the ledger to close it.

### OpenRouter and DeepSeek: measured every hour from the account's spend

Neither offers that export over an API, but both report the account's spend:
OpenRouter's `/api/v1/credits` the cumulative usage, DeepSeek's `/user/balance` the
balance left, each for the whole account. `src/simpl_tracker/jobs/provider_spend.py`
(every 10 hours in simpl_flow's `cost_tracking_flow` on Prefect; dry run by default, `--apply`
writes, always exits 0 and reports problems through `report_tracking_gap`) stores a
snapshot of each in `provider_spend_snapshot`, then compares the last day of
snapshots with the ledger over the same intervals (`ledger_spend_between`) and stores
the result in `provider_reconciliation`, which `reconciliation_alert.py` watches. An
interval with a DeepSeek top-up is left out of both sides. It says how much the
ledger misses, net; `reconcile_providers.py` with an export says which requests.

```bash
doppler run --config dev -- python -m simpl_tracker.jobs.provider_spend [--apply]
```

It needs `OPENROUTER_MANAGEMENT_KEY` (OpenRouter answers `/api/v1/credits` with 403 to an
inference key, unless an admin of the organization created it), `DEEPSEEK_API_KEY`, `SUPABASE_URL`,
`SUPABASE_SERVICE_ROLE_KEY` and migration `20261013170100_provider_spend_snapshots`;
the logic is in `simpl_tracker.provider_spend`.

### Google Cloud: loaded from the billing export every 10 hours

`src/simpl_tracker/jobs/gcp_billing_sync.py` (every 10 hours in simpl_flow's `cost_tracking_flow` on Prefect;
dry run by default, `--apply` writes, always exits 0 and reports problems through
`report_tracking_gap`) reads the last four complete UTC days of the BigQuery billing
export and loads each with `cost_tracking.load_gcp_billing_day`: the day in
`gcp_billing_cost` (EUR before and after credits, tax excluded, USD at the ECB rate),
the cost before credits split across the sessions that ran on each resource in
`gcp_cost_allocation` (repos, customers and the rollup carry what Google was used for;
what credits covered is only in `gcp_credit_coverage`), and the day's rollup brought
up to date: its infrastructure cost refolded on a day the rollup has counted, the day
counted in full otherwise. A reload of the bill the day already holds, with the same
allocation (`gcp_billing_day_allocation(day)` against the stored one), writes only its
export time and when it was checked. `compute_cost_daily(from, to)` is the one source of compute cost per day,
provider and repo; `run_daily_aggregation`, `infra_cost_daily` and
`infra_cost_by_provider` read it.

Each day's credits per service and credit go to `cost_tracking.load_gcp_billing_credits`
(`gcp_billing_credit`); a day whose credits do not add up to its bill lines' credits is
reported. `gcp_credit_coverage(from, to)` gives per service the cost before credits,
what startup-program credits (`PROMOTION`) and other credits covered, and what was
billed: the cost page reads it. `gcp_credit_totals_usd(from, to)` gives the same window
in USD at each bill line's rate (cost before credits, credits, billed), so infrastructure
in USD minus its credits is what was paid. `gcp_resource_credits(from, to)` is `gcp_cost_by_resource`
plus each row's credits and billed amount in EUR (the resource-day's credit share). Credit balance and expiry are not in the export.

```bash
doppler run --config dev -- python -m simpl_tracker.jobs.gcp_billing_sync [--since 2026-07-01] [--apply]
```

It needs `GCP_BILLING_SERVICE_ACCOUNT_JSON_INLINE` (else Application Default
Credentials) and, with `--apply`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and
migrations `20261016163000_gcp_billing_cost` and `20261026120000_gcp_billing_credit`;
the logic is in `simpl_tracker.gcp_billing`
and `simpl_tracker.ecb`.

### OpenRouter streams cancelled before their answer

OpenRouter bills a stream its caller cancels for what was generated until then; a
reasoning model can generate for minutes before the client reads a single chunk, so the
receipt (`interrupted`, `unpriced`) has no body id and no amount. Since 0.8.7 it is named
by the `x-generation-id` header OpenRouter sends with the status line, and
`src/simpl_tracker/jobs/openrouter_costs.py settle --apply` (every 10 hours, just before
`provider_spend`, in simpl_flow's `cost_tracking_flow` on Prefect) asks `GET /api/v1/generation?id=` what each such generation was
billed and settles it through `settle_llm_receipts`. Services pick this up when they
relock simpl-tracker. Logic: `simpl_tracker.openrouter`.

### Answers without a price

An answer whose model has no rate in `provider_pricing` is recorded with its tokens and
no amount (`state = 'unpriced'`), and its cost is in no total. On 2026-10-13 that was
$765 of OpenAI `gpt-6-sol`/`gpt-6-luna` over three weeks, because the models were
priced only under `cheaper_inference`. `cost_tracking.unpriced_llm_answers` lists them
per model, `reconciliation_alert.py` alerts on every row, and pg_cron runs
`reprice_unpriced_llm_receipts` hourly: add the model's rates (every token kind it
bills, cache writes included) and its history is priced within the hour. When a
service moves a model to a new provider, add the rates under that provider in the
same change.

### Cheaper Inference: priced from its catalog, settled from its export

Cheaper Inference sends no amount on its answers and sets its price per request, so its
calls are costed twice by `src/simpl_tracker/jobs/cheaper_inference_costs.py` (dry run by default,
`--apply` writes; always exits 0: with `--apply`, an unreadable export row, a bill that
fails to settle, missing credentials or a crashed run go to the cost-tracking channel
through `report_tracking_gap`, and a dry run only prints them):

```bash
doppler run --config dev -- python -m simpl_tracker.jobs.cheaper_inference_costs pricing [--accept-jumps] --apply
doppler run --config dev -- python -m simpl_tracker.jobs.cheaper_inference_costs settle --apply
doppler run --config dev -- python -m simpl_tracker.jobs.cheaper_inference_costs settle --since 2026-09-01 --apply
```

`pricing` syncs the gateway's ZDR catalog into `provider_pricing` (`source =
'sync:cheaper_inference'`, `source_version` the model's catalog `pricing_version` when it
lists one): calls are estimated at those rates when recorded. The first sync opens every
price from 2026-09-01, so calls recorded before it are estimated too; a moved price opens
from the day of the sync and keeps the model's other pricing tiers. A price jump is held
back until it is accepted (see *Price rows* below); `--accept-jumps` accepts every one.

`settle` brings the ledger to what the usage export says each request was billed, as
OpenRouter's answers carry their amount: a receipt takes the billed amount, matched on
the `x-ci-request-id` it carries as `external_request_id`, and a billed request no
receipt names gets an export row at that amount (`metadata.backfill`), which the
receipt replaces if it lands later. The window runs from the start of `--since` (two
days ago by default; an early date backfills) to 30 minutes ago. Each applied run then
reconciles the window per request, like OpenRouter's, without the export rows, and
stores it in `provider_reconciliation`, which `reconciliation_alert.py` watches.
simpl_flow's `cost_tracking_flow` on Prefect runs `settle --apply` and `pricing --apply` every 10 hours;
nothing else needs to schedule them.

Every recorder names a Cheaper Inference request by `x-ci-request-id`: the transport
for unwrapped and abandoned requests, and `CostRecordingModel` through the transport,
whatever the client reports as the response id. The logic is in
`simpl_tracker.cheaper_inference` (`plan_pricing`, `apply_pricing`, `read_bills`,
`apply_settlement`, `reconcile`) for a scheduled job to call; its price sync is built on
`simpl_tracker.pricing`. Both commands need
`CHEAPER_INFERENCE_API_KEY` (`usage:read` scope for `settle`), `SUPABASE_URL` and
`SUPABASE_SERVICE_ROLE_KEY`; `settle` needs migration
`20260923190000_cheaper_inference_settlement`.

### OpenRouter's price book: what each upstream charges

OpenRouter serves a model through several upstreams, each an endpoint with its own tag
(`deepinfra/fp8`, `together`) and its own per-token prices. The price book keeps those
prices in `provider_pricing` under provider `openrouter`, one row set per endpoint tag
(`upstream_tag` = the tag), per 1M tokens like every synced rate, with `source =
'sync:openrouter'` and the sync's UTC date as `source_version`. Routing reads them.
The rows are keyed by the slug a request asks for, which an answer may not repeat (a
dated snapshot id). OpenRouter's answers carry their billed amount; a call without one
(a stream cancelled before its usage) whose receipt names a tag is priced, every
component from one set of rows, never a mix, from the first that has a row open on the
call's date:

1. the receipt's `requested_model` under its tag;
2. the receipt's `model` (the id the answer named) under its tag;
3. the receipt's `model`'s model-level rows (`upstream_tag = ''`), as for a call
   without a tag.

`cost_tracking.priced_model` picks the model and `cost_tracking.priced_upstream_tag` the
tag; `quote_llm_cost(..., p_upstream_tag)` and `calculate_llm_cost` (new last argument
`p_upstream_tag`) apply steps 2 and 3 for the model they are given, and
`materialize_llm_receipt` and `reprice_model_entries` (from an entry's
`metadata.requested_model`) give them `priced_model`'s. `reprice_unpriced_llm_receipts`
and `v_models_missing_pricing` count a call as priced when any of the three has a row.
`get_unit_cost` still matches its `p_upstream_tag` (default `''`) exactly.

```bash
doppler run --config dev -- python -m simpl_tracker.jobs.openrouter_costs pricing [--model z-ai/glm-5.2 ...] [--accept-jumps] [--apply]
```

`pricing` reads `GET /api/v1/models/{model}/endpoints` (no key needed; `OPENROUTER_API_KEY`
is sent when set) for every OpenRouter model with an open price row, every model the
ledger saw requested in the last 30 days (`cost_tracking.llm_models_requested`: the
rollup's recorded model for the days it has counted, the ledger's requested model for the
days still to count) and every
`--model`. The prompt, cache read, cache write and completion prices become
`input_tokens/none`, `input_tokens/read`, `input_tokens/write` and `output_tokens/none`,
each only when listed and parsable. A changed tag opens from the day of the sync and
closes only that tag's rows (`replace_model_pricing(..., p_upstream_tag)`); an unchanged
one is not rewritten. A model whose endpoints cannot be read keeps its last prices and is
reported through `report_tracking_gap` (with `--apply`); a model OpenRouter does not list
and that has no upstream price is only printed. It also keeps each model's list price, the `pricing` OpenRouter's catalogue shows for it
(`GET /api/v1/models`, read once per run), as the model's model-level rows (`upstream_tag =
''`), under the same source, version and price jump hold. They price a call with no tag or a
tag without rows: a script or service that calls OpenRouter without the router. A
model-level price entered by hand is replaced when the list price differs; a model the
catalogue does not list keeps its model-level rows, and when the catalogue cannot be read
every model keeps them and is reported as not read. A price jump, a new endpoint or component priced at 0
included, is held back until it is accepted (see *Price rows* below). Dry run by default,
always exits 0. It needs `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and the routing
migration, applied before deploying 0.8.31 (every price sync writes `source`; with
`--apply`, both pricing jobs and the price calibration job call `sight_price_holds`,
`price_hold_calibration`, `refuse_price_hold` and `accept_price_hold`).

**The routing migration.** `migrations/20261117120000_routing_cost_tracking.sql` holds
every schema change of the routing and cost work in 16 steps, each headed
`-- Step N. <name>:` (`price_book_upstream_tag`, `receipt_routing_columns`,
`receipt_agent_run_index`, `receipt_routing_attempt_index`, `price_row_sources`,
`cost_entry_upstream_tag`, `cost_aggregate_tag_and_source`, `cost_aggregate_dedup_build`,
`cost_aggregate_dedup_swap`, `price_calls_by_upstream_tag`, `cost_entry_run_ids`,
`cost_entry_pipeline_run_index`, `cost_entry_node_run_index`, `failure_estimates`,
`routing_prices_at_call_tier`, `price_holds`). Apply it with
`psql -X -v ON_ERROR_STOP=1 -d <database> -f migrations/20261117120000_routing_cost_tracking.sql`,
never through the SQL editor or `execute_sql`: five steps build an index `CONCURRENTLY`,
which cannot run inside a transaction block, and the file uses psql's `\gset`, `\if` and
`\gexec`. Every other step is its own short transaction (`BEGIN;` ... `COMMIT;`, with
`SET LOCAL lock_timeout` where it locks a hot table). After a failure, run the whole file
again from the top: every step can be applied again (created when missing, replaced, an
INVALID index dropped and built again, a definition a later step replaces skipped once
that step has run).

`migrations/20261125120000_price_hold_calibration_speed.sql` is applied after it the same
way, and again after any later run of it (step `price_holds` creates
`price_hold_calibration` with the body this file replaces): it builds
`llm_receipt_unpriced_requests` `CONCURRENTLY` on `llm_request_receipt (provider,
created_at) WHERE state = 'unpriced' AND external_request_id IS NOT NULL`, the read of
`openrouter_costs settle`, and makes `price_hold_calibration` (same arguments and result)
read only the billed calls its open holds can match. Its `_rollback.sql` undoes both.

`migrations/20261126150000_cost_jobs_within_the_statement_timeout.sql` (one
transaction, `psql -X -v ON_ERROR_STOP=1 -f`) is applied after it, and again after any
later run of it or of `20261016163000_gcp_billing_cost.sql` (they create
`quote_price_calibration` and `load_gcp_billing_day` with the bodies this file
replaces). Same arguments and results: `quote_price_calibration` reads the rates once per
model, tag and pricing tier instead of quoting each call through `quote_llm_cost`, and
`load_gcp_billing_day` refolds only the infrastructure cost of a day the rollup has
counted instead of recounting its ledger. Its `_rollback.sql` puts both bodies back.

`migrations/20261126170000_gcp_reload_of_an_unchanged_bill_writes_nothing.sql` (one
transaction, the same way) is applied after `20261126150000`, and again after any later
run of `20261016163000_gcp_billing_cost.sql` or `20261107120000_gcp_cost_before_credits.sql`.
It adds `gcp_billing_day_allocation(day)`, the allocation `allocate_gcp_billing_day`
stores, as a read, and makes `load_gcp_billing_day` (same arguments and result) skip the
rewrite of a reload that would change nothing. Its `_rollback.sql` puts back both
functions as before and drops the read.

`migrations/20261214150000_cost_jobs_past_the_request_timeout.sql` (one transaction, the
same way) is applied after `20261126170000`, and again after any later run of it, of
`20261126150000` or of `20261117120000_routing_cost_tracking.sql`. Same arguments and
results: `billed_llm_calls` reads the day's billed calls from their ledger rows instead of
each receipt, and `calibrate_llm_prices`, `quote_price_calibration` and
`load_gcp_billing_day` carry `SET statement_timeout = '60s'`, which PostgREST applies to
the request that calls them, so the cost flow's calibration and Google bill load are no
longer cancelled at 8 s. Its `_rollback.sql` puts back the receipt read and resets the
three settings.

`migrations/20261222100000_provider_bill_and_requested_models_past_the_request_timeout.sql`
(one transaction, the same way) is applied after `20261123190000` and
`20261016230000_deepseek_balance_source.sql`, and again after any later run of either, of
`20261016210000_provider_bill.sql` or of `20261117120000_routing_cost_tracking.sql`. It
gives `load_provider_billing_day` and `llm_models_requested` the same 60 s. Its
`_rollback.sql` resets both.

`cost_tracking.llm_token_prices` is the read for routing: one row per `provider`,
`model` and `upstream_tag` with a token price open today at the provider's current tier,
columns `input_usd_per_token`, `cache_read_usd_per_token`, `cache_write_usd_per_token`,
`output_usd_per_token` (NULL when that component has no row), `effective_from` (when
the newest of them opened) and `pricing_tier`; `upstream_tag = ''` is the model-level
price. The tier is `resolve_pricing_tier(provider, 'standard', now())`: `peak` or
`off_peak` for a provider with peak windows (DeepSeek, its off-peak days included),
`standard` for every other, so a row is what `quote_llm_cost` charges a call made now; a
DeepSeek model with standard rows only is not listed. `SELECT` for `authenticated` and
`service_role` (the routing migration's step `routing_prices_at_call_tier` adds the tier
and lets `authenticated` read `provider_offpeak_day`, which the tier reads). The sync logic is `simpl_tracker.pricing`: a
`PriceSource` (`provider`, `source`, `read_prices(open_rows) -> PriceRead`),
`plan_prices` and `apply_prices` shared with Cheaper Inference, and
`OpenRouterPriceSource`.

### OpenAI's and DeepSeek's prices, from their pricing pages

OpenAI and DeepSeek have no pricing API, and their calls carry no billed amount, so
calibration cannot check their prices. `src/simpl_tracker/jobs/pricing_pages.py` reads
their Markdown pricing pages and syncs the models called direct into `provider_pricing`,
model-level: OpenAI's `gpt-6.1-sol` and `gpt-6-luna` (`standard`; input, cache read,
30-minute cache write and output, short context) and DeepSeek's `deepseek-flash`
(`off_peak` and `peak`; input, cache read, output), with `source = 'sync:openai'` or
`'sync:deepseek'` and the sync date as `source_version`. In addition to these required models, the sync
reads by exact name every other model the book prices (a price entered by hand
included) and the provider's models requested over 30 days; a page price that differs
replaces the open one through the price holds. OpenAI's older models are read from the
section's `Input` / `Cached input` / `Output` table, with no cache write; one the page
lists with its context limit (`gpt-5.4 (<272K context length)`) is read by its plain name,
without the cache prices the page shows as `-`. A priced snapshot (`gpt-5.4-2026-03-05`, the
name the answers carry) follows the name without its date unless the page lists it. A priced model the page does not list keeps
its price; a listed one whose price cannot be read, and a requested one with no price, are
reported and keep their holds. Explicit provider amounts, including zero, stay final and
are excluded from the missing-pricing alert after migration `20261215101315`.

```bash
doppler run --config dev -- python -m simpl_tracker.jobs.pricing_pages [--provider openai|deepseek] [--accept-jumps] --apply
```

Dry run by default (each model's page rates beside the book's). Price jumps are held
back like the other syncs' and accepted at the third `--apply` run in a row (never a
move to 0) or by `--accept-jumps`. A page that cannot be read or parsed, or that no
longer lists a mapped model or one of its prices, writes nothing for that provider and is
posted to the cost-tracking channel (`pricing_pages.pricing_incomplete`); it always exits
0. Needs `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. `PricingPage`,
`PricingPageSource`, `openai_prices`, `deepseek_prices` and `PRICING_PAGES` are in
`simpl_tracker.pricing`.

### Price rows: source, price jumps and calibration

`provider_pricing.source` says where a price came from: `sync:openrouter`,
`sync:cheaper_inference`, `sync:openai`, `sync:deepseek` or `manual`; `source_version` is
the source's name for its listing. `replace_model_pricing(p_provider_name, p_model, p_effective_from, p_rows,
p_close_current, p_upstream_tag, p_source, p_source_version)` takes both, `manual` and
`NULL` by default: a price entered by hand (the dashboard's Pricing tab) is `manual`.

**Price jumps.** `plan_prices(..., source=...)` compares a set on the pricing tiers its
rows list (`standard`, or `peak` and `off_peak`) and carries the open rows of the other
tiers over. It holds back a set whose listed rate
moves by more than 50% of the open one either way, drops to 0 or leaves 0, and a set
with a component at 0 that its open rows have no rate for in its tier (a new set's, or
one an existing set gains; detail `unit_type/cache_mode first price 0`, with `/tier`
after the cache mode for a tier other than standard), all through
`price_jumps`: it goes to `PricingPlan.held_back` (`HeldBackChange`, reason
`price_jump`, the components in `detail`) instead of `changes`. A first price above 0
is never a jump.

**Price holds.** A held-back set reaches `provider_pricing` only once accepted, through
`cost_tracking.price_hold` (`service_role` only; one open row per provider, model and
tag, `uq_price_hold_open`): `price_rows` (the rows of the listed tiers, `hold_rows`),
`source`, `source_version`, `detail`, `first_seen_at`, `last_seen_at`, `sightings`,
`refused_at`, `refusal`, `resolved_at`, `resolution` and `evidence`. With `--apply` each
pricing job calls `keep_price_holds(backend, provider, plan, unread=..., accept_jumps=...,
today=...)`, which records the run with one `sight_price_holds(p_provider, p_held,
p_unread)` call: a set held back at the same rows counts a sighting (and keeps its
refusal), a new set or new rows open a hold at 1 (the old one `withdrawn`), and every
other open hold of the provider is `withdrawn` unless its model is in `unread` (the
models the run could not read). With `--accept-jumps` every held set is accepted
(`accepted_by_hand`). Otherwise each is judged on its calls billed yesterday and today
(UTC) since it was first seen, `price_hold_calibration(since, today)`:
`calibration_in_line` (within `GAP_LIMIT`, 5%, on at least `MIN_CALLS`, 20) accepts it
(`accepted_calibration`, the row as evidence); `calibration_refuses` (more than 5% off
on at least 20 calls, or billed above 0 at a quote of 0, on any number of calls)
records `refuse_price_hold(p_hold, p_evidence)` and it stays held. With too few calls to
judge, a set at `SIGHTINGS_TO_ACCEPT` (3) sightings is accepted (`accepted_sightings`)
unless its hold was refused or it sets a standard component to 0 from a price or from no
rate (`zero_moves`): those wait for calibration or `--accept-jumps`. The returned plan
has the accepted ones in `PricingPlan.accepted` (`AcceptedChange`: change, hold id,
resolution, evidence), the rest in `held_back` with their `sightings` and `refusal`
(`hold_status` words it). `apply_prices` opens `changes` with `replace_model_pricing`
and each accepted change with `accept_price_hold(p_hold, p_effective_from, p_carried,
p_resolution, p_evidence)`, which opens the hold's rows plus the set's other tiers
(`p_carried`) under the hold's source and version and resolves the hold, in one
transaction. `report_price_jumps(provider, plan)` posts the sets still held through
`report_tracking_gap`: the refused ones in one alert (`pricing.price_refused`), the
others in another (`pricing.price_jump`). When `keep_price_holds` raises (a missing
migration, the schema cache, a timeout), the job adds `price_holds_failed(plan, error)`
to its problems, accepts no jump, and `apply_prices` still opens the plan's other
changes; the run's alert says a price it did not write keeps its last value.

**Calibration.** `cost_tracking.price_calibration` holds, per UTC `day`, `provider`, and
the `model` and `upstream_tag` the book priced the calls under (the rules above, so a
dated answer counts under the requested slug's tag), the answered calls recorded at a
billed amount that the book can quote at their time and tag: `calls`, `billed_usd`, `quoted_usd` and `gap =
(billed - quoted) / quoted` (NULL when the quote is 0), with `computed_at`; `SELECT` for
`authenticated` and `service_role`. `calibrate_llm_prices(day)` replaces a day's rows and
returns them; `quote_price_calibration(day)` returns them without writing.

```bash
doppler run --config dev -- python -m simpl_tracker.jobs.price_calibration [--day 2026-11-16] [--apply]
```

The job (yesterday UTC by default) prints every row; with `--apply` it stores them and
posts the rows whose gap is above 5% either way on at least 20 calls in one alert
(`pricing.calibration_gap`). It then judges every open price hold:
`price_hold_calibration(p_day, p_through)` gives, per hold, the `billed_llm_calls` of
`p_day` through `p_through` (`p_day` alone when NULL) with the hold's tag whose model
or requested model is the hold's, made since the hold was first seen, quoted at the held
rows (`quote_held_price`): `calls`, `billed_usd`, `quoted_usd`, `gap` (0 when both are 0,
NULL when only the quote is). `judge_held_prices` refuses, with `--apply`, each hold
`calibration_refuses` (`refuse_price_hold`, the row as refusal; posted in one alert,
`pricing.price_refused`) and accepts each hold `calibration_in_line`
(`accept_price_hold`, `accepted_calibration`, the row as evidence), opening from today
over the provider's open rows (`held_change`); one with too few calls, or whose set the
book already prices so, or whose rows opened today, is left. Dry run by default, always
exits 0. simpl_flow's
`cost_tracking_flow` runs it with `--apply` after the settlements, which fill the bills
it compares with.

### Estimated costs of failed calls

Off by default. `cost_tracking.settings` (one row, `id` always true) holds
`failure_estimates`, `updated_at` and `updated_by`; `set_failure_estimates(p_on boolean,
p_by text) RETURNS cost_tracking.settings` sets it. The table, `cost_estimate` and every
estimate function are `service_role`'s alone: a dashboard reads them through its server
with the service-role key, never with a user's session.

While it is on, `estimate_failed_receipts(p_since timestamptz DEFAULT now() - interval
'21 days') RETURNS integer` (pg_cron `failure_estimates_daily`, 04:15 UTC) upserts into
`cost_tracking.cost_estimate` one row per receipt made since `p_since` that failed
(`failed`, `interrupted`, `abandoned`) with neither a billed amount nor a ledger amount:
`receipt_id` (= the receipt's and its ledger entry's id), `created_at` (the call's time),
`provider`, `model` (requested), `upstream_tag`, `process_name` (the agent id),
`agent_run_id`, `pipeline_run_id`, `node_run_id`, `estimated_usd`, `p_billed` (0 or 1),
`input_tokens`, `output_tokens`, `basis` (jsonb: `p_billed_reason`, `p_billed_rule`,
`input_tokens_source`, `output_tokens_source`, sample sizes, `priced_upstream_tag`,
per-token prices, `quote_usd`, the sample window), `replaced_at`, `computed_at`. While the
switch is off it returns 0 and writes nothing. The rule is in the README (*Estimated
costs of failed calls*).

P(billed) is 0 for a `failed` call the provider did not name: its receipt cannot tell a
refusal from a call accepted and then lost after the caller's timeout, so the latter is
under-estimated (`basis.p_billed_rule`).

**Which estimates count:** `estimate_counts(p_receipt_id uuid) RETURNS boolean` is the one
rule. True when the receipt's estimate exists, `replaced_at IS NULL`, and its provider-day
(provider and UTC day of `created_at`) has no row in `provider_billing_load`: a loaded
provider-day's total is the provider's bill, which already holds the failed calls. It is
decided at read time, so a bill loaded later stops the estimate counting. Any reader that
adds estimates to an amount filters with it. `replaced_at` is set by
`materialize_llm_receipt` (a bill or a book price) and `settle_llm_receipts` (a late bill)
when the receipt gets an amount, and by the estimator on any it finds with one. A reader
adds estimates to a total only when asked, and never to alerts, the provider
reconciliation's own measure or anything billed to customers:

- `cost_rollup(p_from, p_to, p_filters, p_dimensions, p_include_estimates boolean DEFAULT
  false)`: with the flag, every group also has `estimated_cost_usd` (the counting
  estimates) and its `total_cost_usd` includes it; an estimate takes its failed call's
  ledger entry's dimensions, else only its own (provider, model, tag, process, day).
  Without it, the result is unchanged.
- `reconciliation_with_estimates(p_from date, p_to date) RETURNS TABLE (provider text,
  ledger_usd numeric, estimated_usd numeric, invoice_usd numeric)`: per provider with a
  loaded bill or a counting estimate, over the whole window: the ledger every day, the
  estimates only on provider-days without a loaded bill, the invoice on the days its bill
  is loaded (NULL for a provider with none).
- `backtest_failure_estimates(p_from date, p_to date) RETURNS TABLE (receipts integer,
  median_rel_error numeric, p90_rel_error numeric)`: the estimate against the amount of
  abandoned receipts that have one, with their own tokens hidden.
- `quote_failure_estimates(p_from timestamptz, p_to timestamptz, p_backtest boolean
  DEFAULT false)`: the estimates of a window, computed without writing.

All of these are `service_role` only.

## What this library does NOT do

- Does not own business workflow logic. Use `simpl_core` or the app repo.
- Does not define database ORM primitives. Use `simpl_orm`.

## Where to go next

- Source: `https://github.com/simpl-techs/simpl_tracker`
- Consumer config example: `config/tracker.yaml` in app repos
- Internal conventions: `.agent/INTERNAL.md`

## AssemblyAI pre-recorded speech

Use `simpl_tracker.assemblyai.AssemblyAIRequest` and
`record_assemblyai_transcript(backend, request, transcript)` off the workload's
critical path. Pass the provider's complete response for extraction; the stored
receipt excludes audio, text, prompts and credentials. `transcript=None` records a
pending request; the same request can be completed/replayed without double counting.
`assemblyai_account_key(api_key)` supplies the non-secret account fingerprint.
The run the request was made in comes from the open `LLMAccountingScope` unless
`AssemblyAIRequest` names it (`agent_run_id`, `node_run_id`, `pipeline_run_id`); the
completion keeps the run the submission was recorded in.
The backend can recover pending requests with
`pending_speech_receipts(repo, process, account)` (up to 100 at a time).
Apply migration `20261001130439_assemblyai_speech_receipts.sql` first.
Audio is priced by actual model and duration × channel count, with prompt,
keyterms and diarization add-ons. Unknown models/features/dates stay NULL and
report a tracking gap. Public rates effective 2026-10-01 are estimates; account
credits and negotiated discounts require invoice reconciliation. No historical
rate is inferred before the effective date.

## Recall.ai meeting bots

`simpl_tracker.recall.record_recall_bot(tracker, bot, repo_name=..., process_name=...,
user_id=..., customer_id=...)` records one ledger row per finished bot, tagged with the
run of the open `LLMAccountingScope` unless `agent_run_id=`, `node_run_id=` or
`pipeline_run_id=` name it (they sit at the top of `metadata`). Every quantity
comes from the bot JSON Recall returns (`GET /bot/{id}/`), never from our config.
Components, priced in `provider_pricing` (provider `recall_ai`, service
`meeting_recording`):
- `bot`: from the first `joining_call` to `done` (waiting room included; a `fatal`
  bot is free). Matches Recall's own `GET /billing/usage/` to the second.
- `transcription`: recordings whose transcript shortcut is `done` with a Recall
  provider (`recallai_async`, `recallai_streaming`).
- `storage`: recording seconds x 30-day periods from 7 days after `completed_at` to
  `expires_at`. A recording with no `expires_at` is kept and billed every month
  forever: it is left out, listed in `metadata.unbounded_storage_recordings` and
  reported as `meeting_recording.unbounded_storage`.

The row id comes from the bot id and `cost_tracking.record_usage_receipt` writes it
once, so webhook retries, reconcile passes and backfills cannot count a bot twice.
Blocking IO: call it off the event loop. It never raises: an unfinished bot, an
unpriced component or a ledger failure is reported on the cost-tracking channel.
Migration `20261012150000_recall_meeting_usage.sql` holds the pay-as-you-go list
prices (bot $0.50/h, transcription $0.15/h, storage $0.05 per recorded hour per 30
days). Verified 2026-10-12 against what we paid: on this measure they account for
$239.90 of the 24 x $10 top-ups bought between 2026-04-23 and 2026-10-09. The
account is self-serve pay-as-you-go (prepaid credit, automatic $10 top-ups), not a
monthly plan. Top-ups up to September 2026 are `infra_subscription` rows; October
onwards must not get one.

## Sandbox compute (Vercel Sandbox)

`simpl_tracker.sandbox.record_sandbox_usage(usage, *, process_name=None, repo_name=None,
user_id=None, customer_id=None, tracker=None)` records one ledger row per sandbox
(service `sandbox_compute`, provider `vercel`). Call it once per sandbox, after it
stopped, with a `SandboxUsage`. simpl_agent_sandbox returns one with the same fields when
a sandbox stops: pass its values through unchanged. `sandbox_id` is our own sandbox name
(`sbx-…`), never Vercel's session id: the row id comes from it, so another id for the same
sandbox counts it twice. The rest comes from Vercel's `GET /v2/sandboxes/sessions/{id}`:
`region`, `vcpus`, `memory` (MB), `duration` (ms), `activeCpuDurationMs` (vCPU time;
missing when the sandbox did not stop cleanly: pass None), `stoppedAt` and
`networkTransfer`.

- It returns at once and never raises: the write runs on the receipt writer thread
  (`flush_sync_receipts()` / `drain_llm_receipts()` wait for it at shutdown). No tracker, a
  failed write, an unpriced region and a missing active CPU are reported as
  `sandbox_compute.no_tracker`, `.receipt_failed`, `.unpriced`, `.active_cpu_missing`.
- The tracker defaults to the global one. Attribution not passed comes from the active
  `LLMAccountingScope` and lands where it does on LLM rows: `sub_process`, `channel`,
  `company_id`, `batch_id` and `ulc_id` are columns, and `agent_run_id`, `node_run_id` and
  `pipeline_run_id` sit at the top of `metadata` (the last two are columns too). No
  process: `unattributed_sandbox`.
- Components: `active_cpu:<region>` (vCPU-seconds), `provisioned_memory:<region>`
  (GB-seconds, at least 60 s per sandbox on Vercel) and `creation`. Migration
  `20261102120000_sandbox_compute_usage.sql` seeds fra1 ($0.184/CPU-h, $0.0304/GB-h) and iad1
  ($0.128, $0.0212), $0.60 per million creations, from vercel.com/docs/sandbox/pricing
  (updated 2026-09-10). Another region is saved unpriced and reported. Data transfer stays in
  metadata: Pro includes it in the flat-rate CDN.
- List prices, not invoice amounts: Hobby bills nothing within its allowance (5 CPU-hours,
  420 GB-hours a month), Pro takes sandbox usage from its $20 monthly credit first. On a paid
  team, book the Vercel invoice (`vercel_hosting` subscription) without its Sandbox lines.
- A Google sandbox later is a `google` provider under `sandbox_compute` with its own rates,
  through the same `SandboxUsage`.
