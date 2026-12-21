---
name: team-onboarding
description: Guide new team members through the full setup of simpl_knowledge (marketplace, plugins, Cursor rules, Codex skills, Antigravity plugin, memory, AgentShield). Use when a user says "set me up", "install the simpl config", "onboard me", "how do I configure my agent", "first time setup", or asks how to get started with the team's AI tooling. ALSO use when an existing member wants to verify their setup is correct.
---

# Team onboarding wizard

Your job: walk the user through the full setup in one conversation, safely.

## 1. Detect current state

Before suggesting anything, run:

```bash
# What tools are installed?
command -v claude && claude --version || echo "Claude Code NOT installed"
command -v cursor || [ -d ~/.cursor ] && echo "Cursor detected" || echo "Cursor NOT detected"
command -v codex || [ -d ~/.codex ] && echo "Codex detected" || echo "Codex NOT detected"
command -v agy || [ -d ~/.gemini/antigravity ] || [ -d ~/.gemini/config ] && echo "Antigravity detected" || echo "Antigravity NOT detected"
command -v node && node --version || echo "Node NOT installed"

# Is the marketplace already added?
[ -d ~/.simpl_knowledge/cache ] && echo "Marketplace already added" || echo "Marketplace NOT added"

# Any Cursor rules already installed?
ls ~/.cursor/rules/*.mdc 2>/dev/null | wc -l

# Codex: org skills linked and instructions in place?
ls ~/.agents/skills ~/.codex/skills 2>/dev/null | wc -l
grep -l simpl_knowledge ~/.codex/AGENTS.md 2>/dev/null || echo "AGENTS.md block missing"

# Antigravity: managed plugin present?
ls ~/.gemini/config/plugins/simpl-knowledge/skills 2>/dev/null | wc -l

# Full health check (preferred when a simpl_knowledge clone is available):
# bash /path/to/simpl_knowledge/scripts/doctor.sh
```

Report what you find in 3-4 lines. Then proceed based on the gaps. Prefer `scripts/doctor.sh` when diagnosing staleness.

## 2. Decide the path

Three cases:

### Case A: Fresh install

If the user has cloned `simpl-techs/simpl_knowledge` (or a fork) locally, **always prefer**:

```bash
cd /path/to/simpl_knowledge   # repo root: contains scripts/ and plugins/
bash scripts/team-bootstrap.sh
```

Only if they do **not** have a clone, use the remote one-liner (works for **public** repos):

```bash
curl -fsSL https://raw.githubusercontent.com/simpl-techs/simpl_knowledge/main/scripts/team-bootstrap.sh | bash
```

If `curl` returns 404, the repo is likely **private** — use the local `bash scripts/team-bootstrap.sh` path or pipe from the GitHub API with `gh auth token` (see `docs/human/QUICKSTART.md`).

`team-bootstrap.sh` installs the three global Claude plugins via CLI and sets `autoUpdate: true`. The human does not type `/plugin` commands. It also links the org skills into `~/.agents/skills` + `~/.codex/skills` and writes the managed block in `~/.codex/AGENTS.md` when Codex is detected, materializes `~/.gemini/config/plugins/simpl-knowledge/` (rules, simpl-checks hooks, skills) when Antigravity is detected, and registers the global git hook that adds `Simpl-Rules: <sha>` to commits in simpl-techs repos (git 2.54 or later; off: `git config --global hook.simpl-rules.enabled false`).

### Case B: Partial install
Only some pieces present. Install the missing ones explicitly — don't blindly re-run bootstrap, show the user exactly what will change.

### Case C: Already set up
Verify it actually works:
- Ask Claude "how do we write commit messages here?" — should cite `git-workflow`
- Check `/instinct-status` — should not crash
- Check `/plugin list` — should show simpl-standards, simpl-memory, simpl-libraries
- In Codex or Antigravity, ask the same commit-message question — should cite `git-workflow` from the linked skills

If any fails, diagnose the specific issue.

## 3. Per-project integration plugins (`*-context`)

**Three global plugins** (install once per machine): `simpl-standards`, `simpl-memory`, `simpl-libraries`. The last one ships the auto-generated **`catalog.md`** of every internal integration library so agents know what exists before reimplementing.

**Integration plugins** (e.g. `simpl_tracker-context`) load the *full* SKILL for one library. They are still per-project in practice: install when the task needs that depth. The agent should read `catalog.md` (via `internal-libraries-awareness`) and **propose** the right `/plugin install …@simpl` — the human does not need to guess.

Example after the agent matches a task to a catalog entry:

```
/plugin install simpl_tracker-context@simpl
/plugin install <other-lib>-context@simpl
```

In Codex (symlinks) and Antigravity (copied skill trees inside `~/.gemini/config/plugins/simpl-knowledge/skills/`) there is nothing extra to install: every `*-context` skill in the cache is already exposed and loaded only when its description matches the task. (Standalone Gemini CLI is separate and not configured by the Antigravity plugin.)

If they mention a library that doesn't exist in the marketplace yet, that's a signal: the library owner should use the `repo-context-bootstrap` skill or `/bootstrap-repo-context` (or `bash ~/.simpl_knowledge/cache/library-repo-template/scripts/bootstrap.sh <name>`) to scaffold and publish it.

## 4. Memory layer (simpl-memory)

Install **`simpl-memory` with the other global plugins** — it is required for the team stack.

- **SessionStart**: loads local `instincts.jsonl` plus merged `team-instincts/instincts.jsonl` from the marketplace cache (no API keys).
- **Capture**: only the three **instinct owners** in `config/simpl.json` run `/extract-instincts` (requires `gh auth` + transcript path). Everyone else consumes what they share via `/share-instincts` → `/aggregate-team-instincts`.

See `plugins/simpl-memory/PRIVACY.md` and `/extract-instincts` for details.

## 5. Doppler (secrets)

Install the [Doppler CLI](https://docs.doppler.com/docs/install-cli). Do **not** run `doppler login` and do **not** send them to the Doppler dashboard.

A maintainer (Raff, Iacopo, or Flavio) creates a **read-only service token** for **that one project**, config **`dev`**, and shares it. The developer puts it in gitignored `.env` as `DOPPLER_TOKEN` and runs:

```bash
doppler run --config dev -- <command>
```

One token = one project. Never a `prd` token. New keys that Doppler does not have yet go in local `.env` only until a PR lists them for the maintainer — see the `doppler` skill.

## 6. Optional: AgentShield security audit

Before ending, offer to run a one-time audit:

```bash
npx ecc-agentshield scan
```

Takes ~10s, flags insecure configs in the current setup. Read the report together with the user.

## 7. Confirm and send them off

End with:

> "You're set up. Test it: in any project, ask your agent 'how do we write commit messages here?' — it should reference our git-workflow skill. If it doesn't, ping me (the onboarder) and we'll diagnose.
>
> Cursor refreshes org rules on each new chat via `sessionStart`. Claude SessionStart self-heals the marketplace clone and updates stale plugins. Codex reads the same skills from `~/.agents/skills` and `~/.codex/skills`, kept current because they are symlinks into the cache. Antigravity refreshes cache, rules, hooks, and skills from `~/.gemini/config/plugins/simpl-knowledge/` at SessionStart. Diagnose anytime with `bash scripts/doctor.sh`."

## Rules

- NEVER modify the user's shell rc files without asking first
- NEVER leak their API key to anything other than the env var
- NEVER tell them to run `doppler login` or open the Doppler dashboard — token handoff from Raff / Iacopo / Flavio only (`doppler` skill)
- NEVER commit `.env`
- If the user is on Windows, use PowerShell equivalents (`$env:CLAUDE_PACKAGE_MANAGER`, `Copy-Item -Recurse`, etc.)
- If anything fails, don't pretend it worked — show the error and help them debug
