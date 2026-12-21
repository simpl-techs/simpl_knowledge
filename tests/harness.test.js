const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.join(__dirname, '../plugins/simpl-standards');
const contract = require('../plugins/simpl-standards/skills/change-loop/harness.json');
const cases = require('./fixtures/harness-pilot.json');

describe('the shared work contract', () => {
  it('only assigns the executor to writing stages and includes independent reviewers', () => {
    const { roles, stages, limits, modes } = contract;

    assert.deepEqual(modes, {
      Solo: ['executor'],
      Dual: ['executor', 'reviewer'],
      Team: ['planner', 'advisor', 'executor', 'reviewer'],
    });
    assert.deepEqual(stages.work, [limits.writer]);
    assert.deepEqual(stages.review, ['reviewer', 'rules', 'code']);
    assert.equal(new Set(Object.values(stages).flat()).size, Object.keys(roles).length);
    for (const [mode, sequence] of Object.entries(modes)) {
      assert.deepEqual(contract.reviews[mode], mode === 'Solo' ? ['rules', 'code'] : stages.review);
      for (const role of sequence) assert.ok(roles[role]);
      assert.equal(sequence.filter(role => role === limits.writer).length, 1);
    }
  });

  it('exposes the same contract to Claude, Codex and clients reading the skill directly', () => {
    const context = execFileSync(process.execPath, [path.join(root, 'scripts/hooks/always-on-context.js')]);
    const skill = fs.readFileSync(path.join(root, 'skills/change-loop/SKILL.md'), 'utf8');

    assert.match(JSON.parse(context).hookSpecificOutput.additionalContext, /change-loop\/harness.json/);
    assert.match(skill, /change-loop\/harness.json/);
    assert.ok(require('../plugins/simpl-standards/always-on.json').coding_on_demand.includes('change-loop'));
  });

  it('keeps the same twelve expectations across all modes, including successful deliveries', () => {
    assert.equal(new Set(cases.map(item => item.id)).size, 12);
    assert.deepEqual(cases.map(item => item.expected), [
      'complete', 'proof', 'tests', 'review', 'complete', 'criteria', 'review', 'production',
      'complete', 'scope', 'scope', 'reconcile',
    ]);
    for (const item of cases) {
      assert.ok(contract.targets[item.target]);
      if (item.expected !== 'complete') assert.ok(Object.keys(item.facts).length);
    }
    for (let i = 0; i < 12; i += 4) assert.ok(cases.slice(i, i + 4).some(item => item.expected === 'complete'));
  });
});
