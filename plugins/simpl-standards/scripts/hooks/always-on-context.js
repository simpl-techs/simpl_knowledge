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

const lists = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'always-on.json'), 'utf8'));

const bodies = lists.every_session.map((name) =>
  fs
    .readFileSync(path.join(PLUGIN_ROOT, 'skills', name, 'SKILL.md'), 'utf8')
    .replace(/^---\n[\s\S]*?\n---\n/, '')
    .trim(),
);

const names = (list) => list.map((name) => `\`${name}\``).join(', ');

// Every session, not only coding ones: trying an agent, a prompt or an eval
// from a chat calls models too, and the doppler skill is opened only for code.
// The rule is read from the skill (up to its maintainer notes), so it has one source.
const doppler = fs.readFileSync(path.join(PLUGIN_ROOT, 'skills', 'doppler', 'SKILL.md'), 'utf8');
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
  `When the task writes, changes or reviews code, tests, git history or infrastructure, open these skills before you start (Skill tool): ${names(lists.coding_start)}.`,
  `Open the others before you act in their area (their descriptions and the routing table in \`coding-standards\` say when): ${names(lists.coding_on_demand)}.`,
  'For a work mode, implementation or review, read change-loop/harness.json in the simpl-standards skills. Use its assigned role and delivery target even after resuming.',
  'Skip coding procedures for writing, design, research or chat.',
].join('\n');

process.stdout.write(
  `${JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'SessionStart',
      additionalContext: ['[simpl_knowledge always-on context]', ...bodies, modelKeys, coding].join('\n\n'),
    },
  })}\n`,
);
