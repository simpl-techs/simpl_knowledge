---
name: git-workflow
description: ALWAYS consult before editing a repo, creating or switching branches, committing, opening a PR or changing a version. Each task requires a new branch and a new pull request. Ask before reusing either. Use `simpl-checks ready` to see whether automation sets the version after merge or the PR bumps PATCH. MINOR/MAJOR require written justification. Covers contributor risk lanes and how to watch the automatic simpl_api deploy after merge without starting or retrying it.
---

# Git workflow

## Agents must create a new branch and a new PR for each task

This applies in every repo you change, even for one-line fixes, docs and tests. Only the user can choose to reuse work for a new task.

1. Before editing, check local branches (`git branch --list`), live remote branches (`git ls-remote --heads origin`) and all open PRs, including drafts and forks. Check the scope of any potential match. To list every page, run

   ```bash
   gh api --paginate 'repos/{owner}/{repo}/pulls?state=open&per_page=100' --jq '.[] | [.html_url, .head.label, .title] | @tsv'
   ```

2. **No match** — create a new branch from the latest base before editing. Open a new PR against that base when ready. Do both without waiting for a separate request.
3. **A branch or PR fits** — name the branch, link the PR if any and explain why it fits. Ask “Should I continue there or create a new branch and a new PR?” Wait for an explicit choice before creating a branch, switching or editing. Silence and the current checkout never imply permission.
4. If the user chooses new, follow step 2. If they choose reuse, work on the selected branch and update its open PR. If it has no open PR, open a new one.

Keep fixes from review or CI on the same task's branch and PR. For a new task, start at step 1 even if the previous PR is still open.

## Agents: start from the latest code (every repo, before any change)

- Before the first edit in a repo, and before reading one to answer how it works, run `git fetch origin` and check `git status -sb` (it shows `behind N`). Local checkouts go stale fast: on 2026-10-19 a `simpl_knowledge` checkout was 189 commits behind `main`.
- On a clean base, run `git pull --ff-only`. On your own branch chosen for reuse, run `git pull --rebase` if it tracks a remote branch.
- If the checkout has someone else's changes or belongs to another session, leave it untouched. For a new branch, use a separate worktree (`git worktree add --no-track -b <branch> <path> origin/<base>`) and say so. For reuse, coordinate with the user before editing a branch in use elsewhere.
- Never use `git stash` to set work aside for a check: all worktrees of a repository share one stash list. On a clean tree it saves nothing, and `git stash pop` then applies another session's entry to your files. To compare with the base, read `git show origin/<base>:<path>` or use a detached worktree. If a pop brought in foreign changes, restore only your own worktree and never drop the entry.
- Repos you only read for context (a library, the API behind a page) need the same fetch, or you describe code that is no longer there.
- Before a commit, push or PR: fetch again and rebase on the base if it moved.

## Agents commit, push and open the PR

- Stage only this task's changes, inspect `git diff --cached` and commit. Follow `change-loop` for checks and review before pushing.
- Push the work branch, open or update the PR as chosen above and give the user its link. Who says when it merges depends on its colour: `change-loop`, *Who says merge*. Opening a PR grants no permission to promote it to another branch.
- Before reporting the task complete, account for every local change you made in every repository and release line. Run `git status --short --untracked-files=all` in each task worktree. Compare `git rev-parse HEAD` with `gh pr view --json url,baseRefName,headRefOid,state` on each work branch. Verify the base, the pushed commit and the PR state. Include every PR link in the handoff.
- After an interruption or a local preview, resume from the task's worktrees when implementation is authorized. Recheck the current workflow and finish any missing commits, pushes and PRs without waiting for another request. Leave unrelated edits alone. Respect an explicit request to keep the work local.
- If publication is blocked, report the exact blocker, the worktree path, the branch or detached commit and what still needs to reach a PR. Keep the task open until those changes are accounted for.
- Commit messages may end with a `Co-Authored-By: Claude …` trailer. No other generated-by lines (e.g. "🤖 Generated with Claude Code").
- In simpl-techs repos a git hook from `team-bootstrap.sh` adds `Simpl-Rules: <sha>` to each commit whose message comes from `-m` or `-F`, and to merges (not to rebases or cherry-picks): the simpl_knowledge commit the machine's rules came from, so a break can be traced to stale rules. It names no tool. Never write it yourself and never remove it.
- Never invent Linear or GitHub issue ids in commits or PR bodies.

## Branches and flow

- `main`: production, protected. `dev`: integration, cut from `main`. `staging`: pre-prod in repos with a longer release flow, cut from `dev`.
- Use `<type>/<short-slug>` with the Linear id first when there is one (`bug/eng-855-discarded-draft`). Use `feature/`, `bug/` (non-urgent fix), `hotfix/` (urgent production fix), `chore/`, `docs/`, `refactor/` or `test/`.
- Use `dev` as the base when it exists, otherwise `main`. The user may choose `main` as the base even when `dev` exists. Never branch from another work branch.
- After review and merge, the release flow is `dev` → `main` in simple repos or `dev` → `staging`, validation, then `staging` → `main`.
- `hotfix/` may branch from `main`; after merging into `main`, merge back into `dev` (and `staging` if it exists) to keep history aligned.
- No force-push to shared branches (`main`, `dev`, `staging`, release branches). No direct commits to them: always a PR, in `simpl_knowledge` too (since 2026-12-09; from 2026-09-24 its changes went straight to `main`). There only the automated pushes land on `main` directly: a library's `SKILL.md` sync, already reviewed in that library's PR, and the regenerated Cursor rules. A `simpl_knowledge` PR bumps the plugin version and passes `scripts/ci/validate-agent-infra.sh` and `node --test tests/*.test.js`, which its CI runs again. Do not amend a commit already pushed to a shared branch without flagging it to reviewers.

## Commits (Conventional Commits)

```
<type>(<scope>): <imperative summary, lowercase, no period>

<optional body: why, wrapped at 72 chars>

<optional footer: BREAKING CHANGE: … | Closes ENG-123 | Refs ENG-123>
```

Types: `feat`, `fix`, `chore`, `docs`, `refactor`, `test`, `perf`, `build`, `ci`. E.g. `feat(tracker): add batching for high-volume events`, `fix(api): handle null user_id in login endpoint (ENG-557)`. Footer `Closes` = the change resolves the issue; `Refs` = related, the issue stays open.

## Pull requests

- Title = the squash-merge commit message. Squash merge only: no rebase-merge, no merge commit.
- Body from `.github/pull_request_template.md`: What · Why (ticket or context) · How to test (steps a reviewer can run) · Agent context touched? (`.agent/SKILL.md` if the public API changed, `.agent/INTERNAL.md` if conventions changed).
- Under ~400 lines gets same-day review; split bigger PRs.
- The version follows `## Versions` below: left alone where it is set after the merge, bumped where the repo is not switched yet.
- Agents: after a merge you ran, or lanes ran for you, succeeds, delete the PR's branches. Remote: GitHub deletes it on merge ("Automatically delete head branches" is on in every active repo); if it is still there, `git push origin --delete <head>`. Tracking ref: `git fetch --prune`. Local: `git branch -D <head>`, only if the branch is not checked out (here or in another worktree) and its tip equals the PR head (`gh pr view <n> --json headRefOid`); a checked-out branch stays, say so. Never delete `main`, `dev`, `staging` or release branches (e.g. the head of a `dev` → `main` PR). Do not use `gh pr merge --delete-branch`: it checks out the base branch when you are on the PR branch.

## Migrations and seeds

A migration number and a config-ledger seed version are taken once, across `main` and every open PR.

- A new migration takes the next number free on `main`, on the PR's base branch and on every open PR (`gh pr list --json files`). Its rollback shares its number.
- A seed (a migration that inserts into `agent_framework.config_versions`) takes the next ledger version free on the same three.
- Before you write a seed or say in which order to apply seeds, read what production runs: `SELECT version, parent_version, is_active FROM agent_framework.config_versions WHERE config_key = '<key>' ORDER BY created_at DESC LIMIT 5`. The active version can come from an open PR while `main`'s newer seeds were never applied, and a seed cut against a parent that is not registered raises.
- When another PR merges first with your number or version, renumber yours before merging.
- In simpl-outreach, when `main` gains a newer seed while your PR is open, regenerate yours on it, never only renumber it: a seed is a delta pinned to its parent's hash, and git shows no conflict on it. Only while yours is applied nowhere: remove the old seed and its rollback, then run `scripts/generate_policy_ledger_migration.py` as you did for it (the same `--config-key`, and `--no-activate` if it had it) with the next free `--number` and `--version` and `--parent <main's newest>`.
- `simpl-checks ready` and the PR's lanes post `migration-number-collision` and `seed-version-collision` when one is taken. Why: simpl-outreach#352 and #408 both used migrations 226 and 228 and ledger version v2.0.0.198, and each passed on its own.

## Agents: simpl_api deploys itself

Every push to simpl_api `main` starts its Cloud Build trigger, which builds the image and deploys the Cloud Run service `simpl-api`. After a merge, Google does the release. The agent only watches it.

- Never start, retry or re-run a simpl-api deploy (`gcloud builds triggers run`, `gcloud builds submit`, `gcloud run deploy`, a build retry). Never change the service, its traffic or its revisions.
- Watch the check run `rmgpgab-simpl-api-…` on the merge commit (`gh api repos/simpl-techs/simpl_api/commits/<sha>/check-runs`): about 15 minutes. Then confirm the serving revision runs the merge commit: its image is tagged with the commit, not the version.
- If the check fails, tell the user, with the build's error line. Do not try again on your own.

Why: on 2026-11-11 agents retried simpl-api deploys on top of the automatic ones. The releases were already failing because the project's Cloud Run CPU quota in europe-west4 was full, and every extra deploy only added another failed revision (Raffaele, 2026-11-11).

## Contributors and risk lanes (people outside engineering)

Raffaele's decision, 2026-11-06: people outside engineering may fix bugs and add small features with their own agent, never with a way to break production.

- **Who.** GitHub team `contributors`: Luca (`LucArryn`), Davide (`dado-ops`) and Sara (`saradematteo`). Team `core` is the five developers (Raffaele, Flavio, Iacopo, Nicolò, Jackie); they decide themselves when to self-approve.
- **Always a PR.** Every non-archived simpl-techs repository requires a PR with one approval from team `core` on `main` (rulesets `main-via-pr`, or `no-direct-commit` on simpl_api, simpl_core, simpl_desk, simpl_agent_sandbox). Core members bypass; anyone else, a new org member included, is limited by default. Never add a contributor to a bypass list. A new repository gets the `main-via-pr` ruleset.
- **Lanes** (every repository with `.github/workflows/lanes.yml`): the `simpl-lanes` app gives every PR a colour, whoever opened it (`every_author` in simpl_devops `policy/settings.toml`), as one comment with the verdict and the status `simpl/lane`. Path rules set the colour and the diff scan may raise it; a file whose diff only moves the version or internal `simpl-*` pins counts as green (in simpl_knowledge and simpl_devops nothing is green: there it is yellow, and so are docs and tests); the model review that could raise it too was removed on 2026-12-10, and the review of a change is now its author's agent's, before the push (`change-loop`). Rules and README: `simpl-techs/simpl_devops`. What follows is what the colour means for a contributor's PR.
  - **Green**: page look, copy, styles and images, tests, docs, a version bump. Merges on its own once the repository's `checks` passed on the PR's last commit and the PR is out of draft; the Vercel deploy hook then publishes it.
  - **Yellow**: server code, logic and data; a migration that only adds; Prefect settings and test config; a page change that adds or changes a call that saves, deletes or sends; a skipped or deleted test; more than 400 lines or 20 files; anything unclassified. A core developer approves it.
  - **Red**: customers' money (billing, Stripe, call prices, invoices), sends to leads or customers, login, roles and «view as», a migration that removes or rewrites data or opens access, what gets built, tested and merged (`.github`, a new or re-ranged dependency, images, build config; a lock file that only moves libraries it already had is yellow). Core does it, or pairs on it.
  - A repository without lanes: a contributor's PR there always waits for a core approval.
- **An agent working for a contributor:** works on a branch and opens a PR, marked ready (not draft) only when done; keeps a PR small and in one lane (a page change apart from the server change it needs); reads the `simpl-lanes` comment and tells its person the colour and what happens next; never changes `.github`, tests or config to get a lower colour or a passing check, and never asks for a bypass. A red change is said as red, and a core developer is involved before writing it.
- **Developers:** approve a contributor's yellow or red PR when GitHub asks team `core`. Their own PRs get the colour and the verdict too, and merge with the label `simpl-merge` once it says `merge`: the agent adds it to a green or yellow PR by itself, and to a red one after its person said yes (`change-loop`, *Who says merge*). In simpl_sales and simpl_dashboard `checks` used to skip them, and lanes read the skipped run as a `fix`: a PR there still showing "checks run: skipped" was last pushed before `checks` covered every author, so push again.

## Agents: Linear

- Before implementing, or at least before proposing a commit message, search open Linear issues by meaning against the user's request (title, description, `ENG-123`) with the Linear MCP (`user-linear`) or CLI.
- Clear match: the id goes everywhere the work is named, so the issue tracks it: the branch (`<type>/eng-123-<slug>`), every commit (footer `Closes ENG-123` if it resolves the issue, else `Refs ENG-123`), the PR title (`fix(scope): … (ENG-123)`, which becomes the squash commit) and the PR body (`Closes ENG-123`). In the same turn you finish substantive work or hand off, comment on the issue once per milestone: **What** (files/areas, resulting behavior), **How** (approach), **Why** (root cause, rationale), links (PR, SHA) only if they exist.
- After the merge: read the issue. Linear's GitHub integration links a branch, commit or PR that names the id and moves the issue to Done when a `Closes` PR merges; whatever it did not link (the PR, the merge commit), attach with the issue's links. Once the work is merged and live, with its follow-up steps done (migrations, skill syncs), set the issue to Done yourself if it is not already. Not before, not for work only partly done, and never change the assignee unless asked.
- Before you set a Linear issue to Done, list its sub-issues. Closing a parent can mark its open sub-issues Done too, even one never started, and they drop out of every open-work view. While one is still open, keep the parent open or move that sub-issue off it. If you find one closed this way, put it back in its earlier state and say why in a comment.
- No match: before going further, ask once per task whether to open an issue, proposing title and team. Create it only on an explicit yes in the current turn, then treat it as the match. No or no answer: proceed without a ticket and do not ask again.
- Linear unreachable: proceed without a ticket reference and say so in chat; never claim you commented.

## Versions

**The version counts merges to `main`, and automation sets it after each merge, never the PR.** Every repo works this way once it is switched; the switch goes repo by repo since 2026-12-09.

- **Goal: a merge conflicts only in code and tests, never on the version.** Git conflicts where both sides change the same or neighbouring lines, so in a switched repo:
  - **The version is written once**, in `pyproject.toml`, `package.json` or a plugin's manifests. `__version__` reads the installed package (`importlib.metadata.version`) instead of keeping a copy.
  - **A PR never edits that line**, at any level. After each merge, the repo's `.github/workflows/version.yml` takes one step on `main`; two merges give two steps.
  - **The line is fenced**: the line under it is a fixed comment ("set after each merge…"). Leave it as it is, so a PR editing the next field still merges with a step.
- **MINOR and MAJOR are asked for with a label** on the PR, `version: minor` or `version: major`, with the sentence under `## Why` (rules below). The step reads the label after the merge.
- **Which repos are switched:** simpl_devops `policy/<repo>.toml` (`version = "after_merge"`), and nowhere else. Do not keep a list. `simpl-checks ready` tells you for the repo you are in:
  - `version-set-after-merge`: switched, and your PR changed the version: set it back to the base's (for MINOR or MAJOR, the label instead).
  - `version-already-used`: not switched yet: bump as below, to a version no other open PR has.
- **The step moves every copy in one commit**: the `pyproject.toml` version, a literal `__version__`, and each `prefect.yaml` image tag. Deploy a Prefect repo from `main` only once the `chore(version): …` commit is there: before it, main holds the new code under the previous tag, and a deploy pushes it over the image the deployments run. So a Prefect repo switches only once its deploy refuses any other commit (simpl_devops README, *Versions after the merge*).
- **Before you apply a deploy by hand to a shared Cloud Run worker pool, look again at what runs there.** Right before the apply, not before the build: `git fetch origin`, then compare your version with `origin/main` and with the pool's image and latest revision (`gcloud beta run worker-pools describe <pool> --region <region> --format=yaml`). If either is newer, stop: your image would roll back someone else's change.
- **A repo that Cloud Build deploys on every push (simpl_api, simpl_ops) deploys once per merge.** The step's commit carries `[skip ci]`, which GitHub workflows and Cloud Build skip (tested on simpl_api's kind of trigger, 2026-12-11). The build that serves is the merge commit's, labelled with the previous version: check a deploy by its commit, not by its version. Vercel's Git integration documents only an Ignored Build Step for skipping a build, not `[skip ci]`, so the Vercel apps (simpl_dashboard, simpl_sales) stay per-PR; the step reads only `pyproject.toml` anyway.
- **A failed step comments on the merged PR**, with the run's link. Until the run is re-run, main keeps the previous version and image tag: do not deploy it. The next merge's step takes the next number either way.
- **Why:** with a bump in every PR, each merge to `main` changed the version line every open PR had changed too. Each one then conflicted, and clearing that conflict was a push that ran the PR's whole suite again and cancelled the run in flight.

SemVer `MAJOR.MINOR.PATCH`, for every versioned simpl repo (`pyproject.toml`, `package.json`) and marketplace plugin (`plugin.json` + `marketplace.json`):

1. **PATCH counts merges**, docs-, test- and dependency-only included: set after the merge in a switched repo, bumped in the same PR elsewhere (no bump, no approval there).
2. **PATCH by default** (`0.6.1` → `0.6.2`): fix, refactor, new helper, option or public function, dependency update, docs, tests, a new or reworded rule inside an existing skill.
3. **PATCH does not roll over**: `0.6.23` → `0.6.24`. A high patch number is never a reason for MINOR.
4. **MINOR needs one sentence under `## Why`** in the PR (and, in a switched repo, the label `version: minor`); without it the reviewer asks for PATCH. Only for changes bigger than a normal PR: a new subsystem or module family, a new integration or pipeline, a substantial public-surface restructure, a whole new skill, command or hook in a plugin, a milestone the team wants to mark. In `0.x.y`, breaking changes are MINOR too.
5. **MAJOR is a team decision**, meaningful only from `1.0.0`, justified under `## Why` like MINOR (label `version: major` in a switched repo): a breaking public surface (renamed or removed export, changed contract), `!` in the PR title, `BREAKING CHANGE:` footer on the merge commit. Promotion to `1.0.0` is its own PR with team sign-off.
6. **Unsure → PATCH.** Under-bumping costs nothing (the version still changes, caches still invalidate, the next PR can go MINOR); over-bumping burns version space and makes history lie about how big changes were.

How, in a repo not switched yet: Poetry `poetry version patch|minor|major` (rewrites `pyproject.toml`) · npm `npm version patch --no-git-tag-version` or edit `version` · plugins: see below. Two PRs bumped from the same base: take the higher and add one PATCH.

**Beta rewrites** (`MAJOR.MINOR.PATCH.N`, e.g. `simpl_outreach` `2.0.0.36` = beta 36 of the v2 rewrite): a repo mid-rewrite, not yet functional. Each merge steps `N` only; the first three segments are frozen and the PATCH/MINOR/MAJOR levels do not apply. The fourth segment is deliberate: do not normalize it away or step the third instead. Cut-over, when the team declares the rewrite functional, is its own PR: drop `N` and go to `2.0.1`, not `2.0.0` (PEP 440 sorts `2.0.0.36` above `2.0.0`).

**Agents:**
- Do what `simpl-checks ready` says about the version. In a switched repo, never touch the version line or the comment under it. In a repo not switched yet, bump PATCH in the same change without being asked, once: if the branch already bumped since `main` (`git diff main -- pyproject.toml`), leave it.
- Never choose MINOR or MAJOR yourself. If the change might warrant one, say so in chat: "this could be MINOR because <reason>, tell me if you want `0.7.0`". The human decides and writes the justification; in a switched repo you then add the label.
- In a repo not switched yet: two PRs cut from the same `main` must not ship one version (card `version-already-used`), and a `prefect.yaml` image tag moves with the version in the same PR (card `version-tag-mismatch`). In a switched repo the step moves the tag.

**Plugins in this marketplace (everyone; simpl_knowledge stays per-PR, since the plugin version is Claude Code's cache key; CI checks the bump and that both versions match):** any change under `plugins/<name>/` (skills, commands, hooks, agents, manifests) MUST bump both `plugins/<name>/.claude-plugin/plugin.json` and its entry in `.claude-plugin/marketplace.json`. No exceptions, typo fixes included. Why: Claude Code caches plugins under `~/.claude/plugins/cache/<marketplace>/<plugin>/<version>/`; with the same version `/plugin update` serves the stale copy and the edit never reaches anyone (this has bitten us several times). Plugins start at `0.1.0` and stay in `0.x.y` until a dedicated PR declares them stable.
