---
name: simpl_flow
description: |
  Use this skill whenever the user asks about simpl Prefect flows, lead generation pipelines, job offer/company enrichment, ICP workflows, onboarding/customer-success pipelines, opportunity scoring/matching, or code that imports `simpl_flow`. This is primarily a workflow service repo.
---

# simpl_flow integration guide

> **Maintained by**: the `simpl_flow` repo, auto-synced to simpl_knowledge.
> **Source of truth**: `simpl-techs/simpl_flow/.agent/SKILL.md`

## What this service is

`simpl_flow` contains Prefect flows, pipelines, bots, and AI services for sales intelligence: job-offer analysis, company enrichment, ICP workflows, opportunity matching/scoring, onboarding, customer success, embeddings, and scheduled workflow execution.

## Installation

```bash
conda env create -f environment.yml
conda activate simpl_flow
poetry install
cp .env.example .env
```

This repo is normally run as workflows/deployments, not imported as a generic library.

## Basic usage

```bash
conda activate simpl_flow
prefect cloud login
poetry run prefect deploy --all
```

Only deploy when the user explicitly asks. For code changes, work under `src/simpl_flow/flows`, `pipelines`, `services`, or `bot`.

## Rules and conventions

- Keep reusable business/domain logic in `simpl_core` when it is needed outside workflow execution.
- Keep workflow orchestration in flows/pipelines; keep provider/database details behind services/repositories.
- Use `simpl_tracker` for tracking/logging and `simpl_orm` for shared database patterns.
- `gcp_post_search_index_flow` (every five minutes) adds new posts to `sales.post_search_index` (migration 065) by reading
  `sales.post` / `sales.post_repost` (no trigger or index on them), claims pending rows,
  builds and embeds post records (Nebius, Qwen3-Embedding-8B) and commits them to the row
  store on GCS, where the row store's query service (simpl_seek) searches them. A backlog
  (a backfill marks every post) drains through the schedule. The logic lives in
  simpl_core (`row_store`, `search.posts`); needs the Doppler `ROW_STORE_URI` and
  `NEBIUS_API_KEY` keys; the job's service account reaches the bucket (no Google key in
  the environment). Alerts are the shared search index ones (below).
- `gcp_landing_search_index_flow` indexes company websites as the crawl stores them, one
  document per site, into `landing_pages:1:4096` (ledger `sales.landing_search_index`,
  migration 075). Two modes sharing the ledger, so neither redoes the other's work:
  a **scoped run** (manual: `{"scope_name": "italy", "scope_countries": ["ITA", "IT"]}`,
  or `{"scope_name": "all"}` for every company) indexes exactly that scope, on its own
  cursor; the **general run** (the defaults, and the 5-minute schedule, off until a
  scope is indexed) follows the crawl for the sites already in the ledger and indexes
  what changed, adding none. Each site's markup (its elements with the text left out)
  goes to `landing_markup:1` (no vectors, read by site; no substring index since simpl_core
  0.8.659, compaction target 4,000 rows, migrations 107 and 223) when that dataset is
  configured; a markup change alone
  rewrites only markup rows. Reads only the crawl's tables; bodies come from the
  crawl's bucket (`simpl-web-pages`) through the Doppler `WASABI_ACCESS_KEY` and
  `WASABI_SECRET_KEY` keys. The logic lives in simpl_core (`search.landing` on
  `search.index`, installed through `simpl-core[search]`). Alerts are the shared
  search index ones (below): a scoped run is started by hand, so its failure posts at
  once. A batch that fails to load is retried after 15 s, 1 min and 4 min first.
- `gcp_company_search_index_flow` indexes every company with a description into
  `sales_companies:1:4096` (ledger `sales.company_search_index`, migration 083), which
  the query service searches. Nothing else writes it: the flows that meet a company
  (the article bot, the conversation backfill) place it through entity resolution in
  Postgres only, and the index finds new ones by created_at. Each run discovers new and changed companies
  (`CompanyScanner`: a one-off walk of every company, then the created_at/updated_at
  cursors with fingerprints) and indexes until the queue is empty; the nightly
  maintenance sweep removes companies merged away. Reads `sales.company` only, with no
  trigger or index added. The logic lives in simpl_core (`search.companies`). The
  schedule runs every 5 minutes (on since 2.5.67).
- `gcp_website_facts_search_index_flow` (every 5 minutes once live; 2.5.248) indexes what
  each company website runs and shows (`sales.website`, `sales.website_technology`,
  written by simpl_scraping's website signals extractor and crawl) into
  `website_facts:2` (no vectors: a keyword-only kind, typed filter fields and BM25;
  ledger `sales.website_facts_search_index`, migration 170, which also added version 1's
  `row_store.dataset_configs` row; 197 adds version 2's for the column drops, which took
  nine site fields out of simpl_core's website facts `SITE_FIELDS`, and turns version 1
  off; 212 adds version 3 `maintained` and 213 makes it active, both applied: version 3
  is active since 2026-11-30 09:11 UTC (README "Website facts version 3"), and 226 sets version 2 `off`; from 2.5.414 until 2.5.423
  the deployment named `website_facts:3` for the fill, and 2.5.423 removes it; a named `dataset` with no `row_store.dataset_configs` row is refused). Each run follows finished `website_signals` jobs
  (`scraping.extraction_jobs`) from where the last one stopped, and indexes until the
  queue is empty (at most 10 follow rounds a run). The follow pass starts at "now", so
  the website facts sweep (every site by host, fingerprinted again) is what fills it the
  first time; it is also what sees every other change, a day late at most: the crawl
  writer's site row, `website-risk apply`, sites gone (simpl_core 0.8.304 dropped the
  pass on `sales.website.updated_at`, which read the whole table: no index covers it).
  Reads only; no trigger or index on the website tables. Needs the Doppler
  `ROW_STORE_URI` key (no Nebius key: nothing is embedded). The logic lives in
  simpl_core (`search.website_facts`). A host the ledger refuses as a key (a
  `#`, upper case, a `/`) is skipped and logged (`website_facts.scan_host_skipped`) and
  counted (`skipped`) in the run's and the sweep's summaries. **It shipped off**: its
  schedule was inactive and 170 seeds `"sweep": false`, until the go-live steps in the
  README ("Website facts search"). Its schedule was switched on by a PR that sets
  `active: true` (2.5.249, go-live step 3), never resumed by hand:
  every deploy recreates schedules from `prefect.yaml`. Size (production 2026-11-06,
  `pg_class.reltuples`): about 220,000 sites and 1,885,000 technology rows, so about
  2.1M index rows, 9.6 a site. Its rows are narrow, so it commits groups of 16 MiB
  (`params.index.commit_bytes`, migration 177; every other kind keeps simpl_core's
  64 MiB). It runs with 2 CPUs and 4 GiB since 2026-12-22: at 2 GiB the follow pass's
  page version lookups (gone since simpl_core 0.8.882) left no room for a commit, and
  runs were killed.
- **Which dataset each search index flow writes, and how, is `row_store.dataset_configs`**
  (simpl_core migration `20261009_row_store_dataset_configs.sql`, seeded by migration
  084; website facts by 170), not deployment parameters. Each kind (`posts`, `landing`,
  `companies`, `website_facts`) writes
  its `active` row's dataset (`name:version:dims`) with the settings under
  `params.index` (the flow's `SETTINGS`: batch sizes, concurrency, and for website facts
  `commit_bytes`, the commit group size `index_batches` passes to simpl_core's
  `BatchPipeline`); a value a run passes still wins, so a version built by hand is
  `-p dataset=<name:version:dims>`. A key no flow reads fails the run: a row still
  naming the Zilliz collection it was once projected into (`collection`,
  `collection_dims`) stops its kind until simpl_core's migration 20261120090000 takes
  both out, applied right after the index flows that no longer project are deployed.
  Moving a kind to a new version, adding a dataset or changing a setting is an
  `UPDATE`/`INSERT` on that table, picked up by the next run, with no deployment.
- `gcp_search_index_maintenance_flow` maintains every `active` and `maintained` row of
  `row_store.dataset_configs` (posts, landing pages, companies, website facts): compaction, index
  segment merges and a week of versions, every 15 minutes, with each row's
  `params.maintenance` (`MAINTENANCE_SETTINGS`: `sweep`, `target_rows_per_fragment`,
  `max_rows`, `cleanup_older_than_days`, `stalled_after_minutes`, and `deferred_indexes`:
  declared indexes left unbuilt on purpose, which health does not report, e.g. landing's
  `text_idx` until a backfill ends, migration 117). Health counts a row's small
  fragments against its `target_rows_per_fragment` when it sets one (2.5.474). It
  sweeps nothing. The same flow's
  second deployment, `gcp_search_index_sweeps` (`datasets: []`, so no dataset and no
  writer lease; 1 vCPU, 2 GiB, a 4-hour job guard), runs at 02:30 UTC (`sweep: true`)
  the sweep of every active kind that has one (posts: the posts that changed or went
  away; companies: those merged away, a slice fingerprinted again; website facts: every
  site fingerprinted again), unless the row sets `sweep: false` (website facts until
  go-live). The sweeps wait on Postgres; until 2.5.251 they ran in the maintenance
  deployment's nightly run, and a loaded database made that run outlast its one-hour
  job (2026-11-06). A run that only sweeps (`datasets: []`) goes by
  `search_index_sweeps` in its alerts, logs and failure (`run_job`): its failure streak
  reads "search_index_sweeps: the last N runs failed", and the maintenance deployment's
  stays `search_index_maintenance`. Each sweep logs `<job>.sweep_started` as it starts,
  and its summary when it ends. A run can still name `datasets` and `sweeps` itself
  (`sweeps` runs a sweep its row turns off). A new kind adds a spec to `KINDS`
  (`search_index_runtime`; a kind with no vector is named there like `website_facts`)
  and a sweep to `SWEEPS` if it needs one.
  A sweep or dataset that fails does not stop the others; the run then fails
  naming the run and each step (`MaintenanceFailed`: "search_index_sweeps failed: sweep
  posts: ..."). A row the code cannot read (a kind it does not know,
  dims that do not fit its kind, an unknown setting) is left out and the rest are
  maintained; the first run of each hour posts the rows left out to #data-lake
  (`announce_skipped_configs`, gated by `health_alert_due`), and every run returns them
  under `skipped`.
  A table no row names (written by another repository: simpl_foundry's, a new dataset
  before its row) is maintained too, as found, by the scheduled runs (2.5.512, simpl_core
  0.8.743): each one the catalog shows written in the last 8 days
  (`FOUND_WRITTEN_WITHIN`), after every configured dataset, with the columns and indexes
  the table holds (`found_dataset`): compaction, segment merges, section builds and
  cleanup, never an index created or dropped, and no progress check (no ledger). A table
  simpl_core cannot keep that way (a vector index, an index on several columns, a URI
  outside the store) is left out and posted with the rows left out ("datasets left
  out"); a table that cannot be opened fails the run naming it. An `off` row leaves a
  table out on purpose (migration 235: the retired kg_* versions 1 to 3 and
  `graphia_extractions` v1). A run that names datasets maintains none as found. Kill
  switch: the parameter `unconfigured: false` on the deployment, no deploy.
  From simpl_core's declarations (simpl_core#952, `docs/row-store-one-declaration-design.md`
  phase 2) maintenance and the consolidation read the row store's list
  (`RowStoreCatalog.datasets`, `listed_inputs`, `named_plan`): each configured version
  under its declaration (`row_store.dataset_versions`, the spec its writers work from;
  `DatasetRef.declared`), else its kind's spec in this code; the tables no row names as
  found, as before. One plan, no switch: after the backfill a configured version's
  declaration is its code's spec, so what maintenance does is unchanged. The
  computed-columns run reads the config rows and this code's specs, as before: the
  columns it adds are the code's. `row_store_declaration_backfill_flow` (by hand, dry
  run by default) declares every configured, written version from this code's specs
  with simpl_core `SERVED`'s owner column, through `ensure()`, and reads each back; it
  declares no table without a row (its writer does, at its next `ensure()`). No deploy
  order: before simpl_core's migration `20261211120000` (`row_store.dataset_versions`)
  the list holds no declaration, and every version is maintained from this code's spec,
  as before. A version a newer release declared (a format this code cannot read) is left
  to that release, quietly (`left_to_newer_release` in the run's summary); the backfill
  leaves it, and any version its writer declared otherwise, as it is. The lake keeps
  reading the config rows: a dataset no row names gets no view.
- **Data lake alerts go to #data-lake** (posts, landing, companies and website facts
  index flows, maintenance, the query service evaluation, graphia v2 and the opportunity
  matcher; `services/run_health.py`,
  `services/search_index_health.py`), through simpl_core's `data_lake_alert`: errors and
  warnings only, never success. Without `DISCORD_DATA_LAKE_WEBHOOK_URL`, or when Discord
  does not take a message, they go to #error or #warning instead.
  - **A run that failed (error):** a run started by hand posts its own failure at once;
    a run its schedule started leaves it to the next run, which posts when the
    deployment's runs keep failing (second failure in a row, then every fourth). A run
    killed for memory is caught the same way.
  - **Documents that failed for good (warning)** (their fifth failure, or a text too
    long to embed; they stay `failed` until they change again): once per index run,
    with the ledger to read.
  - **Hourly, from maintenance (warning):** a row store table maintenance does not keep
    up with (`Dataset.health`, a segment heal that failed), and for each `active`
    dataset an index that does not keep up (`read_index_progress`): documents due and
    no commit for `params.maintenance.stalled_after_minutes` (60 by default; 0 turns it
    off, as migration 085 does for landing while its runs are held). The frozen
    `graphia_extractions` (kind
    `extractions`) has no progress check: its old ledger,
    `knowledge_graph.extraction_index`, is Graphia v2's queue, and a stopped v2 run
    read as this dataset's stalled index. `search_index_maintenance.health` and
    `.progress` log them every run.
- `gcp_memory_projection_flow` runs every five minutes and incrementally applies
  pending `agent_memory` revisions to Zilliz. It requires `NEBIUS_API_KEY`,
  `MILVUS_URI`, and `MILVUS_TOKEN`; do not replace it with routine collection
  rebuilds.
- `gcp_search_index_maintenance_flow` keeps the vector, full-text and substring (NGRAM)
  indexes a simpl_core dataset spec declares as sections (simpl_core 0.8.155; NGRAM,
  sized by bytes, from 0.8.159): every run, after every dataset's routine maintenance
  (2.5.117: a build killed for memory no longer leaves the datasets after it
  unmaintained), and after
  compaction, calls `Dataset.build_index(column, create=False)` on each index the table
  has, which builds its next sections from at most 4M rows (a backlog takes a run per
  4M; the writer lease is held meanwhile, so an indexer commit waiting past its
  `lease_wait` defers its batch). An index a table does not have yet is created by a
  manual run, `build_indexes` (with `datasets`); the health check reports it as unbuilt
  until then. A run (2.5.467) maintains 4 datasets at once (`DATASETS_AT_ONCE`), active
  versions first, then builds sections 2 at once (`BUILDS_AT_ONCE`), on 8 vCPUs and
  32 GiB. A dataset whose writer holds its lease past a minute (`LEASE_WAIT`) is left
  to the next run, logged as `search_index_maintenance.dataset_busy` and listed under
  `busy` in the summary, not a failure.
- The row store's serving and backup flows, each on its own `simpl-gce-pool` VM, every
  schedule shipped off:
  - `gcp_row_store_consolidation_flow` (03:00 UTC): rebuilds each due vector index as one
    section over its table (simpl_core `Dataset.consolidate_index`, more than 5% of the
    rows outside the largest section); by hand with `datasets` and `force=true` for a
    first consolidation. Every run of the deployment (its parameters) first rewrites
    the fragments under a consolidated section that hold over 10% deleted rows, on each
    table whose held rows are more than `held_over` (15%) deleted (simpl_core
    `Dataset.compact_held`, what maintenance's health asks for past 25%): calls of
    `held_max_rows` (2M) on `held_threads` (8), `held_pause_seconds` (30) apart so the
    writers get the lease, for at most `held_max_minutes` (60). `held_over=0` with
    `datasets` rewrites exactly those tables.
  - `gcp_row_store_computed_columns_flow` (no schedule, `datasets` required): on a table
    that held rows before them, adds the columns the row store computes itself
    (simpl_core `DatasetSpec.computed`: each kind's vector cut to its queries' width,
    `vector_1024` or `vector_512`, which its vector index is on, and the posts'
    `has_company`), fills them a part a commit while writers go on, files the full
    vector apart (`Dataset.file_apart`: each fragment's 4,096-component vector in a data
    file of its own, which the query service's mirror leaves in the bucket), checks them
    by value, then builds that vector index as one section. Run it once per dataset,
    smallest first, only after every writer and maintenance of the dataset runs a
    release that declares the columns, and maintenance one that keeps the vector apart
    (2.5.427 or later: an older compaction merges it back). A release that does not still writes the table
    and leaves rows without them: the check fills those rows and fails the dataset
    before its index (redeploy, then run again). Until it ends the query service answers
    `index_not_ready` for the dataset's searches by meaning.
  - `gcp_row_store_version_copy_flow` (no schedule; `kind`, `source_version`,
    `target_version`): copies a sales fill's kind, the conversation messages, the posts
    or the companies into a new version (data, record if any, ledger; nothing embedded
    again; simpl_core `reshard_index`), then builds its vector index. For the messages,
    the posts and the companies (no record) it then marks every document again, so the
    new version gets its new columns and the documents the old one left out (messages
    2.5.454; posts 2.5.457: the posts' 22.5M ledger rows a page at a time, hashed as
    version 3 reads them; companies 2.5.459: every `sales.company` row by id, the ones
    with no description added to the ledger). Refuses while the kind's writer can still
    run (its `sales_fill_flow` deployment, a `sales_datasets_flow` schedule or run that
    writes the messages, any `post_search_index_flow` or `company_search_index_flow`
    schedule or run for the posts or the companies), and for the posts and the companies
    while their active version's `params.maintenance.sweep` is on. Pause the writer and add the
    new rows (`maintained`) first; switch and resume after (the module docstring has the
    procedure).
- The matcher's lake (`pipelines.intelligence`) searches and scores each dataset on the
  column its vector index is on (`LakeTable.vector_column`, `query_dims`): queries are
  embedded at 1,024 or 512 dimensions, not at the 4,096 stored, so a similarity there is
  the query service's for the same row. A table with no vector index is scored on the
  stored vector at its own width, as before.
  - `gcp_row_store_snapshot_flow` (02:00) and `gcp_row_store_snapshot_prune_flow`
    (06:00): the nightly backup into `ROW_STORE_BACKUP_URI`, each as its own service
    account (simpl_core `docs/row-store-backup.md`). Both cover the `active` and
    `maintained` rows and, from 2.5.512 (simpl_core 0.8.743), every written table no row
    names; an `off` row leaves its table out (migration 235, applied before that deploy:
    the retired kg_* tables, 32.4M rows). Kill switch: `unconfigured: false` on both
    deployments (the rows only), no deploy.
  - `gcp_row_store_query_evaluation_flow` (weekly): every reader's cases on the query
    service against exact answers, per dataset and operation, gated every run; an
    operation under its gate alerts #data-lake and the run fails naming it. No load step
    unless a run asks for one (`load_rps`).
- Every search of the row store's nine datasets (companies, posts, landing pages,
  website facts, the five sales kinds) reads the row store's query service (simpl_seek),
  the only system that holds them: the opportunity matcher (company walks, the hybrid,
  post, website and website facts signals) and verification's passages, entity
  resolution's wider searches when a source that needs them is on (one client a run,
  `er/wider_searches.py`), and the sales domain agent's website facts signal previews.
  The article bot and the conversation processor no longer search similar companies
  (entity resolution places them). The flows that read it (the sales domain's aside, whose
  agent opens a client per preview) refuse to start without `ROW_STORE_QUERY_URL` and
  `ROW_STORE_QUERY_TOKEN`; a search the service cannot answer fails, never falls back.
  A Cloud Run deployment that reads it needs Direct VPC egress to `simpl-vms`
  (`prefect.yaml`, `definitions`).
- `gcp_verify_shortlist_candidates_flow` (no schedule, started by simpl_api) verifies a
  page of an ICP's shortlist candidates: parameters `icp_id`, `company_ids` (the ones
  simpl_api marked `checking` in `opportunity.icp_company_verdict`, migration 119) and
  `customer_id` (cost attribution). It runs the nightly verification on them, assigns
  nothing, and writes each verdict (`pass`, `reject`, `skipped`) with its reason.
- `gcp_preview_icp_target_flow` (no schedule, started by simpl_api's customer chat,
  ENG-1520) computes an ICP's target for a planned change of its filters: parameter
  `preview_id`, a row simpl_api queued in `opportunity.icp_target_preview` (migration
  241) with the ICP's filter rows as the change leaves them (`filters` NULL: the ICP as
  it is). It runs the nightly matcher (`IcpCompanyMatcher`) with the planned rows and
  its writes collected (`matching/icp_match/preview.py`), so nothing is written to the
  ICP, its filters or `icp_company_matches`, and writes back the companies before and
  after, the counts added and dropped, a sample of each, and the matcher's warnings.
  With a planned change both sides are computed in the run, on the same data (a stored
  target can be weeks old); with none, the count is the ICP's current target when
  `WishlistMatchingStrategy.needs_target_build` says it is up to date, otherwise computed.
  A switched-off ICP is matched as if on (`refresh_icp_matches(match_inactive=True)`): an
  ICP built from a request stays off until reviewed. A filter set with no enabled
  filter has no target, as in the nightly run (0 companies and a warning; the matcher is
  never run on it). A row whose ICP's filters changed after it was requested is failed
  with that reason. It claims only a `queued` row and finishes only a `running` one
  (simpl_api fails rows left open past their window). The deployment runs two at a time and queues the rest (concurrency limit
  with `ENQUEUE`): each run is a nightly target build on the production database.
- Flow runs on Compute Engine VMs: work pool `simpl-gce-pool` (type `compute-engine`,
  `simpl_flow.workers.compute_engine`) runs each flow run on its own VM, deleted after
  it; job variables `machine_type`, `spot`, `max_run_hours` replace Cloud Run's `cpu`,
  `memory`, `timeout`. `gcp_opportunity_matcher_flow` runs there
  (`docs/compute-engine-worker.md`).
- `gcp_opportunity_matcher_flow` (no schedule, started by hand) is the new ICP, signal
  and opportunity matcher, in shadow: Postgres and today's opportunity pipeline are
  untouched. It matches `icp_ids` (every ICP with an active definition when none) under
  `variant`: the agent framework walks policy `opportunity_matcher_root` (seed migration
  098) once per ICP, on the row store's datasets (`pipelines/intelligence`: every active
  dataset as a DuckDB view), and writes the row store datasets `icp_fit:1`,
  `signal_hits:1` and `opportunities:1` (migration 096). Definitions are written in the
  matchers' DSL (simpl_core `opportunity_matcher.dsl`) and stored as versions in
  `opportunity.icp_spec` / `opportunity.signal_spec` (migration 095), added with
  `python -m simpl_flow.pipelines.opportunities_v2 spec-add`, which first runs
  simpl_core's save check (`check_condition`) on every website facts condition in the
  definition and stores nothing when it refuses one (2.5.401); the reason-to-contact rule
  (one tier-1 problem family or two together, unless a stack condition) applies only to
  a signal whose whole `when` is one website facts condition, never to an ICP's
  candidates, fit or exclude parts or a part of a composite signal (2.5.423). Query texts are embedded
  with `NEBIUS_API_KEY`; nothing goes to Zilliz. The lake reads through DuckDB's `lance`
  extension, which the image installs (`DUCKDB_EXTENSION_DIRECTORY`). Plan and status:
  `docs/knowledge-graph-matchers-plan.md`.
- The lake also has four Postgres tables copied as they are (`table_copy_flow`,
  migration 186; deployments `gcp_locations_copy`, `gcp_company_headcount_copy`,
  `gcp_company_funding_copy`, `gcp_company_crustdata_copy`, nightly at 01:10-01:25 UTC):
  views `locations` (`geolocation.locations`: `city`, `region`, `province`, `country`,
  `cap`, `is_failed`, keyed by the location's id), `company_headcount`
  (`linkedin_headcount`, `yoy_growth_percent`, `by_role_percent` and
  `total_growth_percent` as JSON text, `updated_at`), `company_funding`
  (`days_since_last_fundraise`, `last_funding_round_investment_usd`,
  `last_funding_round_type`, `acquired_by` and `acquisitions` as JSON text,
  `updated_at`) and `company_crustdata` (`year_founded` as text, `hq_country`,
  `company_type`), each keyed by the company's id. A copy's settings are its row's
  `params.copy` (simpl_core `COPY_SETTINGS`); a run takes `settings` to override them.
  Since 2.5.452 the same flow copies every other main table in full (simpl_core 0.8.620
  `TABLE_COPIES`: the leads from version 2, positions from 3, skills from 2, contacts,
  educations, extras, languages, certifications, and seven company satellites),
  deployments `gcp_<kind>_copy`; a copy fills as `maintained` beside the active
  version until it is switched, and `sales_datasets_flow` leaves a kind whose active
  version is a copy. `scraping_pages` (migration 231, `gcp_scraping_pages_copy`) copies
  `scraping.pages`, one row per page; every version of a page is in
  `scraping_page_versions`, which simpl_scraping writes and this repo only maintains, as
  it does `google_maps_reviews`, every Google Maps review.
- `gcp_sales_articles_fill` (hourly) fills every company's articles, any age, into
  `sales_articles` version 2 (migration 186; maintained, not active, not projected), as
  `gcp_sales_job_offers_fill` does the job offers.
- `gcp_strategy_timers` (every five minutes) fires the timers the plans set
  (simpl_core `services.strategy.timer_runs.run_timers`): a `wake` timer asks for a
  planning turn, or on the plan's research date a refresh of the company's research that
  wakes the planner only on something new; a `continue` timer moves its branch on to the
  step the plan chose for silence, with no model call, unless a tripwire fired or something
  new arrived about the branch's person. The invitation timers are fired by the pool's
  intake mode. Parameter `bounds`: `max_timers` (50) and `time_limit_seconds` (240);
  a run that reaches its time limit returns its counts with `deadline_reached`.
- `gcp_strategy_learning` (Mondays 04:30 UTC) runs simpl_core's weekly learning
  (`services.strategy.learning_report.run_learning`): attempts opened and closed,
  predictions scored, estimates updated within their bounds, lessons filed, and the week's
  report. It returns the counts and the report; no model call.
- `gcp_workpool_autoscaler_flow` (every five minutes; the schedule ships on, so it is deployed
  once the pool exists)
  is one tick (simpl_core's `workpool.autoscaler.tick_fleet`, one at a time under a lease)
  over every queue and pool of the fleet's topology (`workpool/worker_pools.yaml`; it lists
  only provisioned pools, today `generative` alone, on the `model_requests` queue): it
  recovers each queue's expired leases, sweeps its rows past their deadline, and sets each
  pool's instance count from its model's rows, asleep at zero while the model has none.
  Each tick then posts the due incidents (`workpool.incidents`) on the topology's alert
  route, `data_lake` (simpl_core's `DataLakeNotifier`): errors and warnings on #data-lake,
  info ones only logged; a failure streak of the autoscaler's own runs is announced there
  too. A v2 run that stops because a backend gave no answer (a pool that never answers
  records no incident) posts one warning there (`announce_no_answer`). A new queue is an
  entry under `queues:`, its table and a pool claiming from it, plus the runner its
  instances run; the autoscaler needs no change. Every pool runs one runtime: llama.cpp's
  CUDA server, started by the instance on its GPU for the variant its release names
  (`consume --pool <pool> --release <variant>`, a variant of the extraction
  `variants.yaml`, which names the model's weights as a Cloud Storage object and its
  sha256). No image holds a model: the generic pool image (`simpl-flow-generative-pool`,
  the Dockerfile's `generative-pool` target on `pool-runtime`: code and llama.cpp) is the
  base each variant's image (`simpl-flow-pool-<variant>`) adds its weights to as one layer
  (`Dockerfile.pool-variant`, at `/opt/models/<sha256>/<file>`, where the weights loader
  reads first); `python -m simpl_flow.pipelines.knowledge_graph.serving image --pool <pool>
  --release <variant> --tag <tag>` builds and pushes both, the weights taken
  from Cloud Storage. Another model is another variant, its image and a pool deployed with
  it. `serving load` drives a pool's table. `python -m simpl_flow.workpool` (simpl_core's
  `workpool.cli` over the topology) has `status`, `scale`, `check`, `redeploy`, `provision`
  and `autoscale`, each deploy naming every pool's release (`--release
  generative=nuextract3-gpu`) and the tag its image was built with. It needs simpl_core's
  workpool migrations and migration 155 applied. The `generative` pool (one L4, image
  `simpl-flow-pool-nuextract3-gpu`) runs NuExtract3 for the `joint` rows of variant
  `graphia-v2-nuextract-joint` and the check tier's `verify` rows; an instance whose server
  lists no GPU stops before it is ready. Its deployment, step by step:
  `docs/knowledge-graph-nuextract-gpu.md`.
- `gcp_graphia_v2_flow` (no schedule, started by hand on keys marked by hand) runs the
  scaled knowledge graph pipeline (`pipelines/knowledge_graph/v2`). It marks `source_keys`
  (`p:<post id>`, `h:<host>`) with `priority` for the v2 variant (`v2/variants.yaml`:
  `graphia-v2-nuextract-joint`, the only one, on ontology `o3` (the pool reads
  whichever ontology a request names, so changing it needs no pool redeploy): NuExtract3's `joint` step (ner, pick and fill as one call) served
  by the `generative` pool's L4s, one call per document, the job writing its documents
  into `knowledge_graph.model_requests` and reading the mentions and facts back, three batches in
  extraction at once; a variant runs the joint step only, so every run writes entities
  and the forms they fill (the entities-only variant was removed 2026-11-06); no model
  runs in the job,
  and there is no deployment per variant or pool; the GLiNER2 and in-job NuExtract
  variants were removed 2026-11-04, their runs stay in the log), works its due rows of `knowledge_graph.extraction_index` into the append-only
  extraction log (`kg_*` datasets under `ROW_STORE_URI`, run rows last as the commit
  marker; the queue keeps pending rows only, a settled source's state goes to
  `ops_source_states` and model answers to `ops_model_calls`), then, with `slice_rate`
  (2% by the deployment's default), starts `gcp_graphia_teacher_flow` and returns without
  waiting for it; the teacher's deployment also runs every 30 minutes, each run asking
  nothing after `work_for_minutes` (25), so the slice's pending documents drain whether
  or not an extraction ran. That flow (`flows/graphia_teacher_flow.py`) labels blind the entities, forms and
  facts (the teacher's joint step, on every source) of a random slice of documents, each drawn alone at
  `slice_rate` (a site's document is one landing chunk for both variants, whose `site_documents` is
  `chunk`), parks each document the teacher fails on
  (`kg_label_failures`, asked again only by a run with `retry_failed`, optionally on
  `teacher_version`; policy `graphia_teacher_root`: its active version's
  model: DeepSeek V4.1 Flash, on OpenRouter with zero retention up to version 7, on DeepSeek's own API (`deepseek-flash`) from version 8), and the acceptance comparison with a current
  extractor variant (`baseline_variant`, e.g. `nuextract3-cpu`) on the slice's posts: both scored on the
  teacher's labels with paired differences (on the span types both ontologies share when
  the variant's ontology is not the baseline's), stored as the markdown artifact
  `graphia-v2-acceptance` and returned. With `gate` (a `knowledge_graph.gate_config` id
  fitted for the variant; migration 138's `gliner-o2-trial-1` was the removed GLiNER2
  variant's) each batch is gated: the teacher answers
  the documents whose units the gate does not accept enough of, at most `gate_budget` a
  run, and every other document is served its accepted units; whenever the gate drops a
  unit, the model's whole answer is kept beside it as the `shadow` run. With `check_pool`
  (`generative`) the units the gate would not accept are first checked by that pool's
  `verify` step, and only what stays unsettled goes to the teacher. A backfill is a
  low-priority mark (`queue-mark --priority -1`): the ledger claims higher priorities
  first, so the normal runs work it after the new sources. Readers of a
  document's answer (the export, the slice, identity, the generation) read `served` runs. It is the extraction only: identity and the graph generation are `gcp_graphia_identity_flow`'s. It needs migrations 126 to 135 and 147 to 149, and its variant's
  ontology registered (`python -m simpl_flow.pipelines.knowledge_graph.ontology register`:
  `o1`; `o2` with `--previous o1 --key-map .../ontology/v2.keymap.yaml`). It
  replaced the graphia extractor (`gcp_graphia_extractor_flow`, removed): that extractor's
  `graphia_extractions:2` and facts tables stay as its last run left them, nothing writes
  them, and the opportunity matcher keeps reading them. The job runs the plain image
  (2 vCPU, 4 GiB): no model, no server, no model key. One run at a time. Where each
  dataset lives and which flow writes it:
  `docs/knowledge-graph-storage.md`.
- `gcp_graphia_identity_flow` (every hour at :15 UTC, schedule off, plain image; paused in
  production since 2026-11-17) runs the identity
  service's micro-batches over the runs the extraction log gained, every variant's (each
  new unit placed with no lookup: a unit keyed by a registry id on that row's node, every
  other in an entity of its own or, for the mergeable types, the one its form sits in),
  then follows the entity resolution feed (`er.service_apply.follow_feed`: an answer
  change moves its unit onto the product row's node or back, a registry merge or its
  undo is followed). Which registry row an organization or a person is, is the service's
  answer only (plan §13.1): `er_resolve_flow` sends the units, people included once
  their employer resolved, and applies its answers; this flow decides no link and writes
  nothing in `sales.*`. `identity_batches` caps the run's micro-batches, the next run goes
  on from the watermark. Then as asked the next graph generation of a variant's runs
  (`generation`, `variant`, `publish`), then the published generation's entity promotion
  into the golden zone the matcher's `entity` predicate reads (`promote`,
  `promotion_config`; migrations 153 and 154), then, with `measure` or once
  `measure_every_hours` have passed since a run last measured, a measurement: of the
  run's generation when it builds one, else of the generation it would build now, read
  straight from the log and identity's tables without building or writing it
  (`promotion.job.record_log_measurement`, the same report): each entity type's verdict on
  the teacher's span labels and each relation type's on its fact labels, recorded as a
  `measured` promotion run that writes no golden row (migration 187; of no generation,
  migration 194). The hourly schedule runs with `merge_every_hours` 24 and does not
  measure: `gcp_graphia_measurement_flow` (daily at 03:45 UTC, 4 vCPU / 16 GiB; about 6
  minutes) runs the same flow with `place` false (no placement, feed or lock) and
  `measure`, no `generation`: building a whole generation to
  measure it took over 4 h and 16 GiB on 2026-11-12. Once a day,
  before the generation, same-meaning names of the mergeable types are merged under the
  newest `knowledge_graph.er_merge_config` (every type off in `v1`; migration 188), and
  the micro-batches place a later spelling of a merged name by its loose form with no
  call. Identity's state is still in Postgres (`er_*`) until this pipeline is reworked. One run
  at a time (`CANCEL_NEW`).
- `gcp_graphia_merge_flow` (daily at 02:30 UTC, schedule off: with every type off it does
  nothing; plain image, 4 vCPU / 16 GiB) finds and
  judges merge candidates for the types the merge config does not switch off: names and
  their Nebius embeddings (row-store datasets `er_names`, `er_name_vectors`), nearest
  names, the teacher's merge row (ledger `graphia_teacher_root` version 9, migration 189)
  and an audit per type kept across runs (`er_audit`: precision, recall and the
  auditor's agreement with itself, read on 95% lower bounds). It writes edges, questions
  and audits only; identity applies them. One run at a time (`CANCEL_NEW`).
- Entity resolution's other deployments (2 vCPU / 8 GiB each; one run at a time). They
  ask simpl_core's resolution service and decide nothing themselves; switches live in
  `resolution.config`, the order of their first runs in `docs/entity-resolution-cutover.md`:
  - `gcp_er_index_flow` (hourly at :05 UTC): the company and person name indexes brought
    up to date with the registry, at most 50 minutes a run, the next going on from there;
  - `gcp_er_resolve_flow` (hourly at :35 UTC, `claims: true, graphia: false,
    documents: true`): the product's pending claims resolved and settled on their
    placeholders, then one document pass (`er.service_documents`): the articles the
    article bot left `NOT_LINKED` with a company read, read from `sales.article`, each
    linked (`PROCESSED`) or closed (`NO_COMPANY_FOUND`). `apply.article_bot` is the
    lane's kill switch: off, no document pass runs. The flow's defaults (`claims=False`,
    `graphia=True`) run Graphia's units instead; that pass has not run yet;
  - `gcp_er_recheck_flow` (hourly at :50 UTC): the fixer, whose relay copies the service's
    merges into Graphia's feed; its measurement (`measure: true`) is run by hand only and
    moves no switch;
  - `gcp_er_confirm_flow` (daily at 03:10 UTC): weak links confirmed or ended by a key
    that arrived by itself, then the links compacted. No model;
  - `gcp_er_location_lane_flow` (hourly at :10 UTC from 07:10 to 22:10, 1 vCPU / 2 GiB,
    ENG-1562): simpl_core's location lane pass after pass for at most 35 minutes, only
    from 07:00 to 23:00:
    `geo.location_mentions` asked to the scraping fleet, their answers placed in
    `geo.locations`. `gcp_er_recheck_flow` folds the links it stages, and posts to
    #data-lake when `location.ask` is on and the lane has not run for two daytime hours;
    what it needs to run is in `prefect.yaml`;
  - started by hand: `gcp_er_claims_dry_run_flow`, `gcp_er_documents_dry_run_flow`,
    `gcp_er_places_dry_run_flow` and `gcp_er_reading_replay_flow` (what the claims,
    unlinked articles read again, unexamined Google Maps listings and the site readings
    would settle, written nowhere).
- The article bot (`gcp_article_an_flow`) with `use_agent_framework=True` (off by
  default; the deployment passes it on since 2026-12-07) reads each article's company
  with the agent framework pipeline `article_company_reader` (ledger
  `article_analyzer_root`, seed 221, version 1 active since 2026-12-07), which keeps
  it on `sales.article.company_mention` and links it as before; an article left unlinked
  with a company read is due in entity resolution's document lane, which reads it from
  the article.
- The article bot's summary and cleaned text come from the agent `article_summary` of the
  same ledger (seed 252, version 2; `pipelines/article_analyzer/summary.py`), whatever
  `use_agent_framework` says: GPT-6 Luna, then DeepSeek V4.1 Flash on DeepSeek, then 1214
  on OpenRouter. The bot stops at its start on a version without that agent, so apply 252
  before deploying. When no model answers, the article keeps its text as fetched and its
  opening words as the summary.
- `gcp_er_name_replay_flow` (no schedule, started by hand, 4 vCPU / 16 GiB) measures
  entity resolution's name stages: checked examples from posts a Graphia variant read that
  tag a company (simpl_core `graphia.tag_examples`, row-store dataset
  `er_checked_examples`), each run through the name stages in shadow with the tag hidden
  (simpl_core `resolution.name_replay`, dataset `er_replay_outcomes`). Its result and a
  Markdown artifact (`er-name-replay`) give precision and recall, the stages in order and
  each mechanism alone per segment, with Wilson lower bounds; each mechanism's bound is
  recorded as `resolution.reading.replay_lower`. It calls no model, unless started with
  `judge=true` (and `record=false`): then the first `judge_sample` examples (1,500) go
  through the name stages and the judge in shadow (simpl_core
  `resolution.judge_replay`), the judge asked and paid (sub-process `judge_replay`),
  `judge_version` the ledger version it is asked under; the artifact is
  `er-judge-replay`.
- `gcp_open_graph_flow` (no schedule, started by hand) labels LinkedIn posts with
  llmgraph (LangChain's `LLMGraphTransformer`) once per teacher, as training data. A
  teacher is a model in one llmgraph mode, listed in
  `pipelines/open_graph/teachers.yaml`, asked through OpenRouter (every request on
  zero-retention routes that do not train on the posts), through Anthropic's own API
  (`backend: anthropic`, under the account's own data terms), or, locally only, through
  the `claude` CLI on the Claude plan of the person running it (`backend: claude_cli`,
  `claude_plan_opus_5_5`: no API key, the plan's own quota; `plan_usage.decision` caps
  its share of the plan's 5-hour and 7-day windows). Parameters:
  `source_keys` (required, post keys `p:<post id>`: v1 reads posts only, and a key of a
  kind with no pipeline stops the run before it marks anything), `teachers` (default:
  every teacher of the file with `in_default_run` true; `anthropic_api_claude_opus_5_5`
  runs only when named),
  `relabel` (default `false`), `batch_size`, `max_batches`. The ledger
  `open_graph.label_index` (migration 115) has one row per teacher and source: a pair
  already `stored` is skipped unless `relabel=true`. The agent framework walks policy
  `open_graph_root` (seed migration 116) and writes one Parquet row per post and
  teacher under `<ROW_STORE_URI>/training/open_graph/v1`, outside the row store's
  catalog; readers drop repeated `label_id` values and the rows with `parse_failed`
  (llmgraph could not read the teacher's answer; kept, not asked again). It needs
  `ROW_STORE_URI`, `OPENROUTER_API_KEY` when an OpenRouter teacher runs and
  `ANTHROPIC_API_KEY` when an Anthropic teacher runs; a missing key stops the run before
  it marks anything, and a key out of credit (OpenRouter's 402, Anthropic's "credit
  balance is too low") stops it with the claimed keys released. OpenRouter's costs are recorded by simpl_tracker's transport; an
  Anthropic request's cost is not recorded (a one-off run on a key SimpL does not pay).
  Its LangChain packages are in the optional Poetry group `open-graph`, so the
  deployment has its own image, `simpl-flow-open-graph`
  (`Dockerfile` build arg `EXTRA_GROUPS`); no other image carries them. The run turns
  LangSmith tracing off for its process before its first request, locally too, so no
  environment value can turn it on; its job command also turns it off with `env`,
  after Doppler's values. Locally: `poetry install --with open-graph`.
- The open graph Opus dataset is built from people's machines, not by the deployed flow:
  `python -m simpl_flow.pipelines.open_graph og-mark` adds random keys (posts `p:` and landing chunks `c:<host>#<part>`, mixed by `--mix`, the
  ICP's first with `--icp-first`) to the ledger, and `og-work` is one worker of one
  teacher: it claims due keys (250 a batch), labels them, writes one Parquet part per
  batch, posts and chunks together, to the dataset group's Parquet dataset (simpl_core's
  `parquet_dataset`, through the policy's Parquet sink, a `data_consumer`):
  `gs://simpl-processed-rows/distillation/<dataset group>/parts/`
  (`<UTC time>_<machine>_<8 random hex>.parquet`), settles, and with `--refill N` marks
  more when none is due. `og-work` merges the parts into the dataset while it waits out a
  plan pause and when it ends, with simpl_core's merge; `og-merge --group <group>` runs
  the same merge by hand, as a fallback. The dataset: `distillation/<group>/shards/*.parquet`,
  one row per `label_id`, shards of about 256 MB (closed shards never rewritten), listed
  in `distillation/<group>/manifest.json`: the manifest's shard list is the dataset;
  read those shards as one table (a merge writes its files under
  `distillation/<group>/tmp/` first and puts each in place whole). A part that does not
  read is skipped and left out of the manifest (`MergeResult.skipped`, `parts_skipped`
  in `og-work`'s summary). Parts are kept; the folders og-merge wrote before simpl_core
  took over are read and extended as they are. The two commands write to
  production only in `open_graph.label_index`; `og-work` reads the policy from
  production on a read-only connection: `open_graph_root` version 3
  (`WORKER_POLICY_VERSION`), whose seed (122) inserts it inactive, so the deployed flow
  keeps version 1; its `store` writes `label`'s rows to the Parquet dataset named as the
  group (`opus_llmgraph_v1`), and a worker of another group stops before it claims. Its
  publisher projects it once by hand
  (`scripts/project_open_graph_policy.py`); a worker never writes the policy.
  Teachers of one `dataset_group`
  (`opus_llmgraph_v1`: the API, OpenRouter and Claude plan Opus 5.5 teachers) share
  their keys: a key one of them labelled is not marked or labelled by another. On the
  Claude plan teacher, `--max-plan-usage[-5h|-7d]` caps the plan's windows and
  `--on-limit wait` waits out a refused call instead of stopping. Ctrl-C once stops a
  worker after its batch (part written, keys settled, dataset merged); twice stops it at
  once with its unsettled keys given back. Any number of workers may run at once; the
  README's *Open graph dataset from your machine* has the setup.
- Flow-runner autopilot sessions end `completed` when at least one company succeeded,
  `error` when the run raised or companies failed and none succeeded, and `stopped` when
  the run was interrupted: lease lost, run cancelled, or every company re-queued because
  the extension channel dropped. A dropped channel never makes an `error` session; the
  flow's result reports those companies as `requeued`. Read `error` sessions as real
  failures.
- `generate_opportunities_flow` works only ICPs someone receives, as defined by
  `sales_view.opportunity_recipient`: an active assignee, not on vacation and not an
  observer (`sales.user_observer`, set by SimpL staff), of a customer
  whose `metadata.is_active` is not `false`, of the ICP owner's customer (also active)
  or a SimpL identity with an open `sales.identity_loan` on that ICP for a customer on
  active pay per call. Each run deletes the non-manual
  opportunities nobody receives, and autopilot's candidate view applies the same rule, so
  deactivating a user, an ICP or a customer stops both without any other change.
- A **SQL signal** (`{"conditions": [{"table": "<schema.table>", "filters": ["<SQL>",
  …]}]}`) ANDs its raw filters, each in parentheses, with the ICP's companies
  (`restrict_to_icp`, default true): a filter's own `OR` stays inside it. After a
  signal's first full run, runs read only the rows changed since the last one
  (`updated_at`). On `sales_view.job_offer_with_location`, where `updated_at` is
  `COALESCE(job_offer.updated_at, created_at)`, that test runs on the base columns
  (`job_offer_updated_at`, `created_at`) so the `job_offer` indexes serve it.
- A **post signal** (`sales.icp_signal.filter_json`) searches the LinkedIn posts the
  posts index holds (`sales_posts`, through the query service) by topic, by keywords, or
  both: `{"mode": "all_match",
  "conditions": [{"collection": "sales_posts", "search_mode": "semantic" | "keyword" |
  "hybrid", "embedded_text": "<topic>", "similarity_threshold": 0.5, "keywords":
  ["series A", "seed round"], "keyword_match": "any" | "all", "date_range_days": 30}]}`.
  A company matches when one of its posts from the window:
  - `semantic` (the default when `search_mode` is missing): scores at least the
    threshold (cosine) against the topic;
  - `keyword`: contains any of the keywords (all with `keyword_match: "all"`): whole
    words, a phrase's words together and in order, case and accents ignored, no
    stemming;
  - `hybrid`: does both.
  The 0.5 / 30 / `any` defaults apply when a value is missing; there is no `min_matches`
  and any other key is ignored. The match's evidence is that post: `matching_objects =
  {"sales.post": {"count": 1, "ids": ["<sales.post.id>"]}}` (for a repost, the original
  post). The matcher embeds the topic itself, so a post signal stores no
  `embedding_vector`. Post signals are never SQL on `sales.post`.
- A **website signal** searches the companies' sites, as the landing search index holds
  them (`landing_pages`, through the query service), the same three ways:
  `{"mode": "all_match", "conditions": [{"collection": "landing_pages", "search_mode":
  "semantic" | "keyword" | "hybrid", "embedded_text": "<topic>", "similarity_threshold":
  0.5, "keywords": ["ISO 9001"], "keyword_match": "any" | "all"}]}`. A company matches when a chunk of its
  site's pages (legal pages left out) passes the mode's tests. Pages carry no date, so
  there is no window, and only sites the index holds can match (companies sharing a site
  share its match). The evidence is that chunk: `matching_objects = {"landing_pages":
  {"count": 1, "ids": ["<page url>"], "evidence": [{"url", "title", "section",
  "page_kind", "snippet"}]}}`, the snippet cut around the first keyword (the text lives
  only in the index, so it travels with the match). `page_kind` `site` is the site's
  template (menu, footer), shown at the home URL.
- A **website facts signal** tests what each company's site runs and shows
  (simpl_scraping's `sales.website` and `sales.website_technology`), as the website
  facts index holds it (`website_facts`, keyword-only, no embedding; through the query
  service):
  `{"mode": "all_match", "conditions": [{"collection": "website_facts", "technologies":
  {"names": ["PHP"], "risk": "past_eol"}, "site": [{"field": "uses_https", "op": "is",
  "value": false}], "keywords": ["ecommerce"], "keyword_match": "any"}]}`. The condition
  is simpl_core's (`search.website_facts`; every part, field and operator in its
  SKILL.md), and simpl_core's `check_condition` checks it before any save. A company
  matches when its site passes every part given: a site matches or not, with no score.
  It searches the signal's ICP companies only, never every site, and companies sharing a
  site share its match. On an ICP without filters (no company list) the signal fails:
  the run reports it and keeps its matches. The evidence is the site:
  `matching_objects = {"website_facts": {"count": 1, "ids": ["<host>"], "evidence":
  [{"host", "url", "technologies", "technologies_matched", "site", "keywords",
  "snippet"}]}}`: simpl_core's `website_facts_evidence` read from Postgres at match time
  (at most 10 matched technologies, worst first, without what moves on every sighting:
  `last_seen_at`, `seen_on_url`, the raw `evidence` text; `site` the tested facts; each
  part only when the condition has it), plus `snippet`, one line on what matched (e.g.
  `PHP 7.2.34, end of life 2020-11-30; security headers: no strict-transport-security`),
  which shortlists show as for a website signal. No score (`total_score` null). A
  condition with a `families` part (simpl_core 0.8.530: at least `min` of the problem
  families `names`; its save check refuses one until the website facts index served
  holds families) adds `families` to the evidence: `names`, `min`, `held`, and `facts`,
  per family strongest first, the technology rows and site values behind it, each with
  its `kind`, once, and without its `read_on` day (a sighting field); the snippet then
  begins `problem families: old platform (PHP 7.2.34 end of life 2022-11-28), dated
  (copyright year: 2017)`, at most 3 facts a family, a family Postgres no longer shows
  as `dated (no longer seen)`, and a technology a family shows is not named again; matcher
  v2's quote begins `problem families: old platform, dated`. A
  condition simpl_core can no longer read fails that signal the same way.
- An **include filter** (`sales.icp_filters.filter_type = 'include'`, wish_list
  `company.id IN ('…', …)`) names companies an ICP holds on top of its rules. The
  matcher upserts them in a separate pass with none of the ICP's clauses (a union, never
  ANDed), `match_source = 'included'`, under the same refresh timestamp. The
  `icp_match_fallback` supply takes included companies first and does not hold them to
  `min_company_score`; claimed connections, a missing LinkedIn id and exclusive-mode
  assignment still exclude them. The verification pool's current-filter recheck
  (`CompanyFilterCheck.fails_a_filter`) never skips them: a named company outside the
  rules is judged like any other (before 2.5.442 it was skipped every day, ENG-1358).
  Only the uuids are read out of the clause. simpl_api's company import writes it when a
  user adds a list to an existing target.
- In `exclusive` mode, `icp_match_fallback` companies are dealt like signals: one read
  for every seller's open slots, then one company per seller per round, in rank order
  (since 2.5.289). Before, the first seller in `opportunity_recipient` order was filled
  to their limit first, so a short verified supply left the others with nothing.
  `shared` mode still fills each seller on their own.
- **Team rules that say who writes** (since 2.5.372, ENG-1279): a customer's rule in
  `sales.responsibility` that says which sellers write to a kind of prospect ("Italian
  prospects: Giacomo or Patricia write to them") gives the companies it covers only to
  those sellers. Two agents of the `opportunity_writer_root` ledger (seed 205) read the
  rule's own words and the night's companies; a rule that only says who takes a kind of
  meeting moves no company. When they fail, the run hands out as before and warns.
- A Customer company (lead status 10) is parked like Monitoring (Raff, 2026-10-28): its
  signals are monitoring signals and can bring it back as a fallback opportunity, never
  recycled. Next to a connection that vetoes the company (Non sales, Meeting Booked or
  beyond, lost) it is only watched. A company imported with a `Dummy Imported`
  connection (an imported client list too) is watched, never proposed, except to an
  imported list that names it (below): its signals land
  in `opportunity.icp_signal_monitor` (the watchlist), but it is never a new or
  `recycled_fallback` opportunity, so autopilot never gets it either.
- A company where the team holds a Non sales connection (lead status 11: a person met
  for another reason) is a company already known: it is neither proposed nor watched.
  The flow autopilot never claims a person its user holds in Non sales, found at another
  company: their connection keeps its stage and gets no journey (`autopilot_root` 10).
- The flow autopilot searches each company's People tab with an ICP's short role words,
  `sales_outreach.autopilot_icp_search_words.primary_words` (at most 5; `reserve_words`
  at most 10, kept for rechecks), which it writes itself from the ICP's text under
  `autopilot_root` 17 and rewrites when that text changes. To correct them, write the
  words and set `edited_at` (and `edited_by`): autopilot never rewrites such a row.
  Empty `primary_words` means the ICP's first five `search_keywords` are searched. A
  monitored company's decision carries `metadata.reason_code` `no_role_match` (no role
  search found anyone) or `role_found_not_chosen` (the model chose nobody found).
- A company the flow autopilot monitored comes back for a recheck after 20 days, at most twice
  (`sales_outreach.autopilot_monitor_recheck`, `autopilot_root` 18): up to 10 open per seller,
  oldest first, searched with reserve words not tried there yet, never when someone of the
  team worked on the company since (a person, Customer, Non sales, an import, the placeholder
  moved). Its decision rows carry `metadata.recheck_attempt`; a claim moves the Monitoring
  placeholder to the claim's stage, so the company leaves Monitoring.
- A company where the team holds a Disqualified connection (lead status 12: met on a call,
  then ruled out by the seller) is never proposed again, neither new nor recycled; next to
  a client it is only watched.
- An ICP's **required company questions** (simpl_api, `sales_view.icp_required_question`) gate every
  source: a company is proposed only if its current answer (`sales.company_feature`) to each
  required question is the required yes or no; no answer is not a pass. Signals, monitoring
  signals, recycled companies and ICP match fallbacks (included ones too) are all filtered
  (`pipelines/opportunities/question_scope.py`); signals are still scored, saved and watched.
  simpl_api answers the questions at 22:00 UTC; the flow only reads them. ICPs without one
  are untouched.
- A company someone came to the customer's team **inbound** from (a connection with
  `origin = 'inbound'`, claimed or not, not released, read on its own `company_id`) is
  never proposed to an ICP list, neither new, recycled nor as a match fallback, named
  companies included (Raff, 2026-11-11): that person is already interested, so nobody
  pitches their colleagues (`connection_scope.came_in_inbound_sql`,
  `CameInInboundRepository` for signals; the run summary logs `came_in_inbound_count`).
  Signals are still scored, saved and watched.
- A company on an active **imported list** (an ICP whose membership is a deterministic
  `imported_list` filter asking for company ids, simpl_api's "work this list" import;
  migration 253, `sales_view.imported_list_company`) is reserved for that list from the
  day it is imported: the customer's other ICPs never propose it (new, monitoring,
  recycled, match fallback; `connection_scope.reserved_for_another_list_sql`,
  `ImportedListRepository` for signals; the run summary logs `reserved_by_list_count`).
  The list itself works the companies the team had parked at Monitoring or Customer with a
  placeholder connection when it was written, imported clients included, until it took them
  (they entered the customer's company pool for it, or the autopilot decided on them); a
  company parked after the list was written, a placeholder at any other stage or a real
  person's claimed connection still holds it. The placeholders are never written.
- Opportunity sources (`opportunity.icp_signal_opportunities.source_type`): `new_signal`,
  `recycled_fallback` (a company the customer already worked, proposed again; called
  `fallback_monitoring` before 2.5.69), `icp_match_fallback`, `manual`. With the
  fallback strategy `reassign_stale`, a recycled company goes only to a seller who never
  had a connection there, once its connections are quiet for `min_age_days` and nobody
  replied; offering it cancels the planned follow-ups (`planner-follow-up-check`)
  still pending on its connections.
- Discord alerts: agent framework failures, autopilot per-user failures and
  opportunities per-ICP failures post to #warning once per failure, and a failure that
  keeps recurring edits one message and escalates to #error after an hour. Dropped
  extension channels never alert. A run cancelled from outside posts
  `agent_framework.run.cancelled`; a lost autopilot lease posts
  `autopilot_flow.lease_lost` instead, with when the lease expired and when it was
  found gone, and the walk it stops stays silent.
- Document required environment variables when adding a new provider, deployment, or integration.
- Configuration and secrets are supplied by Doppler (project `simpl_flow`) as plain environment variables; the service reads them through `simpl_flow.config.Config` / `SecretManager`. Prefect blocks are not part of the configuration contract.
- Treat `prefect.yaml` as production deployment configuration: image tags, schedules, resource limits, and concurrency limits affect live workflows.
- Prefer calling stable services or flows rather than importing flow-local models/contracts into another repo. Promote shared contracts to `simpl_core` first.
- Treat existing flow-local models and services as legacy unless they are clearly deployment-specific. If a change makes them more generally useful, move or recreate the shared contract in `simpl_core`.
- New reusable models, DTOs, repositories, and services should normally start in `simpl_core`, not `simpl_flow`.

## Common pitfalls

- Do not run deployment commands unless the user explicitly wants deployment.
- Do not add one-off database access patterns when a repository/service boundary exists.
- Do not bypass Prefect conventions for retryable/scheduled workflow behavior.
- Do not commit provider credentials or local `.env` values.
- Do not add unbounded scraping, LLM, database, or provider fan-out. Every batch/worker loop needs an explicit cap.
- Do not add raw SQL in flow entry points or bot orchestration; isolate database-specific logic in repositories/importers.
- Do not import flow-local legacy models/services from other repos as a shortcut; promote the shared piece to `simpl_core`.

## Testing

```bash
conda activate simpl_flow
poetry install
poetry run pytest
poetry run ruff check .
```

## What this service does NOT do

- Does not expose the platform HTTP API. That is `simpl_api`.
- Does not own reusable business primitives. Put those in `simpl_core`.
- Does not own frontend user experience. Use the frontend repos.
- Does not train on the open graph corpus. `open_graph_flow` writes the Parquet labels; the loader and the training belong to the training side.

## Where to go next

- Source: `https://github.com/simpl-techs/simpl_flow`
- Flow code: `src/simpl_flow/flows`
- Pipeline code: `src/simpl_flow/pipelines`
- ROI ingest: `src/simpl_flow/pipelines/roi` (Revolut → `roi.transactions` daily at 03:15 UTC with payer, MCC, type and FX fee like the CSV statement, EUR legs only; the sync rewrites every line of its window, so a backfill of older months passes `window_to` (ISO) and writes only the lines booked before that day, leaving later lines with the statement names their ROI vendors are keyed on; A-Cube → `roi.issued_invoices`, every invoice SimpL transmitted (`type` 0) with its SDI status (`waiting`, `sent`, `delivered`, `not-delivered`, `rejected` with SDI's reasons from the rejection notice, asked once per document even when it lists none, best effort: one A-Cube cannot answer for is asked again next run) and the stored rows' status moved forward; → `roi.revenues`, only the sales SDI accepted by simpl_core's D11 rules (`counts_as_revenue`: SimpL the seller, not a TD16-TD29 self-invoice, delivered or not delivered, never while waiting for SDI), with a taxable amount, an invoice sent twice counted once by fiscal key: a supplier invoice or a self-invoice is never revenue, and an existing revenue row is never rewritten; the same nightly run stores the supplier invoices A-Cube received for SimpL in `roi.supplier_invoices`, and, each step running whatever the others did, fails at the end naming every problem: a document it cannot read, a failed step, an accepted invoice read as rejected). Classification runs in simpl_api's nightly `roi_vendor_rules` job, not in `apply_rules_flow` (old text rules, never deployed)

- ROI ingest: `src/simpl_flow/pipelines/roi` (Revolut → `roi.transactions` daily at 03:15 UTC with payer, MCC, type and FX fee like the CSV statement, EUR legs only; the sync rewrites every line of its window, so a backfill of older months passes `window_to` (ISO) and writes only the lines booked before that day, leaving later lines with the statement names their ROI vendors are keyed on; A-Cube → `roi.issued_invoices`, every invoice SimpL transmitted (`type` 0) with its SDI status (`delivered`, `not-delivered`, `rejected` with SDI's reasons from the rejection notice, asked once per document) and the stored rows' status moved forward; → `roi.revenues`, only the sales that count by simpl_core's D11 rules (`counts_as_sale`: SimpL the seller, not a TD16-TD28 self-invoice, not rejected), with a taxable amount, an invoice sent twice counted once by fiscal key: a supplier invoice or a self-invoice is never revenue, and an existing revenue row is never rewritten; the same nightly run stores the supplier invoices A-Cube received for SimpL in `roi.supplier_invoices`, and fails, after importing the rest, naming any document it cannot read or any status that would move backwards; it is the one importer of received invoices, also those A-Cube downloads from the Cassetto fiscale, and dates them by A-Cube's `created_at` only when stored before A-Cube's first Cassetto download job, since /invoices does not tell an SDI delivery from a download, so later ones keep `received_at` empty; a buyer named only by SimpL's codice fiscale is SimpL; the self-invoices (TD16-TD29) among them go to `roi.issued_invoices` instead (simpl_core `cassetto.destination`), in a transaction of their own so a failure there keeps the supplier invoices, `consegnata` when SDI delivered them to A-Cube, `nel_cassetto` when downloaded; the run then stores where A-Cube's Cassetto download stands in `roi.cassetto_status` (`non_attivo` on 403, `non_pianificato`, `attivo` with the last completed job, `errore` with A-Cube's reason, also on a malformed answer, keeping the subscription end and last download read before; never fails the run on its own) for the Invoices page; `roi-acube-cassetto-flow`, schedule off until A-Cube enables the paid download, only reads A-Cube and fails naming the cause when the download is off (403), expired, its last job failed or none finished in 2 days, or no received invoice came in 35 days; `python -m simpl_flow.pipelines.roi.acube_cassetto status|assign|schedule [--archive] [--apply] [--force]` reads or, only with `--apply`, writes, printing its preconditions on the dry run). Classification runs in simpl_api's nightly `roi_vendor_rules` job, not in `apply_rules_flow` (old text rules, never deployed)
- Financials: `src/simpl_flow/pipelines/financials` (Revolut → `financials.ledger` daily at 03:00 UTC, then the balance Revolut reports → `financials.account_balance`, source `revolut_api`, one row a day, plus the ledger sum of each account `GET /accounts` does not list as active, such as a savings vault; simpl_api's ROI Summary reads it as cash, the ledger's drift beside it)
- Internal conventions: `.agent/INTERNAL.md`

## LinkedIn inbox and sends from the server

`flows/linkedin_server_sync_flow.py` runs simpl_core's `services.linkedin_messaging` for the
seats whose LinkedIn work runs on the server (`extension_proxy.seat_executor`), through each
seat's own browser and the LinkedIn proxy. The logic is core's.

- `gcp_linkedin_inbox` (every 5 minutes): one inbox walk, `run_inbox_walk` (3 minutes at
  most).
- `gcp_linkedin_sends` (every 5 minutes): up to three `run_sends_tick` a minute apart (per
  seat: settle what reads saved, then at most one message or invitation); no tick starts
  past 130 s into the run. A Cloud Run job takes about a minute to start inside the
  deployment's slot, and a run still going when the next is due cancels it (`CANCEL_NEW`).
- `gcp_linkedin_connections` (every 10 minutes): one `run_connection_sync` (new connections
  filed and moved on to Connected, and the count of sent invitations).
- Each run ends with the proxy alerts (`post_linkedin_proxy_alerts`), also when its work
  raised, so they are checked whichever schedule is on.

All three ship with their schedule off. This repo is relocked on a simpl_core that has
`services.linkedin_messaging` (the core PRs of the server-side sync, merged) before the
merge: on main's lock the module does not exist and the flows fail at import. They are
switched on only after their proxy operations are enabled (simpl_core 20261211180000,
20261211180100 and 20261211180200) and simpl_api's queue and unconfirmed-send migrations
(20261211150000, 20261211160000, 20261211160100) are applied.

## Journey email authorization

A provider call requires both `outcome=allow` and `status=RUNNING` from the final check. Core migration `20261217100000_precautionary_hold.sql` enforces temporary holds and rejects stale queued work. Each retry and fallback to a new thread must recheck. A refusal leaves the database decision in place.
