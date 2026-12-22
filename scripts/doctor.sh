#!/usr/bin/env bash
# Verify detected agents against the authenticated cache; nonzero means incomplete.
set -euo pipefail
SCRIPT_DIR=""
if [ -n "${BASH_SOURCE[0]:-}" ]; then
  SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
fi
DOCTOR_SCRIPTS_DIR="$SCRIPT_DIR" node - <<'JS'
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const home = os.homedir();
const cache = process.env.SIMPL_KNOWLEDGE_CACHE || path.join(home, '.simpl_knowledge/cache');
const marketplace = process.env.SIMPL_MARKETPLACE_NAME || 'simpl';
let failures = 0;
function check(ok, message) {
  console.log(`  ${ok ? '✓' : '✗'} ${message}`);
  if (!ok) failures++;
}
function section(label, action) {
  console.log(`\n== ${label} ==`);
  try { action(); } catch (error) { check(false, error.message); }
}
function exists(file) { return fs.existsSync(file); }
function json(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function command(name) {
  return (process.env.PATH || '').split(path.delimiter).some((dir) => {
    if (!dir || !path.isAbsolute(dir)) return false;
    const candidate = path.join(dir, name);
    try { fs.accessSync(candidate, fs.constants.X_OK); return fs.statSync(candidate).isFile(); } catch { return false; }
  });
}
function matches(a, b) { return exists(a) && exists(b) && fs.readFileSync(a).equals(fs.readFileSync(b)); }
function git(dir, ...args) {
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
function verifyClone(dir) {
  git(dir, 'fetch', '--quiet', 'origin', 'main');
  const sha = git(dir, 'rev-parse', 'HEAD');
  check(sha === git(dir, 'rev-parse', 'origin/main'), `cache matches origin/main (${sha.slice(0, 12)})`);
  check(git(dir, 'status', '--porcelain', '--untracked-files=no') === '', `tracked cache content clean: ${dir}`);
}
const cursor = command('cursor') || exists(path.join(home, '.cursor')) || exists(path.join(home, 'Library/Application Support/Cursor'));
const claude = command('claude') || exists(path.join(home, '.claude/plugins/installed_plugins.json'));
const codex = command('codex') || exists(path.join(home, '.codex')) || exists(path.join(home, '.agents/skills'));
const antigravity = command('agy')
  || (() => { try { fs.accessSync(path.join(home, '.local/bin/agy'), fs.constants.X_OK); return true; } catch { return false; } })()
  || exists(path.join(home, '.gemini/antigravity'))
  || exists(path.join(home, '.gemini/antigravity-cli'))
  || exists(path.join(home, '.gemini/antigravity-ide'))
  || exists(path.join(home, '.gemini/config'))
  || exists(path.join(home, 'Library/Application Support/Antigravity'));
check(cursor || claude || codex || antigravity, 'at least one supported agent detected');
function cacheSkills() {
  const sources = [];
  for (const plugin of fs.readdirSync(path.join(cache, 'plugins'))) {
    const dir = path.join(cache, 'plugins', plugin, 'skills');
    if (!exists(dir)) continue;
    for (const skill of fs.readdirSync(dir)) if (exists(path.join(dir, skill, 'SKILL.md'))) sources.push({ name: skill, dir: path.join(dir, skill) });
  }
  return sources;
}
section('simpl_knowledge cache', () => verifyClone(cache));
if (cursor) {
  section('Cursor hooks + shared-hooks', () => {
    const hooks = json(path.join(home, '.cursor/hooks.json'));
    const entries = hooks.hooks?.sessionStart;
    check(!hooks.sessionStart && Array.isArray(entries) && entries.some(e => /adapter\.js.*session-refresh/.test(e.command)), 'hooks.sessionStart registered under hooks as array');
    const checks = [['sessionStart', 'session-start'], ['beforeShellExecution', 'pre-push'], ['postToolUse', 'post-bash'], ['stop', 'stop']];
    check(checks.every(([event, name]) => (hooks.hooks?.[event] || []).some(e => /simpl-checks\.js/.test(e.command) && e.command.endsWith(`cursor ${name}`))), 'simpl-checks hooks registered (sessionStart, beforeShellExecution, postToolUse, stop); else re-run team-bootstrap.sh');
    check(matches(path.join(cache, 'scripts/cursor-hooks/adapter.js'), path.join(home, '.cursor/hooks/adapter.js')), 'adapter matches cache');
    const source = path.join(cache, 'scripts/shared-hooks');
    for (const file of fs.readdirSync(source).filter(f => f.endsWith('.js'))) {
      check(matches(path.join(source, file), path.join(home, '.cursor/hooks/shared-hooks', file)), `shared-hooks/${file} matches cache`);
    }
  });
  section('Cursor rules vs cache', () => {
    const source = path.join(cache, 'cursor-rules');
    const rules = fs.readdirSync(source).filter(f => /^simpl-.*\.mdc$/.test(f));
    check(rules.length > 0, 'generated Cursor rules available');
    for (const file of rules) check(matches(path.join(source, file), path.join(home, '.cursor/rules', file)), `${file} matches cache`);
  });
}
if (claude) {
  const clone = path.join(home, '.claude/plugins/marketplaces', marketplace);
  section('Claude marketplace clone', () => verifyClone(clone));
  section('Claude plugins + auto-update', () => {
    const versions = new Map(json(path.join(clone, '.claude-plugin/marketplace.json')).plugins.map(p => [p.name, p.version]));
    const installed = json(path.join(home, '.claude/plugins/installed_plugins.json')).plugins;
    const settings = json(path.join(home, '.claude/settings.json'));
    const known = json(path.join(home, '.claude/plugins/known_marketplaces.json'));
    check(known[marketplace]?.autoUpdate === true, 'marketplace autoUpdate enabled');
    const names = new Set(['simpl-standards', 'simpl-memory', 'simpl-libraries']);
    for (const key of Object.keys(installed)) if (key.endsWith(`@${marketplace}`)) names.add(key.split('@')[0]);
    for (const name of names) {
      const key = `${name}@${marketplace}`;
      const entries = installed[key];
      const entry = (Array.isArray(entries) ? entries : [entries]).find(e => e?.scope === 'user');
      check(Boolean(versions.get(name)) && entry?.version === versions.get(name), `${name}: installed ${entry?.version || 'missing'} / marketplace ${versions.get(name)}`);
      check(settings.enabledPlugins?.[key] === true, `${key} enabled for user`);
      if (entry?.installPath) {
        check(json(path.join(entry.installPath, '.claude-plugin/plugin.json')).version === versions.get(name), `${name} cached manifest matches`);
      } else check(false, `${name} installPath missing`);
    }
  });
}
if (codex) section('Codex skills + AGENTS.md', () => {
  const sources = cacheSkills();
  check(sources.length > 0 && new Set(sources.map(s => s.name)).size === sources.length, 'nonempty unique cache skill names');
  for (const root of ['.agents/skills', '.codex/skills']) {
    let linked = 0;
    for (const source of sources) {
      const dest = path.join(home, root, source.name);
      if (fs.lstatSync(dest, { throwIfNoEntry: false })?.isSymbolicLink() && exists(dest) && fs.realpathSync(dest) === fs.realpathSync(source.dir)) linked++;
      else check(false, `missing or incorrect ${root}/${source.name}`);
    }
    check(linked === sources.length, `${linked}/${sources.length} cache skills linked in ${root}`);
  }
  const text = fs.readFileSync(path.join(home, '.codex/AGENTS.md'), 'utf8');
  const start = '<!-- simpl_knowledge:start -->';
  const end = '<!-- simpl_knowledge:end -->';
  const block = text.slice(text.indexOf(start), text.indexOf(end));
  check(text.split(start).length === 2 && text.split(end).length === 2 && text.indexOf(end) > text.indexOf(start), 'one complete managed AGENTS.md block');
  check(block.includes('`git-workflow`'), 'managed block requires git-workflow');
  const hooks = json(path.join(home, '.codex/hooks.json')).hooks || {};
  const checks = [['PostToolUse', 'post-edit'], ['PreToolUse', 'pre-push'], ['PostToolUse', 'post-bash'], ['Stop', 'stop']];
  check(checks.every(([event, name]) => (hooks[event] || []).some(g => (g.hooks || []).some(h => /simpl-checks\.js/.test(h.command) && h.command.endsWith(`codex ${name}`)))), 'simpl-checks hooks in ~/.codex/hooks.json (Codex runs them once trusted in /hooks)');
  check((hooks.SessionStart || []).some(g => (g.hooks || []).some(h => /session-refresh\.js/.test(h.command) && h.command.endsWith('--codex-session-hook'))), 'rules refresh at session start in ~/.codex/hooks.json (Codex runs it once trusted in /hooks)');
});
if (antigravity) section('Antigravity plugin + rules + hooks', () => {
  const pluginDir = path.join(home, '.gemini/config/plugins/simpl-knowledge');
  const manifest = json(path.join(pluginDir, 'plugin.json'));
  check(manifest.name === 'simpl-knowledge', 'plugin.json manifest present');
  const agyConfigPath = path.join(home, '.gemini/config/config.json');
  const agyConfig = exists(agyConfigPath) ? json(agyConfigPath) : {};
  const enabledPref = agyConfig?.plugins?.['simpl-knowledge']?.enabled;
  const pluginEnabled = enabledPref !== false && !(manifest.disabled === true && enabledPref !== true);
  check(pluginEnabled, 'Antigravity plugin enabled (re-enable simpl-knowledge in Antigravity Customizations / Plugins)');
  const rulesText = fs.readFileSync(path.join(pluginDir, 'rules/AGENTS.md'), 'utf8');
  const rulesBytes = Buffer.byteLength(rulesText, 'utf8');
  check(rulesBytes > 0 && rulesBytes <= 24000, `rules/AGENTS.md within 24 KB limit (${rulesBytes} B)`);
  check(rulesText.includes('# Candor') && rulesText.includes('# Model keys in every session') && rulesText.includes('`git-workflow`'), 'rules/AGENTS.md includes Candor, Model keys, and coding standards routing');
  const hooks = json(path.join(pluginDir, 'hooks.json'));
  const refresh = hooks['simpl-session-refresh']?.SessionStart;
  const instincts = hooks['simpl-memory-instincts']?.SessionStart;
  const prePush = hooks['simpl-checks-pre-push']?.PreToolUse;
  const postEdit = hooks['simpl-checks-post-edit']?.PostToolUse;
  const postBash = hooks['simpl-checks-post-bash']?.PostToolUse;
  const flush = hooks['simpl-checks-flush']?.PreInvocation;
  const stop = hooks['simpl-checks-stop']?.Stop;
  const loadSyncHelpers = () => {
    for (const candidate of [
      path.join(cache, 'scripts/shared-hooks/sync-antigravity-knowledge.js'),
      process.env.DOCTOR_SCRIPTS_DIR && path.join(process.env.DOCTOR_SCRIPTS_DIR, 'shared-hooks/sync-antigravity-knowledge.js'),
    ].filter(Boolean)) {
      if (!exists(candidate)) continue;
      const mod = require(candidate);
      if (typeof mod.detectAgyVersion === 'function' && typeof mod.supportsPrePushHook === 'function') return mod;
    }
    return null;
  };
  const syncHelpers = loadSyncHelpers();
  const agyVersion = syncHelpers ? syncHelpers.detectAgyVersion() : null;
  const expectPrePush = syncHelpers ? syncHelpers.supportsPrePushHook(agyVersion) : true;
  check(Array.isArray(refresh) && refresh.some(e => /adapter\.js\s+session-refresh/.test(e.command)), 'SessionStart session-refresh registered');
  check(Array.isArray(instincts) && instincts.some(e => /adapter\.js\s+load-instincts/.test(e.command)), 'SessionStart load-instincts registered');
  if (expectPrePush) {
    check(Array.isArray(prePush) && prePush.some(g => g.matcher === 'run_command' && (g.hooks || []).some(h => /simpl-checks\.js/.test(h.command) && h.command.endsWith('antigravity pre-push'))), 'PreToolUse simpl-checks pre-push registered');
  } else {
    check(!prePush, `PreToolUse simpl-checks pre-push omitted on agy ${agyVersion.raw} (< 1.5.30; upgrade agy to enable)`);
  }
  check(Array.isArray(postEdit) && postEdit.some(g => g.matcher && (g.hooks || []).some(h => /simpl-checks\.js/.test(h.command) && h.command.endsWith('antigravity post-edit'))), 'PostToolUse simpl-checks post-edit registered');
  check(Array.isArray(postBash) && postBash.some(g => g.matcher === 'run_command' && (g.hooks || []).some(h => /simpl-checks\.js/.test(h.command) && h.command.endsWith('antigravity post-bash'))), 'PostToolUse simpl-checks post-bash registered');
  check(Array.isArray(flush) && flush.some(e => /simpl-checks\.js/.test(e.command) && e.command.endsWith('antigravity flush-pending')), 'PreInvocation simpl-checks flush-pending registered');
  check(Array.isArray(stop) && stop.some(e => /simpl-checks\.js/.test(e.command) && e.command.endsWith('antigravity stop')), 'Stop simpl-checks stop registered');
  check(matches(path.join(cache, 'scripts/antigravity-hooks/adapter.js'), path.join(pluginDir, 'scripts/adapter.js')), 'Antigravity adapter matches cache');
  const sources = cacheSkills();
  let synced = 0;
  for (const source of sources) {
    const dest = path.join(pluginDir, 'skills', source.name);
    const st = fs.lstatSync(dest, { throwIfNoEntry: false });
    if (st && st.isDirectory() && !st.isSymbolicLink() && matches(path.join(source.dir, 'SKILL.md'), path.join(dest, 'SKILL.md'))) synced++;
    else check(false, `missing or incorrect Antigravity skill ${source.name}`);
  }
  check(synced === sources.length, `${synced}/${sources.length} cache skills synced in Antigravity plugin`);
});
section('Simpl-Rules commit trailer', () => {
  // git config --get exits 1 for a key that is not set.
  const config = (key) => { try { return git(home, 'config', '--global', '--get', key); } catch { return ''; } };
  check(config('hook.simpl-rules.command').includes('scripts/git-hooks/simpl-rules-trailer.sh') && config('hook.simpl-rules.event') === 'prepare-commit-msg', 'prepare-commit-msg hook in global git config; else re-run team-bootstrap.sh');
  if (config('hook.simpl-rules.enabled') === 'false') console.log('  - turned off (hook.simpl-rules.enabled=false)');
  const [major, minor] = execFileSync('git', ['version'], { encoding: 'utf8' }).match(/(\d+)\.(\d+)/).slice(1).map(Number);
  if (major < 2 || (major === 2 && minor < 54)) console.log(`  - git ${major}.${minor} runs no config hooks: no trailer until git 2.54`);
});
section('Refresh status', () => {
  const file = path.join(home, '.simpl_knowledge/state.json');
  if (exists(file)) { const state = json(file); check(state.last_refresh_ok !== false, `last refresh: ${state.last_error || 'OK'}`); }
  else console.log('  - first session refresh has not run yet');
});
console.log(`\ndoctor ${failures ? `FAILED (${failures})` : 'OK'}`);
process.exitCode = failures ? 1 : 0;
JS
