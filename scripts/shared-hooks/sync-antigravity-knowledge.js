#!/usr/bin/env node
/**
 * sync-antigravity-knowledge.js — materialize the org Antigravity plugin from cache.
 *
 * Writes ~/.gemini/config/plugins/simpl-knowledge/:
 *   - plugin.json        manifest (documented fields only)
 *   - rules/AGENTS.md    always-on every_session bodies + Model keys + coding router (via always-on-context.js)
 *   - hooks.json         plugin-root lifecycle hooks (SessionStart refresh/instincts + simpl-checks)
 *   - scripts/adapter.js Antigravity SessionStart protojson <-> shared-hooks bridge
 *   - catalog.md         copy of internal libraries catalog (inside plugin root for read_file boundary)
 *   - skills/<name>/     real copied skill trees from plugins/*\/skills/<name> (no escaping symlinks)
 *
 * Invoked by team-bootstrap.sh, install-team.sh, and session-refresh.js.
 * Exits nonzero on incomplete sync; session hooks catch and surface it.
 *
 * Env:
 *   SIMPL_KNOWLEDGE_CACHE   — override cache dir
 *   SIMPL_ANTIGRAVITY_FORCE — set to 1 to run even when no Antigravity install is detected
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const {
  home,
  appendRefreshLog,
  resolveCacheDir,
  managedSources,
} = require('./skill-links');

const PLUGIN_DIR_NAME = 'simpl-knowledge';
const MANAGED_SKILL_MARKER = '.simpl-managed';
const MAX_RULE_BYTES = 24_000;
const MIN_PRE_PUSH_VERSION = [1, 5, 30];
const TMP_ENTRY_RE = /^\..*\.\d+\.[0-9a-f]{12}\.tmp$/;
const STALE_TMP_MS = 5 * 60_000;
const EDIT_TOOL_MATCHER =
  'write_file|edit_file|write_to_file|replace_file_content|multi_replace_file_content';

function appendLog(message, err) {
  appendRefreshLog('sync-antigravity-knowledge', message, err);
}

function findAgyBin() {
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir || !path.isAbsolute(dir)) continue;
    const candidate = path.join(dir, 'agy');
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch {
      /* continue */
    }
  }
  const localBin = path.join(home(), '.local', 'bin', 'agy');
  try {
    fs.accessSync(localBin, fs.constants.X_OK);
    if (fs.statSync(localBin).isFile()) return localBin;
  } catch {
    /* ignore */
  }
  return null;
}

function parseSemver(text) {
  const match = String(text || '').match(/(\d+)\.(\d+)\.(\d+)/);
  return match ? match.slice(1, 4).map(Number) : null;
}

function versionAtLeast(actual, minimum) {
  for (let i = 0; i < 3; i += 1) {
    if (actual[i] !== minimum[i]) return actual[i] > minimum[i];
  }
  return true;
}

function detectAgyVersion() {
  const bin = findAgyBin();
  if (!bin) return null;
  try {
    const out = execFileSync(bin, ['--version'], {
      encoding: 'utf8',
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
    const parts = parseSemver(out);
    if (!parts) appendLog(`agy --version output unparseable (${bin}): ${out}`);
    return parts ? { raw: parts.join('.'), parts } : null;
  } catch (err) {
    appendLog(`agy --version failed (${bin})`, err);
    return null;
  }
}

/**
 * Antigravity CLI < 1.5.30 treated PreToolUse `{}` (no `decision`) as a deny, which would
 * block every run_command. Omit pre-push when an older `agy` binary is detected; Desktop-only
 * installs (no `agy` on PATH, auto-updating 2.x versioning) keep pre-push enabled.
 */
function supportsPrePushHook(version = detectAgyVersion()) {
  if (!version) return true;
  return versionAtLeast(version.parts, MIN_PRE_PUSH_VERSION);
}

function detectionDirs() {
  return [
    path.join(home(), '.gemini', 'antigravity'),
    path.join(home(), '.gemini', 'antigravity-cli'),
    path.join(home(), '.gemini', 'antigravity-ide'),
    path.join(home(), '.gemini', 'config'),
    path.join(home(), 'Library', 'Application Support', 'Antigravity'),
  ];
}

function antigravityDetected() {
  if (process.env.SIMPL_ANTIGRAVITY_FORCE === '1') return true;
  return Boolean(findAgyBin()) || detectionDirs().some((dir) => fs.existsSync(dir));
}

function pluginRoot() {
  return path.join(home(), '.gemini', 'config', 'plugins', PLUGIN_DIR_NAME);
}

function readStandardsVersion(cacheDir) {
  const manifest = path.join(cacheDir, 'plugins', 'simpl-standards', '.claude-plugin', 'plugin.json');
  if (!fs.existsSync(manifest)) return '0.1.0';
  const parsed = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  return String(parsed.version || '0.1.0');
}

function buildPluginManifest(cacheDir) {
  return {
    name: PLUGIN_DIR_NAME,
    displayName: 'SimpL Knowledge',
    description:
      'Shared simpl-techs engineering standards, internal library skills, always-on rules, session refresh, and simpl-checks hooks.',
    version: readStandardsVersion(cacheDir),
    author: {
      name: 'simpl-techs',
      url: 'https://github.com/simpl-techs',
    },
    repository: {
      type: 'git',
      url: 'https://github.com/simpl-techs/simpl_knowledge',
    },
  };
}

function buildHooksConfig(cacheDir, { includePrePush = true } = {}) {
  const checksScript = path.join(cacheDir, 'scripts', 'shared-hooks', 'simpl-checks.js');
  const checks = (event, timeout) => ({
    type: 'command',
    command: `node "${checksScript}" antigravity ${event}`,
    timeout,
  });

  const hooks = {
    'simpl-session-refresh': {
      SessionStart: [
        {
          type: 'command',
          command: 'node ./scripts/adapter.js session-refresh',
          timeout: 25,
        },
      ],
    },
    'simpl-memory-instincts': {
      SessionStart: [
        {
          type: 'command',
          command: 'node ./scripts/adapter.js load-instincts',
          timeout: 5,
        },
      ],
    },
  };
  if (includePrePush) {
    hooks['simpl-checks-pre-push'] = {
      PreToolUse: [
        {
          matcher: 'run_command',
          hooks: [checks('pre-push', 20)],
        },
      ],
    };
  }
  hooks['simpl-checks-post-edit'] = {
    PostToolUse: [
      {
        matcher: EDIT_TOOL_MATCHER,
        hooks: [checks('post-edit', 10)],
      },
    ],
  };
  hooks['simpl-checks-post-bash'] = {
    PostToolUse: [
      {
        matcher: 'run_command',
        hooks: [checks('post-bash', 15)],
      },
    ],
  };
  hooks['simpl-checks-flush'] = {
    PreInvocation: [checks('flush-pending', 5)],
  };
  hooks['simpl-checks-stop'] = {
    Stop: [checks('stop', 20)],
  };
  return hooks;
}

/**
 * Build rules/AGENTS.md (plain markdown, no frontmatter — always on while plugin is enabled).
 * Delegates section assembly directly to plugins/simpl-standards/scripts/hooks/always-on-context.js
 * so Claude Code and Antigravity share one source of truth.
 */
function buildRulesAgentsMd(cacheDir, pluginDir = pluginRoot()) {
  const standardsRoot = path.join(cacheDir, 'plugins', 'simpl-standards');
  const builderPath = path.join(standardsRoot, 'scripts', 'hooks', 'always-on-context.js');
  if (!fs.existsSync(builderPath)) {
    throw new Error(`Incomplete cache: missing ${builderPath}`);
  }
  const { buildAlwaysOnSections } = require(builderPath);
  if (typeof buildAlwaysOnSections !== 'function') {
    throw new Error(`Incomplete cache: ${builderPath} does not export buildAlwaysOnSections`);
  }
  const { bodies, modelKeys, coding } = buildAlwaysOnSections(standardsRoot, { skillToolHint: '' });
  const catalogPath = fs.existsSync(path.join(cacheDir, 'catalog.md'))
    ? path.join(pluginDir, 'catalog.md')
    : path.join(cacheDir, 'catalog.md');
  const catalogLine = `Internal library catalog: \`${catalogPath}\` — read it before writing new integration code.`;
  const largeSkillNote =
    'Large library skills (e.g. `simpl_core`, `simpl_api`) exceed one `read_file` chunk (800 lines / 46 KB); use `StartLine`/`ByteOffset` or search within the skill file when you need sections further down.';

  const content =
    [
      '<!-- Managed by simpl_knowledge — do not edit; regenerated on session refresh. -->',
      ...bodies,
      modelKeys,
      `${coding}\n\n${catalogLine}\n${largeSkillNote}`,
    ].join('\n\n') + '\n';

  if (Buffer.byteLength(content, 'utf8') > MAX_RULE_BYTES) {
    throw new Error(`Generated rules/AGENTS.md exceeds Antigravity ${MAX_RULE_BYTES}-byte limit`);
  }
  return content;
}

function resolveAdapterSource(cacheDir) {
  const fromCache = path.join(cacheDir, 'scripts', 'antigravity-hooks', 'adapter.js');
  if (fs.existsSync(fromCache)) return fromCache;
  const local = path.resolve(__dirname, '..', 'antigravity-hooks', 'adapter.js');
  if (fs.existsSync(local)) return local;
  throw new Error(`Missing Antigravity hook adapter (${fromCache})`);
}

function writeIfChanged(dest, content, { mode } = {}) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
  try {
    if (fs.readFileSync(dest).equals(buf)) {
      if (mode !== undefined && (fs.statSync(dest).mode & 0o777) !== mode) {
        fs.chmodSync(dest, mode);
      }
      return false;
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const tmp = path.join(
    path.dirname(dest),
    `.${path.basename(dest)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`,
  );
  try {
    fs.writeFileSync(tmp, buf);
    if (mode !== undefined) fs.chmodSync(tmp, mode);
    fs.renameSync(tmp, dest);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
  return true;
}

function isManagedSkillDir(dirPath) {
  return fs.existsSync(path.join(dirPath, MANAGED_SKILL_MARKER));
}

function pruneStaleTmpEntries(dir, now = Date.now()) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!TMP_ENTRY_RE.test(entry.name)) continue;
    const entryPath = path.join(dir, entry.name);
    const st = fs.lstatSync(entryPath, { throwIfNoEntry: false });
    if (st && now - st.mtimeMs > STALE_TMP_MS) {
      fs.rmSync(entryPath, { recursive: true, force: true });
    }
  }
}

function syncDirectoryTree(srcDir, destDir, preserveNames = new Set()) {
  fs.mkdirSync(destDir, { recursive: true });
  const srcEntries = fs.readdirSync(srcDir, { withFileTypes: true });
  const srcNames = new Set(srcEntries.map((entry) => entry.name));
  const now = Date.now();

  for (const existing of fs.readdirSync(destDir, { withFileTypes: true })) {
    if (TMP_ENTRY_RE.test(existing.name)) {
      const tmpPath = path.join(destDir, existing.name);
      const tmpStat = fs.lstatSync(tmpPath, { throwIfNoEntry: false });
      if (tmpStat && now - tmpStat.mtimeMs > STALE_TMP_MS) {
        fs.rmSync(tmpPath, { recursive: true, force: true });
      }
      continue;
    }
    if (!srcNames.has(existing.name) && !preserveNames.has(existing.name)) {
      fs.rmSync(path.join(destDir, existing.name), { recursive: true, force: true });
    }
  }

  for (const entry of srcEntries) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    const destStat = fs.lstatSync(destPath, { throwIfNoEntry: false });
    if (entry.isDirectory()) {
      if (destStat && (!destStat.isDirectory() || destStat.isSymbolicLink())) {
        fs.rmSync(destPath, { recursive: true, force: true });
      }
      syncDirectoryTree(srcPath, destPath);
    } else if (entry.isFile()) {
      if (destStat && (destStat.isDirectory() || destStat.isSymbolicLink())) {
        fs.rmSync(destPath, { recursive: true, force: true });
      }
      const mode = fs.statSync(srcPath).mode & 0o777;
      writeIfChanged(destPath, fs.readFileSync(srcPath), mode & 0o111 ? { mode } : {});
    }
  }
}

function stageNewSkill(destRoot, src, markerSet) {
  const targetDir = path.join(destRoot, src.name);
  const stageDir = path.join(
    destRoot,
    `.${src.name}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`,
  );
  try {
    fs.mkdirSync(stageDir, { recursive: true });
    writeIfChanged(path.join(stageDir, MANAGED_SKILL_MARKER), 'managed by simpl_knowledge\n');
    syncDirectoryTree(src.dir, stageDir, markerSet);
    try {
      fs.renameSync(stageDir, targetDir);
      return 'synced';
    } catch (err) {
      if (!['EEXIST', 'ENOTEMPTY', 'EISDIR', 'ENOTDIR', 'EPERM'].includes(err.code)) throw err;
      const st = fs.lstatSync(targetDir, { throwIfNoEntry: false });
      if (st && st.isDirectory() && !st.isSymbolicLink() && isManagedSkillDir(targetDir)) {
        syncDirectoryTree(src.dir, targetDir, markerSet);
        return 'synced';
      }
      return 'skipped';
    }
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}

/**
 * Materialize org skills as real files under plugin/skills/ (Antigravity's read_file
 * permission boundary denies symlinks that escape the plugin root into ~/.simpl_knowledge/cache).
 * Builds each new skill in a sibling temp dir with `.simpl-managed` before atomically renaming
 * it into place, so concurrent or interrupted first syncs never strand unmarked folders.
 */
function syncSkillsCopied(destRoot, sources, logFn) {
  fs.mkdirSync(destRoot, { recursive: true });
  const currentNames = new Set(sources.map((s) => s.name));
  const now = Date.now();

  for (const entry of fs.readdirSync(destRoot, { withFileTypes: true })) {
    const entryPath = path.join(destRoot, entry.name);
    const st = fs.lstatSync(entryPath, { throwIfNoEntry: false });
    if (!st) continue;
    if (TMP_ENTRY_RE.test(entry.name)) {
      if (now - st.mtimeMs > STALE_TMP_MS) {
        fs.rmSync(entryPath, { recursive: true, force: true });
      }
      continue;
    }
    if (st.isDirectory() && !st.isSymbolicLink() && isManagedSkillDir(entryPath) && !currentNames.has(entry.name)) {
      fs.rmSync(entryPath, { recursive: true, force: true });
    }
  }

  const markerSet = new Set([MANAGED_SKILL_MARKER]);
  const synced = [];
  const skipped = [];
  for (const src of sources) {
    const targetDir = path.join(destRoot, src.name);
    const st = fs.lstatSync(targetDir, { throwIfNoEntry: false });
    if (!st) {
      const outcome = stageNewSkill(destRoot, src, markerSet);
      (outcome === 'synced' ? synced : skipped).push(src.name);
      continue;
    }
    if (st.isSymbolicLink() || !st.isDirectory() || !isManagedSkillDir(targetDir)) {
      skipped.push(src.name);
      continue;
    }
    syncDirectoryTree(src.dir, targetDir, markerSet);
    synced.push(src.name);
  }

  if (skipped.length && typeof logFn === 'function') {
    logFn(`${destRoot}: kept local skill dirs, not overwritten: ${skipped.join(', ')}`);
  }
  return { synced, skipped };
}

function main() {
  try {
    if (!antigravityDetected()) {
      process.stdout.write('antigravity: not detected, skipped\n');
      return;
    }
    const cacheDir = resolveCacheDir(process.argv[2]);
    if (!cacheDir) {
      throw new Error('No simpl_knowledge cache on disk');
    }
    const sources = managedSources(cacheDir);
    if (!sources.length) throw new Error(`No skills in ${cacheDir}`);
    if (new Set(sources.map((s) => s.name)).size !== sources.length) {
      throw new Error('Duplicate skill directory names in cache');
    }

    const dest = pluginRoot();
    const agyVersion = detectAgyVersion();
    const includePrePush = supportsPrePushHook(agyVersion);
    // Validate all inputs before touching the installed plugin directory.
    const manifest = `${JSON.stringify(buildPluginManifest(cacheDir), null, 2)}\n`;
    const rulesAgentsMd = buildRulesAgentsMd(cacheDir, dest);
    const hooksJson = `${JSON.stringify(buildHooksConfig(cacheDir, { includePrePush }), null, 2)}\n`;
    const adapterBytes = fs.readFileSync(resolveAdapterSource(cacheDir));
    const catalogSrc = path.join(cacheDir, 'catalog.md');
    const catalogBytes = fs.existsSync(catalogSrc) ? fs.readFileSync(catalogSrc) : null;

    fs.mkdirSync(dest, { recursive: true });
    pruneStaleTmpEntries(dest);
    pruneStaleTmpEntries(path.join(dest, 'rules'));
    pruneStaleTmpEntries(path.join(dest, 'scripts'));
    writeIfChanged(path.join(dest, 'plugin.json'), manifest);
    writeIfChanged(path.join(dest, 'rules', 'AGENTS.md'), rulesAgentsMd);
    writeIfChanged(path.join(dest, 'hooks.json'), hooksJson);
    if (catalogBytes) writeIfChanged(path.join(dest, 'catalog.md'), catalogBytes);
    writeIfChanged(path.join(dest, 'scripts', 'adapter.js'), adapterBytes, { mode: 0o755 });

    const skillResult = syncSkillsCopied(path.join(dest, 'skills'), sources, appendLog);
    const prePushNote = includePrePush ? '' : `; pre-push hook omitted on agy ${agyVersion.raw} < 1.5.30`;
    process.stdout.write(
      `antigravity: plugin synced (${skillResult.synced.length}/${sources.length} skills synced${prePushNote})\n`,
    );
    if (skillResult.skipped.length) process.exitCode = 1;
  } catch (e) {
    appendLog('failed', e);
    process.exitCode = 1;
  }
}

module.exports = {
  PLUGIN_DIR_NAME,
  MAX_RULE_BYTES,
  MIN_PRE_PUSH_VERSION,
  EDIT_TOOL_MATCHER,
  buildPluginManifest,
  buildHooksConfig,
  buildRulesAgentsMd,
  detectAgyVersion,
  supportsPrePushHook,
};

if (require.main === module) {
  main();
}
