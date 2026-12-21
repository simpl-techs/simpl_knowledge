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

const fs = require('node:fs');
const path = require('node:path');
const {
  home,
  appendRefreshLog,
  resolveCacheDir,
  managedSources,
} = require('./skill-links');

const PLUGIN_DIR_NAME = 'simpl-knowledge';
const MANAGED_SKILL_MARKER = '.simpl-managed';
const LEGACY_MANAGED_SKILLS_FILE = '.simpl-managed-skills.json';
const MAX_RULE_BYTES = 24_000;
const EDIT_TOOL_MATCHER =
  'write_file|edit_file|write_to_file|replace_file_content|multi_replace_file_content';

function appendLog(message, err) {
  appendRefreshLog('sync-antigravity-knowledge', message, err);
}

function commandOnPath(name) {
  return (process.env.PATH || '').split(path.delimiter).some((dir) => {
    if (!dir) return false;
    try {
      fs.accessSync(path.join(dir, name), fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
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
  return commandOnPath('agy') || detectionDirs().some((dir) => fs.existsSync(dir));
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

function buildHooksConfig(cacheDir) {
  const checksScript = path.join(cacheDir, 'scripts', 'shared-hooks', 'simpl-checks.js');
  const checks = (event, timeout) => ({
    type: 'command',
    command: `node "${checksScript}" antigravity ${event}`,
    timeout,
  });

  return {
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
    'simpl-checks-pre-push': {
      PreToolUse: [
        {
          matcher: 'run_command',
          hooks: [checks('pre-push', 20)],
        },
      ],
    },
    'simpl-checks-post-edit': {
      PostToolUse: [
        {
          matcher: EDIT_TOOL_MATCHER,
          hooks: [checks('post-edit', 10)],
        },
      ],
    },
    'simpl-checks-post-bash': {
      PostToolUse: [
        {
          matcher: 'run_command',
          hooks: [checks('post-bash', 15)],
        },
      ],
    },
    'simpl-checks-flush': {
      PreInvocation: [checks('flush-pending', 5)],
    },
    'simpl-checks-stop': {
      Stop: [checks('stop', 20)],
    },
  };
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

function writeIfChanged(dest, content) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
  if (fs.existsSync(dest) && fs.readFileSync(dest).equals(buf)) return false;
  fs.writeFileSync(dest, buf);
  return true;
}

function readLegacyManagedSkillNames(pluginDir) {
  const file = path.join(pluginDir, LEGACY_MANAGED_SKILLS_FILE);
  if (!fs.existsSync(file)) return [];
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  return Array.isArray(parsed) ? parsed.filter((name) => typeof name === 'string') : [];
}

function isManagedSkillDir(dirPath, legacyManaged) {
  return fs.existsSync(path.join(dirPath, MANAGED_SKILL_MARKER)) || legacyManaged.has(path.basename(dirPath));
}

function syncDirectoryTree(srcDir, destDir, preserveNames = new Set()) {
  fs.mkdirSync(destDir, { recursive: true });
  const srcEntries = fs.readdirSync(srcDir, { withFileTypes: true });
  const srcNames = new Set(srcEntries.map((entry) => entry.name));

  for (const existing of fs.readdirSync(destDir, { withFileTypes: true })) {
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
      writeIfChanged(destPath, fs.readFileSync(srcPath));
      const mode = fs.statSync(srcPath).mode & 0o777;
      if (mode & 0o111) fs.chmodSync(destPath, mode);
    }
  }
}

/**
 * Materialize org skills as real files under plugin/skills/ (Antigravity's read_file
 * permission boundary denies symlinks that escape the plugin root into ~/.simpl_knowledge/cache).
 * Stamps `.simpl-managed` inside each copied skill directory before copying files so an
 * interrupted sync never strands directories as local conflicts and no central state file can corrupt.
 * Migrates older cache symlinks cleanly while preserving user-added local skills.
 */
function syncSkillsCopied(destRoot, cacheDir, sources, pluginDir, logFn) {
  fs.mkdirSync(destRoot, { recursive: true });
  const legacyManaged = new Set(readLegacyManagedSkillNames(pluginDir));
  const currentNames = new Set(sources.map((s) => s.name));
  const resolvedCache = path.resolve(cacheDir);
  const defaultCacheRoot = path.join(home(), '.simpl_knowledge', 'cache');
  const legacyRoot = path.join(home(), '.claude', 'plugins', 'cache', 'simpl_knowledge');

  for (const entry of fs.readdirSync(destRoot, { withFileTypes: true })) {
    const entryPath = path.join(destRoot, entry.name);
    const st = fs.lstatSync(entryPath);
    if (st.isSymbolicLink()) {
      const target = path.resolve(destRoot, fs.readlinkSync(entryPath));
      const ours =
        target.startsWith(`${resolvedCache}${path.sep}`) ||
        target.startsWith(`${defaultCacheRoot}${path.sep}`) ||
        target.startsWith(`${legacyRoot}${path.sep}`);
      if (ours) fs.unlinkSync(entryPath);
      continue;
    }
    if (st.isDirectory() && isManagedSkillDir(entryPath, legacyManaged) && !currentNames.has(entry.name)) {
      fs.rmSync(entryPath, { recursive: true, force: true });
    }
  }

  const markerSet = new Set([MANAGED_SKILL_MARKER]);
  const synced = [];
  const skipped = [];
  for (const src of sources) {
    const targetDir = path.join(destRoot, src.name);
    const st = fs.lstatSync(targetDir, { throwIfNoEntry: false });
    if (st && (st.isSymbolicLink() || !st.isDirectory() || !isManagedSkillDir(targetDir, legacyManaged))) {
      skipped.push(src.name);
      continue;
    }
    fs.mkdirSync(targetDir, { recursive: true });
    writeIfChanged(path.join(targetDir, MANAGED_SKILL_MARKER), 'managed by simpl_knowledge\n');
    syncDirectoryTree(src.dir, targetDir, markerSet);
    synced.push(src.name);
  }

  const legacyStatePath = path.join(pluginDir, LEGACY_MANAGED_SKILLS_FILE);
  if (fs.existsSync(legacyStatePath)) fs.unlinkSync(legacyStatePath);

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
    // Validate all inputs before touching the installed plugin directory.
    const manifest = `${JSON.stringify(buildPluginManifest(cacheDir), null, 2)}\n`;
    const rulesAgentsMd = buildRulesAgentsMd(cacheDir, dest);
    const hooksJson = `${JSON.stringify(buildHooksConfig(cacheDir), null, 2)}\n`;
    const adapterBytes = fs.readFileSync(resolveAdapterSource(cacheDir));
    const catalogSrc = path.join(cacheDir, 'catalog.md');
    const catalogBytes = fs.existsSync(catalogSrc) ? fs.readFileSync(catalogSrc) : null;

    fs.mkdirSync(dest, { recursive: true });
    writeIfChanged(path.join(dest, 'plugin.json'), manifest);
    writeIfChanged(path.join(dest, 'rules', 'AGENTS.md'), rulesAgentsMd);
    writeIfChanged(path.join(dest, 'hooks.json'), hooksJson);
    if (catalogBytes) writeIfChanged(path.join(dest, 'catalog.md'), catalogBytes);
    const adapterDest = path.join(dest, 'scripts', 'adapter.js');
    writeIfChanged(adapterDest, adapterBytes);
    fs.chmodSync(adapterDest, 0o755);

    const skillResult = syncSkillsCopied(path.join(dest, 'skills'), cacheDir, sources, dest, appendLog);
    process.stdout.write(
      `antigravity: plugin synced (${skillResult.synced.length}/${sources.length} skills synced)\n`,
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
  EDIT_TOOL_MATCHER,
  buildPluginManifest,
  buildHooksConfig,
  buildRulesAgentsMd,
};

if (require.main === module) {
  main();
}
