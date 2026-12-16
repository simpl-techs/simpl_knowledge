#!/usr/bin/env node
/**
 * simpl-checks.js — runs `simpl-checks hook EVENT` (simpl-techs/simpl_devops) from Cursor
 * and Codex, as plugins/simpl-standards/scripts/simpl-checks/hook.sh does for Claude Code.
 *
 *   node simpl-checks.js cursor pre-push|stop                (the tool's hook JSON on stdin)
 *   node simpl-checks.js codex post-edit|pre-push|stop
 *
 * simpl-checks reads Claude Code's hook JSON and answers in it, so this script turns the
 * tool's JSON into Claude Code's, and the answer back into the tool's. Best effort, as in
 * Claude Code: without simpl-checks, on its error or past its time, it prints nothing and
 * exits 0, so the agent goes on; CI runs every check again.
 *
 * Registered by install-cursor-global-hooks.sh (~/.cursor/hooks.json) and
 * sync-codex-knowledge.js (~/.codex/hooks.json). What each tool can and cannot do:
 * plugins/simpl-standards/skills/change-loop/SKILL.md, *Hooks in Cursor and Codex*.
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

// Under the timeouts the hooks are registered with (10, 20 and 20 s), so this script
// answers before the tool kills it.
const BUDGET_MS = { 'post-edit': 8000, 'pre-push': 18000, stop: 18000 };

function warn(message) {
  process.stderr.write(`[simpl-hooks] simpl-checks.js: ${message}\n`);
}

/** The files an apply_patch patch leaves behind: added, updated, or moved to. */
function patchFiles(patch) {
  const files = [];
  let updated = -1;
  for (const line of patch.split('\n')) {
    const header = /^\*\*\* (Add|Update|Delete) File: (.+?)\s*$/.exec(line);
    const moved = /^\*\*\* Move to: (.+?)\s*$/.exec(line);
    if (header) {
      updated = -1;
      if (header[1] === 'Delete') continue;
      files.push(header[2]);
      if (header[1] === 'Update') updated = files.length - 1;
    } else if (moved && updated !== -1) {
      files[updated] = moved[1];
    }
  }
  return [...new Set(files)];
}

function blockReasons(answers) {
  return answers.filter((a) => a && a.decision === 'block' && a.reason).map((a) => a.reason);
}

function denyReasons(answers) {
  return answers
    .filter((a) => a && a.hookSpecificOutput && a.hookSpecificOutput.permissionDecision === 'deny')
    .map((a) => a.hookSpecificOutput.permissionDecisionReason || 'simpl-checks held this command back once.');
}

// Cursor: https://cursor.com/docs/hooks. Global hooks run in ~/.cursor, so the folder
// comes from the payload: `cwd` where the event has one, else the first workspace root.
// No edit hook: afterFileEdit cannot answer the agent, and Cursor dropped postToolUse's
// additional_context (its staff, up to 3.7), so it would only slow every edit; the stop
// hook hands back the same cards.
function cursorRoot(payload, env) {
  return payload.cwd || (payload.workspace_roots || [])[0] || env.CURSOR_PROJECT_DIR || null;
}

/** When the transcript file was created, in ms; null without a transcript or that time. */
function createdAt(file) {
  if (typeof file !== 'string' || !file) return null;
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  return stat && stat.birthtimeMs > 0 ? stat.birthtimeMs : null;
}

const cursor = {
  'pre-push': {
    requests(payload, env) {
      const root = cursorRoot(payload, env);
      if (typeof payload.command !== 'string' || !payload.command || !root) return [];
      return [{ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: payload.command }, cwd: root, session_id: payload.conversation_id }];
    },
    // Only a denial is printed: an explicit allow could skip the person's own approval
    // of the command, and no output lets it run as it would without this hook.
    answer(answers) {
      const reasons = denyReasons(answers);
      if (!reasons.length) return null;
      return { permission: 'deny', user_message: reasons[0].split('\n\n')[0], agent_message: reasons.join('\n\n') };
    },
  },
  stop: {
    requests(payload, env, scratch) {
      const root = (payload.workspace_roots || [])[0] || env.CURSOR_PROJECT_DIR;
      if (payload.status !== 'completed' || !root) return [];
      // simpl-checks hands back only a change the session made: part of it newer than the
      // first timestamp in the transcript. Cursor's transcript lines carry none, so every
      // diff would count, someone else's too, and Cursor sends the follow-up on its own.
      // The transcript file's creation time stands in; without it, no stop check.
      const started = createdAt(payload.transcript_path);
      if (!started) return [];
      const transcript = path.join(scratch(), 'transcript.jsonl');
      fs.writeFileSync(transcript, `${JSON.stringify({ timestamp: new Date(started).toISOString() })}\n`);
      // loop_count > 0: a stop hook already sent the agent back once in this loop.
      return [{ hook_event_name: 'Stop', stop_hook_active: (payload.loop_count || 0) > 0, cwd: root, session_id: payload.conversation_id, transcript_path: transcript }];
    },
    answer(answers) {
      const reasons = blockReasons(answers);
      return reasons.length ? { followup_message: reasons.join('\n\n') } : null;
    },
  },
};

// Codex: https://developers.openai.com/codex/hooks. Its JSON is Claude Code's but for
// edits, which come as one apply_patch patch; its answers reject fields it does not know.
const codex = {
  'post-edit': {
    requests(payload) {
      // A remote target is not on this disk: the hook must not read it.
      if (payload.tool_name !== 'apply_patch' || payload.tool_target_is_remote === true) return [];
      const patch = (payload.tool_input || {}).command;
      if (typeof patch !== 'string' || !payload.cwd) return [];
      return patchFiles(patch).map((file) => ({ ...payload, tool_name: 'Edit', tool_input: { file_path: path.resolve(payload.cwd, file) } }));
    },
    // As added context: a PostToolUse `block` would replace the patch's result.
    answer(answers) {
      const reasons = blockReasons(answers);
      return reasons.length ? { hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: reasons.join('\n\n') } } : null;
    },
  },
  'pre-push': {
    requests(payload) {
      return payload.tool_name === 'Bash' ? [payload] : [];
    },
    answer(answers) {
      const reasons = denyReasons(answers);
      if (!reasons.length) return null;
      return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reasons.join('\n\n') } };
    },
  },
  stop: {
    requests(payload) {
      return [payload];
    },
    answer(answers) {
      const reasons = blockReasons(answers);
      return reasons.length ? { decision: 'block', reason: reasons.join('\n\n') } : null;
    },
  },
};

const HANDLERS = { cursor, codex };

function handler(harness, event) {
  const found = Object.hasOwn(HANDLERS, harness) && Object.hasOwn(HANDLERS[harness], event) && HANDLERS[harness][event];
  if (!found) throw new Error(`usage: simpl-checks.js cursor pre-push|stop, or codex post-edit|pre-push|stop (got "${harness} ${event}")`);
  return found;
}

/**
 * The Claude Code payloads for `simpl-checks hook EVENT`, one per file for an edit.
 * `scratch()` gives a folder for files a payload points to; the caller removes it.
 */
function requests(harness, event, payload, env, scratch) {
  return handler(harness, event).requests(payload, env, scratch);
}

/** The tool's answer for simpl-checks' answers (null: none, or nothing to say). */
function answer(harness, event, answers) {
  return handler(harness, event).answer(answers);
}

function executable(file) {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/** Where hook.sh looks: the PATH, else the install script's venv. */
function simplChecksBin(env) {
  for (const dir of (env.PATH || '').split(path.delimiter)) {
    if (dir && executable(path.join(dir, 'simpl-checks'))) return path.join(dir, 'simpl-checks');
  }
  const venv = env.SIMPL_CHECKS_HOME || path.join(os.homedir(), '.simpl', 'simpl-checks');
  const fallback = path.join(venv, 'bin', 'simpl-checks');
  return executable(fallback) ? fallback : null;
}

function ask(bin, event, request, deadline) {
  const what = `simpl-checks hook ${event} on ${(request.tool_input && request.tool_input.file_path) || request.cwd}`;
  const left = deadline - Date.now();
  if (left <= 0) {
    warn(`${what}: skipped, the hook's ${BUDGET_MS[event] / 1000} s were used up`);
    return null;
  }
  const run = spawnSync(bin, ['hook', event], {
    input: JSON.stringify(request),
    encoding: 'utf8',
    timeout: left,
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  if (run.error) {
    warn(`${what}: ${run.error.code === 'ETIMEDOUT' ? `no answer within ${BUDGET_MS[event] / 1000} s` : run.error.message}`);
    return null;
  }
  if (run.status !== 0) {
    warn(`${what}: exited ${run.status ?? run.signal}`);
    return null;
  }
  const text = run.stdout.trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (error) {
    warn(`${what}: the answer is not JSON (${error.message})`);
    return null;
  }
}

function main(argv, env) {
  const [harness, event] = argv;
  const found = handler(harness, event);
  const payload = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
  const bin = simplChecksBin(env);
  if (!bin) return;
  let folder = null;
  const scratch = () => (folder ??= fs.mkdtempSync(path.join(os.tmpdir(), 'simpl-checks-hook-')));
  try {
    const wanted = found.requests(payload, env, scratch);
    if (!wanted.length) return;
    const deadline = Date.now() + BUDGET_MS[event];
    const out = found.answer(wanted.map((request) => ask(bin, event, request, deadline)));
    if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
  } finally {
    if (folder) fs.rmSync(folder, { recursive: true, force: true });
  }
}

if (require.main === module) {
  try {
    main(process.argv.slice(2), process.env);
  } catch (error) {
    warn(`${process.argv.slice(2).join(' ')}: ${error.message}`);
  }
  // Never 2 (that blocks the tool call), never a crash: the agent always goes on.
  process.exitCode = 0;
}

module.exports = { requests, answer, patchFiles, simplChecksBin };
