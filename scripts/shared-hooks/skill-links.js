#!/usr/bin/env node
/**
 * skill-links.js — shared cache resolution, skill discovery, and symlink sync
 * used by sync-codex-knowledge.js and sync-antigravity-knowledge.js.
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

function home() {
  return os.homedir();
}

function appendRefreshLog(source, message, err) {
  try {
    const dir = path.join(home(), '.simpl_knowledge');
    fs.mkdirSync(dir, { recursive: true });
    const lines = [
      `[${new Date().toISOString()}] ${source}: ${message}`,
      err && (err.stack || String(err)),
      '',
    ].filter(Boolean);
    fs.appendFileSync(path.join(dir, 'refresh.log'), lines.join('\n'));
  } catch {
    /* ignore logging failures */
  }
  console.error(`[simpl-hooks] ${source}: ${message}`);
  if (err) console.error(err.stack || err);
}

function resolveCacheDir(explicit) {
  if (explicit && fs.existsSync(explicit)) return path.resolve(explicit);
  if (process.env.SIMPL_KNOWLEDGE_CACHE) {
    const p = path.resolve(process.env.SIMPL_KNOWLEDGE_CACHE);
    if (fs.existsSync(p)) return p;
  }
  const cache = path.join(home(), '.simpl_knowledge', 'cache');
  return fs.existsSync(cache) ? cache : null;
}

/** Every skill shipped by the org plugins, keyed by directory name. */
function managedSources(cacheDir) {
  const pluginsRoot = path.join(cacheDir, 'plugins');
  if (!fs.existsSync(pluginsRoot)) return [];
  const out = [];
  for (const plugin of fs.readdirSync(pluginsRoot, { withFileTypes: true })) {
    if (!plugin.isDirectory()) continue;
    const skillsRoot = path.join(pluginsRoot, plugin.name, 'skills');
    if (!fs.existsSync(skillsRoot)) continue;
    for (const skill of fs.readdirSync(skillsRoot, { withFileTypes: true })) {
      if (!skill.isDirectory()) continue;
      const dir = path.join(skillsRoot, skill.name);
      if (fs.existsSync(path.join(dir, 'SKILL.md'))) out.push({ name: skill.name, dir });
    }
  }
  return out;
}

/** Symlink managed skills into one dir, dropping stale org-owned links while preserving local dirs. */
function linkSkillsInto(destRoot, cacheDir, sources, logFn) {
  fs.mkdirSync(destRoot, { recursive: true });

  const resolvedCache = path.resolve(cacheDir);
  const legacyRoot = path.join(home(), '.claude', 'plugins', 'cache', 'simpl_knowledge');

  for (const entry of fs.readdirSync(destRoot, { withFileTypes: true })) {
    const dest = path.join(destRoot, entry.name);
    if (!fs.lstatSync(dest).isSymbolicLink()) continue;
    if (entry.name === '.system') continue;
    const target = path.resolve(destRoot, fs.readlinkSync(dest));
    const ours =
      target.startsWith(`${resolvedCache}${path.sep}`) ||
      target.startsWith(`${legacyRoot}${path.sep}`);
    if (ours) fs.unlinkSync(dest);
  }

  const linked = [];
  const skipped = [];
  for (const src of sources) {
    const dest = path.join(destRoot, src.name);
    if (fs.existsSync(dest) || fs.lstatSync(dest, { throwIfNoEntry: false })) {
      skipped.push(src.name);
      continue;
    }
    fs.symlinkSync(src.dir, dest);
    linked.push(src.name);
  }
  if (skipped.length && typeof logFn === 'function') {
    logFn(`${destRoot}: kept local skill dirs, not linked: ${skipped.join(', ')}`);
  }
  return { linked, skipped };
}

module.exports = {
  home,
  appendRefreshLog,
  resolveCacheDir,
  managedSources,
  linkSkillsInto,
};
