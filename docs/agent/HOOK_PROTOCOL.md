---
name: simpl-hook-protocol
description: Normalized hook payload between Cursor and Claude Code for simpl_knowledge shared scripts under scripts/shared-hooks/. Consult when debugging secret-scan.js, session-refresh.js, or writing a new shared hook.
---

# Hook protocol

## Shared scripts

- Location: `simpl_knowledge/scripts/shared-hooks/*.js`.
- Cursor: `adapter.js` (project `.cursor/hooks/` or global `~/.cursor/hooks/`) maps events → synthetic Claude-like payload, then runs e.g. `node …/secret-scan.js` or `node …/session-refresh.js`.
- Claude Code: same scripts; PreToolUse hooks use native stdin JSON. SessionStart refresh calls `session-refresh.js` with empty stdin (see `session-start-refresh.sh`).

## Wired today

| Script | Role |
|--------|------|
| `secret-scan.js` | `beforeShellExecution`, `afterFileEdit`, `beforeSubmitPrompt` → block obvious secrets (exit 2). |
| `session-refresh.js` | `sessionStart` / SessionStart → fetch + `reset --hard` of simpl_knowledge cache, sync org `simpl-*.mdc`, refresh its own `~/.cursor/hooks/shared-hooks/*.js` + `adapter.js` from the cache, sync Codex skills, write `~/.simpl_knowledge/state.json`, emit Cursor `additional_context` / Claude `additionalContext` with sha (or failure warning). |
| `plugin-refresh.js` | Claude `simpl-standards` SessionStart → heal marketplace clone; `claude plugin update` when installed versions lag. |
| `sync-codex-knowledge.js` | Called by `session-refresh.js` (and the bootstrap scripts) → symlink cache skills into `~/.agents/skills` + `~/.codex/skills`, upsert the managed block in `~/.codex/AGENTS.md`. Skipped when no Codex install is detected (`SIMPL_CODEX_FORCE=1` overrides). |
| `simpl-checks.js` | `node simpl-checks.js cursor session-start\|pre-push\|post-bash\|stop` or `codex post-edit\|pre-push\|post-bash\|stop` → runs `simpl-checks hook EVENT` (simpl_devops) with the tool's JSON turned into Claude Code's, and turns the answer back (Cursor `permission: deny` + `agent_message` / `additional_context` / `followup_message`; Codex `additionalContext` / `permissionDecision: deny` / `decision: block`). Every payload carries `_harness` (`cursor`, `codex`: the post-push hint says only what that tool can do); stop carries `_session_started_at`, and a Codex edit `_file_paths` with `file_path` set to its first file for an older `simpl-checks`. Cursor's person sees the first paragraph of a hold past simpl-checks' data notice; its follow-up gets the notice from the adapter only when `simpl-checks` left it out. Not through `adapter.js`, which drops `cwd`. Pre-push and post-bash start `simpl-checks` only for a command containing `push` or `gh`. Cursor: `sessionStart` (records the conversation's start in `~/.simpl/cursor-sessions/<conversation_id>`, a timestamp only, kept 30 days; Cursor's transcript lines carry none), `beforeShellExecution`, `postToolUse` (Shell, post-bash) and `stop` (`loop_limit` 5), registered by `install-cursor-global-hooks.sh`; no edit hook, since Cursor did not pass `postToolUse` context to the model (post-bash relies on it too). Codex: `PostToolUse` (`apply_patch`: one check for the whole patch; Bash: post-bash), `PreToolUse` (Bash), `Stop`, registered in `~/.codex/hooks.json` by `sync-codex-knowledge.js`. Always exits 0; a missing or failing `simpl-checks` prints nothing. |
| `repo-context-check.js` | After refresh (worker) or sync hook path (`--claude-session-hook`): compare repo to `library-repo-template/` when opted-in; write `.claude/.simpl-repo-report.json` on drift. |

## Adding a hook (DRY)

1. Add `my-hook.js` under `scripts/shared-hooks/`.
2. Cursor: register the Cursor event in `.cursor/hooks.json` (or merge via `install-cursor-global-hooks.sh` pattern for globals) → `node …/adapter.js my-hook`.
3. Claude: register the matching hook in `.claude/settings.json` → invoke the same script with appropriate stdin (or a one-line shell shim that pipes JSON).

Registration is still a one-off (`install-cursor-global-hooks.sh` merges the event into `~/.cursor/hooks.json`). The script *content* propagates on its own afterwards: `session-refresh` copies `*.js` from the cache into `~/.cursor/hooks/shared-hooks/`, so the new code runs from the next session.

## Adapter output shape (simplified)

```json
{
  "hook_event_name": "PreToolUse",
  "tool_name": "<cursor event>",
  "tool_input": { "command": "..." } | { "file_path": "...", "content": "..." } | { "prompt": "..." },
  "_harness": "cursor"
}
```

## Exit codes

- `0` — allow tool.
- `2` — block tool (Claude Code convention for PreToolUse).

## Env

- `SIMPL_SHARED_HOOKS` — override path to `shared-hooks/` when not using default plugin cache layout.
