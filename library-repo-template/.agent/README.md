# Agent context for this repo

This repo participates in **simpl_knowledge**. Two conventions matter:

## `.agent/SKILL.md`

Public-facing doc for *other* teammates' AI agents. Tells them how to use this library from elsewhere. Auto-synced to `simpl-techs/simpl_knowledge` on every merge to `main`.

Edit freely — the sync is automatic. If you're unsure what to write, see `simpl_knowledge/docs/history/SKILL_WRITING_GUIDE.md`.

## `.agent/INTERNAL.md`

Internal-only conventions for working *inside* this repo. Stays local, never synced anywhere.

---

## The loop

1. You do some work on a branch.
2. Before opening the PR, run `/update-skill` inside Claude Code — it will read your diff and update `.agent/SKILL.md` if the public surface changed.
3. You review the updated `.agent/SKILL.md` diff in your PR, same as any other file.
4. On merge to `main`:
   - `sync-skill-to-marketplace.yml` pushes the new SKILL.md straight to the marketplace `main` (no PR). A red run means nothing was published.
   - Teammates' agents see the new version on next `/plugin marketplace update`.

## Secrets required in this repo

Configure under **Settings → Secrets and variables → Actions** (org secrets if available, otherwise **repository secrets** on each library repo):

- `SIMPL_KNOWLEDGE_PAT` — fine-grained PAT with Contents write access to `simpl-techs/simpl_knowledge` (for `sync-skill-to-marketplace`).

## Extending

Add more hooks in `.claude/settings.json` for this repo only (e.g. auto-run tests after edits). They don't propagate to other repos.

Add more slash commands in `.claude/commands/` for repeatable per-repo workflows.

Org-wide stuff doesn't go here — it goes in `simpl_knowledge/plugins/simpl-standards/`.
