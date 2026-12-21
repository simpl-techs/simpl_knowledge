#!/usr/bin/env node
/**
 * always-on-context.js — Claude Code SessionStart: the always-on simpl skills.
 *
 * Cursor (alwaysApply) and Codex (AGENTS.md "Always read these") already get
 * them. Claude Code opens a skill only when its description matches the request,
 * so this hook injects the `every_session` skill bodies, names the
 * `coding_start` skills to open before coding work and the `coding_on_demand`
 * ones to open per area. The lists live in always-on.json, which also drives
 * alwaysApply in the Cursor rules.
 *
 * Synchronous on purpose: async hook output reaches the session after the first
 * turn.
 *
 * Output: Claude SessionStart JSON with hookSpecificOutput.additionalContext.
 */

const fs = require('node:fs');
const path = require('node:path');

const PLUGIN_ROOT = path.join(__dirname, '..', '..');

/**
 * Single source of truth for always-on standard bodies, the doppler Model keys rule,
 * and the coding skill router. Shared by Claude Code SessionStart and Antigravity sync.
 */
function buildAlwaysOnSections(standardsRoot, { skillToolHint = ' (Skill tool)' } = {}) {
  const alwaysOnPath = path.join(standardsRoot, 'always-on.json');
  if (!fs.existsSync(alwaysOnPath)) {
    throw new Error(`Incomplete cache: missing ${alwaysOnPath}`);
  }
  const lists = JSON.parse(fs.readFileSync(alwaysOnPath, 'utf8'));
  const everySession = Array.isArray(lists.every_session) ? lists.every_session : [];
  const codingStart = Array.isArray(lists.coding_start) ? lists.coding_start : [];
  const codingOnDemand = Array.isArray(lists.coding_on_demand) ? lists.coding_on_demand : [];

  const all = new Set([...everySession, ...codingStart, ...codingOnDemand]);
  if (!all.has('git-workflow') || !everySession.length) {
    throw new Error('Incomplete cache: always-on.json missing required standards');
  }

  const bodies = everySession.map((name) => {
    const skillPath = path.join(standardsRoot, 'skills', name, 'SKILL.md');
    if (!fs.existsSync(skillPath)) {
      throw new Error(`Incomplete cache: missing every_session skill ${skillPath}`);
    }
    return fs
      .readFileSync(skillPath, 'utf8')
      .replace(/^---\n[\s\S]*?\n---\n/, '')
      .trim();
  });

  const names = (list) => list.map((name) => `\`${name}\``).join(', ');

  // Every session, not only coding ones: trying an agent, a prompt or an eval
  // from a chat calls models too, and the doppler skill is opened only for code.
  // The rule is read from the skill (up to its maintainer notes), so it has one source.
  const dopplerPath = path.join(standardsRoot, 'skills', 'doppler', 'SKILL.md');
  if (!fs.existsSync(dopplerPath)) {
    throw new Error(`Incomplete cache: missing ${dopplerPath}`);
  }
  const doppler = fs.readFileSync(dopplerPath, 'utf8');
  const modelKeysRule = doppler.match(/^## Model keys[^\n]*\n([\s\S]*?)\nMaintainers:/m);
  if (!modelKeysRule) throw new Error('doppler SKILL.md: "## Model keys" section with "Maintainers:" not found');
  const modelKeys = [
    '# Model keys in every session',
    '',
    modelKeysRule[1].trim(),
    '',
    'Details and maintainer steps: `doppler`, "Model keys".',
  ].join('\n');

  const coding = [
    '# simpl standards in coding sessions',
    '',
    `When the task writes, changes or reviews code, tests, git history or infrastructure, open these skills before you start${skillToolHint}: ${names(codingStart)}.`,
    `Open the others before you act in their area (their descriptions and the routing table in \`coding-standards\` say when): ${names(codingOnDemand)}.`,
    'For a work mode, implementation or review, read change-loop/harness.json in the simpl-standards skills. Use its assigned role and delivery target even after resuming.',
    'Skip coding procedures for writing, design, research or chat.',
  ].join('\n');

  return { bodies, modelKeys, coding };
}

module.exports = { buildAlwaysOnSections };

if (require.main === module) {
  const { bodies, modelKeys, coding } = buildAlwaysOnSections(PLUGIN_ROOT);
  process.stdout.write(
    `${JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'SessionStart',
        additionalContext: ['[simpl_knowledge always-on context]', ...bodies, modelKeys, coding].join('\n\n'),
      },
    })}\n`,
  );
}
