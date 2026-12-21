#!/usr/bin/env node
/**
 * adapter.js — Antigravity SessionStart -> simpl_knowledge shared-hook adapter.
 *
 * Canonical copy: simpl_knowledge/scripts/antigravity-hooks/adapter.js
 * Copied into ~/.gemini/config/plugins/simpl-knowledge/scripts/adapter.js by
 * sync-antigravity-knowledge.js and invoked from the plugin root hooks.json.
 *
 * Bridges Antigravity's camelCase protojson SessionStart contract to shared hooks:
 *   - Runs target scripts in payload.cwd (Antigravity invokes plugin hooks in the plugin dir).
 *   - Translates hookSpecificOutput.additionalContext / additional_context ->
 *     {"injectSteps":[{"systemMessage":{"systemMessage":...}}]} (strict protojson).
 *   - For session-refresh, also triggers simpl-checks/install.sh --if-stale detached so
 *     Antigravity-only machines keep simpl-checks current without blocking startup.
 *
 * Usage:
 *   node ./scripts/adapter.js session-refresh
 *   node ./scripts/adapter.js load-instincts
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn, spawnSync } = require('node:child_process');

function resolveCacheDir() {
  if (process.env.SIMPL_KNOWLEDGE_CACHE) {
    const p = path.resolve(process.env.SIMPL_KNOWLEDGE_CACHE);
    if (fs.existsSync(p)) return p;
  }
  const cache = path.join(os.homedir(), '.simpl_knowledge', 'cache');
  if (fs.existsSync(cache)) return cache;
  const repoRoot = path.resolve(__dirname, '..', '..');
  if (fs.existsSync(path.join(repoRoot, 'scripts', 'shared-hooks'))) return repoRoot;
  return null;
}

function resolveTargetScript(scriptName, cacheDir) {
  if (scriptName === 'load-instincts') {
    const candidate =
      cacheDir && path.join(cacheDir, 'plugins', 'simpl-memory', 'scripts', 'hooks', 'load-instincts.js');
    return candidate && fs.existsSync(candidate) ? candidate : null;
  }

  const dirs = [];
  if (process.env.SIMPL_SHARED_HOOKS) dirs.push(path.resolve(process.env.SIMPL_SHARED_HOOKS));
  if (cacheDir) dirs.push(path.join(cacheDir, 'scripts', 'shared-hooks'));
  dirs.push(path.resolve(__dirname, '..', 'shared-hooks'));

  for (const dir of dirs) {
    const candidate = path.join(dir, `${scriptName}.js`);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function readStdin() {
  return new Promise((resolve) => {
    let raw = '';
    if (process.stdin.isTTY) return resolve(null);
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val);
    };
    const timer = setTimeout(() => finish(null), 1500);
    timer.unref();
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      raw += chunk;
    });
    process.stdin.on('end', () => {
      try {
        finish(raw.trim() ? JSON.parse(raw) : null);
      } catch {
        finish(null);
      }
    });
  });
}

function resolveRepoCwd(payload) {
  if (payload && typeof payload.cwd === 'string' && fs.existsSync(payload.cwd)) {
    return payload.cwd;
  }
  if (
    payload &&
    Array.isArray(payload.workspacePaths) &&
    typeof payload.workspacePaths[0] === 'string' &&
    fs.existsSync(payload.workspacePaths[0])
  ) {
    return payload.workspacePaths[0];
  }
  return process.cwd();
}

function spawnSimplChecksRefresh(cacheDir) {
  if (!cacheDir || process.env.SIMPL_CHECKS_SKIP_REFRESH === '1') return;
  const installer = path.join(
    cacheDir,
    'plugins',
    'simpl-standards',
    'scripts',
    'simpl-checks',
    'install.sh',
  );
  if (!fs.existsSync(installer)) return;
  try {
    const child = spawn('bash', [installer, '--if-stale'], {
      stdio: 'ignore',
      detached: true,
      windowsHide: true,
    });
    child.unref();
  } catch (err) {
    console.error(`[antigravity-adapter] simpl-checks refresh spawn failed: ${err.message}`);
  }
}

function emitJson(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

function extractContextText(stdout) {
  const trimmed = (stdout || '').trim();
  if (!trimmed) return { injectSteps: null, text: '' };
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && Array.isArray(parsed.injectSteps)) {
      return { injectSteps: parsed.injectSteps, text: '' };
    }
    const text =
      (parsed && parsed.hookSpecificOutput && parsed.hookSpecificOutput.additionalContext) ||
      (parsed && parsed.additional_context) ||
      '';
    return { injectSteps: null, text: typeof text === 'string' ? text : '' };
  } catch {
    return { injectSteps: null, text: '' };
  }
}

async function main() {
  const scriptName = process.argv[2];
  const payload = await readStdin();

  if (!scriptName) {
    console.error('[antigravity-adapter] missing script name arg');
    emitJson({});
    return;
  }

  const cacheDir = resolveCacheDir();
  const scriptPath = resolveTargetScript(scriptName, cacheDir);
  if (!scriptPath) {
    console.error(`[antigravity-adapter] target script not found: ${scriptName}`);
    emitJson({});
    return;
  }

  const repoCwd = resolveRepoCwd(payload);
  const childPayload = {
    hook_event_name: (payload && payload.hookEventName) || 'SessionStart',
    session_id: (payload && payload.conversationId) || null,
    transcript_path: (payload && payload.transcriptPath) || null,
    cwd: repoCwd,
    _original_event: (payload && payload.hookEventName) || 'SessionStart',
    _harness: 'antigravity',
  };

  const childArgs = scriptName === 'session-refresh' ? [scriptPath, '--antigravity-session-hook'] : [scriptPath];
  const res = spawnSync(process.execPath, childArgs, {
    cwd: repoCwd,
    input: JSON.stringify(childPayload),
    encoding: 'utf8',
    timeout: 24_000,
  });

  if (scriptName === 'session-refresh') {
    spawnSimplChecksRefresh(resolveCacheDir());
  }

  if (res.error || (res.status !== 0 && res.status !== null)) {
    console.error(
      `[antigravity-adapter] ${scriptName} exited ${res.status}: ${res.error ? res.error.message : (res.stderr || '').trim()}`,
    );
  }

  const { injectSteps, text } = extractContextText(res.stdout);
  if (injectSteps) {
    emitJson({ injectSteps });
  } else if (text) {
    emitJson({ injectSteps: [{ systemMessage: { systemMessage: text } }] });
  } else {
    emitJson({});
  }
}

main().catch((err) => {
  console.error('[antigravity-adapter]', err.stack || err.message);
  emitJson({});
});
