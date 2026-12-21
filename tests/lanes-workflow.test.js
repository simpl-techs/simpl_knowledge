const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function workflow(file) {
  return fs.readFileSync(path.join(__dirname, '../.github/workflows', file), 'utf8');
}

describe('Lanes in the public Knowledge repository', () => {
  it('runs privileged Lanes only after the PR signal or validation finishes', () => {
    const lanes = workflow('lanes.yml');
    const validation = workflow('validate-agent-infra.yml');

    const validationName = validation.match(/^name: (.+)$/m)[1];
    const signalName = workflow('review.yml').match(/^name: (.+)$/m)[1];

    assert.doesNotMatch(lanes, /pull_request_target|^  pull_request(?:_review)?:/m);
    assert.match(lanes, /^on:\n  workflow_run:\n +workflows: .*\n +types: \[completed\]$/m);
    assert.ok(lanes.includes(`workflows: [${validationName}, ${signalName}]`));
    assert.match(validation, /^  pull_request:$/m);
    assert.match(lanes, /github\.event\.workflow_run\.event == 'pull_request'/);
    assert.match(lanes, /^    runs-on: ubuntu-latest$/m);
    assert.doesNotMatch(lanes, /uses: .*\.github\/workflows\/|secrets: inherit/);
    assert.match(lanes, /LANES_CHECKS_WORKFLOW: validate-agent-infra\.yml/);
    assert.match(lanes, /python -I -m simpl_devops\.lanes/);
    assert.match(lanes, /name: lanes-verdict/);
  });

  it('signals PR changes, labels and reviews without secrets or PR code', () => {
    const review = workflow('review.yml');

    const actions = review.match(/^  pull_request:\n +branches: \[main\]\n +types: \[([^\]]+)\]/m);

    assert.deepEqual(actions?.[1].split(/,\s*/).sort(), [
      'labeled', 'opened', 'ready_for_review', 'reopened', 'synchronize', 'unlabeled',
    ]);
    assert.match(review, /pull_request_review:\n +types: \[submitted, dismissed\]/);
    assert.match(review, /^permissions: \{\}$/m);
    assert.doesNotMatch(review, /pull_request_target|environment:|\$\{\{|uses:/);
    assert.match(workflow('lanes.yml'), /github\.event\.workflow_run\.event == 'pull_request_review'/);
  });

  it('separates the source token from the verdict token and never checks out PR code', () => {
    const lanes = workflow('lanes.yml');

    const steps = lanes.split(/^      - /m).slice(1);
    const checkouts = steps.filter(step => step.includes('uses: actions/checkout@'));
    const tokens = steps.filter(step => step.includes('uses: actions/create-github-app-token@'));

    assert.match(lanes, /^permissions: \{\}$/m);
    assert.match(lanes, /environment:\n      name: lanes/);
    assert.match(lanes, /github\.ref == 'refs\/heads\/main'/);
    assert.equal(checkouts.length, 1);
    assert.match(checkouts[0], /repository: simpl-techs\/simpl_devops\n +ref: refs\/heads\/main\n/);
    assert.match(checkouts[0], /token: \$\{\{ steps\.source\.outputs\.token \}\}/);
    assert.match(checkouts[0], /persist-credentials: false/);
    assert.equal(tokens.length, 2);
    assert.match(tokens[0], /id: source\b[\s\S]*repositories: simpl_devops\n +permission-contents: read\n/);
    assert.doesNotMatch(tokens[0], /permission-.*: write/);
    assert.match(tokens[1], /id: knowledge\b[\s\S]*repositories: simpl_knowledge\n/);
    assert.ok(tokens[1].includes("permission-contents: ${{ needs.resolve.outputs.internal == 'true' && 'write' || 'read' }}"));
    assert.match(tokens[1], /permission-statuses: write/);
    for (const step of steps) assert.doesNotMatch(step, /github\.event\b|github\.head_ref\b/);
  });

  it('lets the Knowledge app token create and edit the verdict on a PR', () => {
    const steps = workflow('lanes.yml').split(/^      - /m);

    const token = steps.find(step => step.includes('id: knowledge\n'));
    const evaluate = steps.find(step => step.includes('python -I -m simpl_devops.lanes'));

    assert.match(token, /^ +permission-pull-requests: write$/m);
    assert.match(token, /^ +permission-issues: write$/m);
    assert.match(evaluate, /LANES_TOKEN: \$\{\{ steps\.knowledge\.outputs\.token \}\}/);
  });
});

describe('Lanes PR lookup', () => {
  const lanes = workflow('lanes.yml');
  const script = lanes.split('          script: |\n')[1].split('\n\n  lanes:')[0];
  const run = {
    event: 'pull_request', pull_requests: [], head_branch: 'feature', head_sha: 'abc',
    head_repository: { id: 2, full_name: 'alice/fork' },
  };
  const pr = {
    number: 7, head: { repo: { id: 2 }, ref: 'feature', sha: 'abc' },
    base: { repo: { id: 1 }, ref: 'main' },
  };

  function resolve(payload, candidates, outputs = {}) {
    const core = { setOutput(name, value) { outputs[name] = value; } };
    const context = {
      repo: { owner: 'simpl-techs', repo: 'simpl_knowledge' },
      payload: { repository: { id: 1 }, ...payload },
    };
    const github = {
      rest: { pulls: { list: 'list' } },
      async paginate(method, params) {
        assert.ok(candidates, 'unexpected API lookup');
        assert.equal(method, 'list');
        assert.equal(params.head, 'alice:feature');
        assert.equal(params.state, 'open');
        assert.equal(params.base, 'main');
        return candidates;
      },
    };
    return vm.runInNewContext('(async () => {\n' + script + '\n})()', { context, github, core });
  }

  it('uses the PR named by the workflow run without a lookup', async () => {
    const payload = { workflow_run: { ...run, pull_requests: [pr] } };

    const number = await resolve(payload);

    assert.equal(number, '7');
  });

  it('recovers the exact fork PR for checks and reviews only while its head matches', async () => {
    const unrelated = [
      { ...pr, head: { ...pr.head, repo: { id: 3 } } },
      { ...pr, head: { ...pr.head, ref: 'other' } },
      { ...pr, head: { ...pr.head, sha: 'newer' } },
      { ...pr, base: { ...pr.base, ref: 'other' } },
      { ...pr, base: { ...pr.base, repo: { id: 4 } } },
    ];
    assert.equal(await resolve({ workflow_run: run }, unrelated), '');
    assert.equal(await resolve({ workflow_run: run }, [...unrelated, pr]), '7');
    const review = { ...run, event: 'pull_request_review' };
    assert.equal(await resolve({ workflow_run: review }, [pr]), '7');
    assert.equal(await resolve({ workflow_run: { ...run, head_repository: null } }), '');
    assert.match(lanes, /LANES_PR: \$\{\{ needs\.resolve\.outputs\.number \}\}/);
    assert.ok(lanes.includes('.workflow_run.pull_requests = [{number: $number}]'));
  });

  it('grants merge permissions only to a known internal PR targeting main', async () => {
    const internal = { ...pr, head: { ...pr.head, repo: { id: 1 } } };
    const external = { ...pr, labels: [{ name: 'simpl-merge' }] };
    for (const candidate of [internal, external, { number: 7 },
      { ...internal, base: { ...pr.base, ref: 'other' } }]) {
      for (const event of ['pull_request', 'pull_request_review']) {
        const outputs = {};
        await resolve({ workflow_run: { ...run, event, pull_requests: [candidate] } }, undefined, outputs);
        assert.equal(outputs.internal === 'true', candidate === internal);
      }
    }
    const fallback = {};
    await resolve({ workflow_run: run }, [external], fallback);
    assert.notEqual(fallback.internal, 'true');
  });

  it('refuses to choose between multiple PRs', async () => {
    const candidates = [pr, { ...pr, number: 8 }];
    await assert.rejects(resolve({ workflow_run: run }, candidates), /Ambiguous/);
    await assert.rejects(resolve({ workflow_run: { ...run, pull_requests: candidates } }), /Ambiguous/);
  });
});
