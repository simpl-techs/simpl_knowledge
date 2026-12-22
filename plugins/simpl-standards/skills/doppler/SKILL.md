---
name: doppler
description: Org-wide Doppler secrets at simpl — local DOPPLER_TOKEN + doppler run, maintainer handoff for new env vars, Cloud Run GCP secrets, Vercel Sensitive sync, Prefect token blocks. ALWAYS consult before adding environment variables, writing .env.example, telling a developer how to run locally, or deploying a service that needs secrets. Use when the user says "env var", "Doppler", "secret", ".env", "doppler login", "Cloud Run env", or "how do I get the API key". ALWAYS consult before running anything that calls a model locally or in a test — which key to use, since production model keys run only in production.
---

# Doppler (org secrets)

> **Auto-distributed via simpl_knowledge. Edit it in `simpl-techs/simpl_knowledge`, through a pull request.**

One Doppler project per main repo: `simpl_api`, `simpl_ops`, `simpl_google_extension`, `simpl_flow`, `simpl_outreach`, `simpl_sales`, `simpl_dashboard`, `simpl_scraping`. Each has configs `dev`, `stg`, `prd`; local always uses `dev`. Shared keys come from Doppler. Generic helpers: `scripts/doppler/` in a `simpl_knowledge` clone (not `workspace/scripts/`).

## Local setup

1. Install the [Doppler CLI](https://docs.doppler.com/docs/install-cli).
2. Ask **Raff, Iacopo or Flavio** for a **read-only service token** for this repo's Doppler project, config **`dev`**. One token = one project. Never a `prd` token: no one gives a developer one.
3. Put it in the gitignored `.env` as `DOPPLER_TOKEN`, or pass the file to `scripts/doppler/setup-dev.sh`. Once the keys are in Doppler, `.env` holds only `DOPPLER_TOKEN`.
4. Locally, always force `--config dev`. The checked-in `doppler.yaml` points at `prd` (images, admin): without the flag a `dev`-only token fails or the run points at production.

```bash
doppler run --config dev -- poetry run pytest
doppler run --config dev -- npm run dev
```

Check: a process started this way sees the shared keys, and `.env` holds only `DOPPLER_TOKEN`.

## Model keys: production keys only in production

Each provider's bill tells production from tests only by the API key. The cost ledger also counts a call that ran on a laptop or in CI as a test, but only when it went through `simpl_tracker`. A test run with a production key lands in production's bill, and nobody can say where the money went.

- A model key (the list is `scripts/doppler/model-keys.txt`: OpenAI, OpenRouter, DeepSeek, Cheaper Inference, Anthropic, Gemini, Azure OpenAI; Nebius and AssemblyAI keep one shared key by decision) has two different values: the production key on `prd`, and a separate key created at the provider on `dev` and `stg`.
- The `prd` key runs only in production: Cloud Run, Vercel Production, Prefect deployments, scheduled GitHub workflows. Never on a laptop, in a test, a local script, a backfill, a notebook, an eval, a trial of an agent or a prompt, or an agent session, not even for one call. A one-off job run from a laptop on production data is still a local run: dev key.
- Every local run and every test calls models with the `dev` key (`doppler run --config dev -- …`).
- If `dev` has no key for the provider you need, or the one it has is the production key: **stop and ask Raff, Iacopo or Flavio for a dev key.** Do not copy the prd key, do not run with `--config prd`, do not use a personal key or any key outside Doppler. Waiting for the key is the right outcome; a test paid with the prod key is not.
- Every call, local ones included, goes through `simpl_tracker` with its process and sub-process (`state-and-persistence`, Observability).
- A dev key is another key, not another wallet: at OpenRouter, DeepSeek and OpenAI all our keys spend one balance per provider, the one production runs on. Before a long eval or a batch of agent trials, estimate the run's cost and read the balance with the dev key: `GET https://api.deepseek.com/user/balance`, `GET https://openrouter.ai/api/v1/credits` (403 on some projects' keys). OpenAI has no such call for a key. Where you cannot read it, ask Raff, Iacopo or Flavio before you start, never a stronger key. Stop if the run would leave production short.

Maintainers:

- Create the dev key at the provider, named `<project>-dev` there. Collect the values in a private file outside any repo (`~/.simpl/dev-model-keys.env`, one `project/KEY=value` line each) and load them with `python3 -I scripts/doppler/check-model-keys.py --load <file>`: it writes dev (and stg when it exists), refuses any prd value, then runs the check. For one key: `scripts/doppler/set-secret.sh KEY dev,stg` (refuses the project's prd value).
- `set-secret.sh` writes a model key on `prd` only unless you name the configs; `mirror-prd-to-dev.sh` never copies model keys.
- `python3 -I scripts/doppler/check-model-keys.py` lists every dev/stg config that still holds a production model key (fingerprints only, exit 1 when it finds one). Run it after any change to model keys.
- A new model provider: add its key name to `model-keys.txt` in the same change.

## New env var (not in Doppler yet)

Developers have no dashboard, so:

1. Add the key to the local gitignored `.env` so work can continue.
2. In the PR, list for the maintainer: name, purpose, required/optional, configs (`dev` and whether `stg`/`prd`). **No secret values in the PR.**
3. The maintainer writes the key in Doppler, then publishes (Vercel sync / new Cloud Run revision / `prefect deploy`).
4. The developer **deletes** the key from `.env`, leaving `DOPPLER_TOKEN` + `doppler run`. A leftover key makes local and team configs drift.

A PR that introduces an env var is **not done** without that maintainer block.

## Runtime

**Vercel** (`simpl_sales`, `simpl_dashboard`): Doppler → Vercel integration, config `prd` → Production, variables **Sensitive**. That is enough: do not mount GCP secrets. Do not sync Preview (free-plan sync slots). Redeploy after the first sync.

**Cloud Run**: the container env is only `DOPPLER_TOKEN` (CLI contract); app secrets are never Cloud Run env vars. The token comes from a **per-service** GCP Secret Manager secret, never (re)use a generic secret named `DOPPLER_TOKEN`: API `SIMPL_API_DOPPLER_TOKEN`, Ops `SIMPL_OPS_DOPPLER_TOKEN`, Proxy `SIMPL_PROXY_DOPPLER_TOKEN`. Check that each service mounts its own. Deploy with `--clear-env-vars --set-secrets DOPPLER_TOKEN=<that-secret>:latest`. The image entrypoint is `doppler run` (new services copy `library-repo-template/scripts/doppler-entrypoint.sh`). Cloud Run reads Doppler at revision start, so a value changed in Doppler reaches it only with a new revision (redeploy).

**Prefect**: one Secret block per token (`doppler-token-flow`, `doppler-token-outreach`, `doppler-token-ops`). Everything else lives in Doppler.

## Maintainer scripts

From a `simpl_knowledge` clone, after workplace `doppler login` (maintainers only):

- `scripts/doppler/setup-dev.sh`: for developers (no login needed), scopes a `dev` token to the current directory.
- `scripts/doppler/create-tokens.sh`: creates read-only tokens from `projects.txt` / `prd-runtime.txt`.
- `scripts/doppler/set-secret.sh KEY [configs]`: writes one key onto every project in `key-targets.txt` (prd, dev, stg, or only the configs after `@`, e.g. `KEY@prd`; model keys prd only unless configs are named). Use it, not a one-off script per vendor key.
- `scripts/doppler/gcp-secret.sh`: Secret Manager + IAM; `SERVICE`, `SECRET_NAME`, `TOKEN_FILE` required.
- `scripts/doppler/prefect-blocks.sh`: Prefect Secret blocks from `*-prd` token files.
- `scripts/doppler/mirror-prd-to-dev.sh`: copies `prd` → `dev`, except `@prd` keys and the model keys (dev keeps its own).
- `scripts/doppler/check-model-keys.py`: lists dev/stg configs holding a production model key.

`DISCORD_COST_TRACKING_WEBHOOK_URL` is `@prd` in `key-targets.txt`: in `dev`, every local run would post its cost-tracking gaps to the production channel. To rotate it: `scripts/doppler/set-secret.sh DISCORD_COST_TRACKING_WEBHOOK_URL`, then the `simpl_tracker` repository secret, then redeploy the Cloud Run services (they read Doppler at revision start).

## Rules for agents

- Open this skill before adding an env var, changing `.env.example`, or instructing how to run a service.
- Never tell anyone to run `doppler login` (workplace login is only the three maintainers), and never tell a developer to open dashboard.doppler.com. Say: ask Raff / Iacopo / Flavio for the project's `dev` token.
- Local run: `doppler run --config dev -- …`. Do not invent a second secrets runtime.
- Never call a model locally or in a test with a production key. A missing or production-valued dev model key is a question for Raff / Iacopo / Flavio, not a reason to use `--config prd` or a key of your own (see "Model keys").
- `.env.example` is `DOPPLER_TOKEN` (and comments pointing at the README catalog). Do not dump every secret name as if developers fill them by hand.
- The README still catalogs every var the code reads (see `repo-docs-consistency`). The catalog is documentation; Doppler is the store.
- Never print tokens. Never commit `.env`. Never put secret values in git, skills, PRs or commits.

## Not covered here

- Per-repo `doppler.yaml` and already-deployed `scripts/doppler-entrypoint.sh` copies stay in each repo (Docker COPY must stay in the image context).
- Flow-only inventory scripts (`check-doppler-parity.py`, `doppler_inventory.py`, `seed-doppler-from-prefect.py`).

## Pointers

- `coding-standards`: hub routing.
- `python-environment`: Conda/Poetry; run via Doppler.
- `repo-docs-consistency`: README catalog + PR maintainer note.
- `team-onboarding`: CLI + token handoff.
