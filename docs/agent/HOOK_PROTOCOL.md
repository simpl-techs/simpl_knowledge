---
name: simpl-hook-protocol
description: Normalized hook payload across Cursor, Claude Code, Codex, and Antigravity for simpl_knowledge shared scripts under scripts/shared-hooks/. Consult when debugging secret-scan.js, session-refresh.js, simpl-checks.js, or writing a new shared hook.
---

# Hook protocol

## Shared scripts

- Location: `simpl_knowledge/scripts/shared-hooks/*.js`.
- Cursor: `scripts/cursor-hooks/adapter.js` (project `.cursor/hooks/` or global `~/.cursor/hooks/`) maps events → synthetic Claude-like payload, then runs e.g. `node …/secret-scan.js` or `node …/session-refresh.js`.
- Claude Code: same scripts; PreToolUse hooks use native stdin JSON. SessionStart refresh calls `session-refresh.js` with empty stdin (see `session-start-refresh.sh`).
- Antigravity: `scripts/antigravity-hooks/adapter.js` (copied into `~/.gemini/config/plugins/simpl-knowledge/scripts/adapter.js`) bridges `SessionStart` (`session-refresh`, `load-instincts`) in `payload.cwd` and emits strict camelCase protojson `{"injectSteps":[{"systemMessage":{"systemMessage":"..."}}]}` (plus detached `simpl-checks/install.sh --if-stale`). `simpl-checks` lifecycle hooks call `scripts/shared-hooks/simpl-checks.js antigravity ...` directly.

## Wired today

| Script | Role |
|--------|------|
| `secret-scan.js` | Project-level Cursor (`beforeShellExecution`, `afterFileEdit`, `beforeSubmitPrompt`) → block obvious secrets (exit 2). Uses explicit token regexes plus Shannon entropy + mixed-class check (ignoring slash-delimited filesystem paths). |
| `session-refresh.js` | `sessionStart` / `SessionStart` (`--claude-session-hook`, `--codex-session-hook`, `--antigravity-session-hook`) → fetch + `reset --hard` of simpl_knowledge cache, sync org `simpl-*.mdc`, refresh `~/.cursor/hooks/shared-hooks/*.js` + `adapter.js` from cache, sync Codex skills/hooks and Antigravity plugin, write `~/.simpl_knowledge/state.json`, emit harness context (`additional_context` / `additionalContext` / `injectSteps`) with sha or failure warning. |
| `plugin-refresh.js` | Claude `simpl-standards` SessionStart → heal marketplace clone; `claude plugin update` when installed versions lag. |
| `sync-codex-knowledge.js` | Called by `session-refresh.js` (and the bootstrap scripts) → symlink cache skills into `~/.agents/skills` + `~/.codex/skills`, upsert the managed block in `~/.codex/AGENTS.md` and hooks in `~/.codex/hooks.json`. Skipped when no Codex install is detected (`SIMPL_CODEX_FORCE=1` overrides). |
| `sync-antigravity-knowledge.js` | Called by `session-refresh.js` (and the bootstrap scripts) → materialize `~/.gemini/config/plugins/simpl-knowledge/` (`plugin.json`, always-on `rules/AGENTS.md` via `always-on-context.js`, plugin-root `hooks.json`, `scripts/adapter.js`, `catalog.md`, and real copied `skills/` trees with no escaping symlinks). Skipped when no Antigravity install is detected (`SIMPL_ANTIGRAVITY_FORCE=1` overrides). |
| `simpl-checks.js` | `node simpl-checks.js cursor session-start\|pre-push\|post-bash\|stop`, `codex post-edit\|pre-push\|post-bash\|stop`, or `antigravity pre-push\|post-edit\|post-bash\|flush-pending\|stop` → runs `simpl-checks hook EVENT` (simpl_devops) with the tool's JSON turned into Claude Code's, and turns the answer back (Cursor `permission: deny` + `agent_message` / `additional_context` / `followup_message`; Codex `additionalContext` / `permissionDecision: deny` / `decision: block`; Antigravity `decision: deny` on `pre-push`, `decision: continue` on `stop`, `injectSteps` via `PreInvocation` `flush-pending`, and `{}` otherwise so protojson stays valid without auto-approving `PreToolUse`). Every payload carries `_harness` (`cursor`, `codex`, `antigravity`; `post-bash` wait hints use `_harness: "antigravity"` once `simpl_devops` registers `antigravity` in `HARNESSES`); Antigravity `pre-push`/`post-bash` prefer `toolCall.args.Cwd` over `payload.cwd`, `stop` reads `created_at` from `transcriptPath` into `_session_started_at` (plus a scratch transcript with `timestamp`) and skips when `fullyIdle === false`, and `post-edit`/`post-bash` stash per-event JSON files into `artifactDirectoryPath/scratch/.simpl-checks-pending/` for `flush-pending` because Antigravity `PostToolUse` only supports `overwriteResult`. Pre-push and post-bash start `simpl-checks` only for commands containing `push` or `gh`. Always exits 0. |
| `repo-context-check.js` | After refresh (worker) or sync hook path (`--claude-session-hook` / `--antigravity-session-hook`): compare repo to `library-repo-template/` when opted-in; write `.claude/.simpl-repo-report.json` on drift. |

## Adding a hook (DRY)

1. Add `my-hook.js` under `scripts/shared-hooks/`.
2. Cursor: register the Cursor event in `.cursor/hooks.json` (or merge via `install-cursor-global-hooks.sh` pattern for globals) → `node …/adapter.js my-hook`.
3. Claude: register the matching hook in `.claude/settings.json` → invoke the same script with appropriate stdin (or a one-line shell shim that pipes JSON).
4. Antigravity: register the hook in `buildHooksConfig()` inside `scripts/shared-hooks/sync-antigravity-knowledge.js` (`SessionStart`/`PreInvocation`/`Stop` use flat handler arrays; `PreToolUse`/`PostToolUse` use `{ matcher, hooks }`).

Registration is still a one-off for Cursor (`install-cursor-global-hooks.sh` merges the event into `~/.cursor/hooks.json`); Antigravity's plugin `hooks.json` and `scripts/adapter.js` refresh automatically on every `session-refresh`. Script *content* in Cursor propagates on its own afterwards (`session-refresh` copies `*.js` from the cache into `~/.cursor/hooks/shared-hooks/`).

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
