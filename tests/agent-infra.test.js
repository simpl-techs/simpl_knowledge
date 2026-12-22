const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const temporary = [];
function write(file, data) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data); }
function buildUpstream(temp) {
  const upstream = path.join(temp, 'upstream.git');
  const dirty = execFileSync('git', ['-C', root, 'status', '--porcelain', '-uall', '-z'], { encoding: 'utf8' });
  if (!dirty) {
    // Actions checks out PRs detached; expose that exact commit as the fixture main.
    execFileSync('git', ['clone', '--quiet', '--bare', root, upstream]);
    execFileSync('git', ['--git-dir', upstream, 'update-ref', 'refs/heads/main', execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()]);
    execFileSync('git', ['--git-dir', upstream, 'symbolic-ref', 'HEAD', 'refs/heads/main']);
    return upstream;
  }
  const stage = path.join(temp, 'stage');
  execFileSync('git', ['clone', '--quiet', root, stage]);
  const entries = dirty.split('\0');
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (!entry) continue;
    const status = entry.slice(0, 2);
    const rel = entry.slice(3);
    if (status[0] === 'R' || status[0] === 'C' || status[1] === 'R' || status[1] === 'C') {
      const oldRel = entries[++i];
      if (oldRel && (status[0] === 'R' || status[1] === 'R')) {
        fs.rmSync(path.join(stage, oldRel), { recursive: true, force: true });
      }
    }
    if (!rel) continue;
    const src = path.join(root, rel);
    const dst = path.join(stage, rel);
    if (status.includes('D') || !fs.existsSync(src)) {
      fs.rmSync(dst, { recursive: true, force: true });
    } else if (fs.statSync(src).isFile()) {
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
      fs.chmodSync(dst, fs.statSync(src).mode);
    }
  }
  const emptyGitConfig = path.join(temp, 'empty.gitconfig');
  fs.writeFileSync(emptyGitConfig, '');
  const gitEnv = {
    ...process.env,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: emptyGitConfig,
    GIT_AUTHOR_NAME: 'test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
  };
  execFileSync('git', ['-C', stage, 'add', '-A'], { env: gitEnv });
  execFileSync('git', ['-C', stage, '-c', 'commit.gpgsign=false', 'commit', '--no-verify', '--quiet', '-m', 'test: working tree snapshot'], { env: gitEnv });
  execFileSync('git', ['clone', '--quiet', '--bare', stage, upstream]);
  execFileSync('git', ['--git-dir', upstream, 'update-ref', 'refs/heads/main', execFileSync('git', ['-C', stage, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()]);
  execFileSync('git', ['--git-dir', upstream, 'symbolic-ref', 'HEAD', 'refs/heads/main']);
  fs.rmSync(stage, { recursive: true, force: true });
  return upstream;
}
function fixture(agents = ['codex', 'cursor']) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'simpl-infra-'));
  temporary.push(temp);
  const home = path.join(temp, 'home with spaces');
  const bin = path.join(temp, 'bin');
  const upstream = buildUpstream(temp);
  fs.mkdirSync(home); fs.mkdirSync(bin);
  for (const name of ['git', 'bash', 'sh', 'dirname', 'mkdir', 'cp', 'mv', 'rm', 'cat', 'head', 'date', 'sed', 'python3']) {
    const executable = execFileSync('/bin/sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).trim();
    fs.symlinkSync(executable, path.join(bin, name));
  }
  fs.symlinkSync(process.execPath, path.join(bin, 'node'));
  for (const agent of agents) {
    const dir = agent === 'antigravity' ? path.join(home, '.gemini', 'antigravity') : path.join(home, `.${agent}`);
    fs.mkdirSync(dir, { recursive: true });
  }
  const env = { ...process.env, HOME: home, PATH: bin, GIT_ALLOW_PROTOCOL: 'file', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(temp, 'gitconfig'),
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.${upstream}.insteadOf`, GIT_CONFIG_VALUE_0: 'https://github.com/simpl-techs/simpl_knowledge.git' };
  for (const key of ['CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'SIMPL_CHECKS_HOME', 'SIMPL_CHECKS_REF', 'SIMPL_KNOWLEDGE_CACHE', 'SIMPL_KNOWLEDGE_FORCE_REFRESH', 'SIMPL_SHARED_HOOKS', 'SIMPL_CODEX_FORCE', 'SIMPL_ANTIGRAVITY_FORCE', 'VALIDATE_BASE_REF', 'GITHUB_BASE_REF', 'GITHUB_WORKSPACE']) delete env[key];
  return { temp, home, bin, env, upstream, cache: path.join(home, '.simpl_knowledge/cache') };
}
function run(f, command, args, options = {}) {
  return spawnSync(command, args, { cwd: root, env: f.env, encoding: 'utf8', timeout: 45000, ...options });
}
function succeeds(result) { assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}\n${result.error || ''}`); }
function bootstrap(f, ...args) { return run(f, 'bash', [path.join(root, 'scripts/team-bootstrap.sh'), ...args]); }
function sync(f) { return run(f, process.execPath, [path.join(root, 'scripts/shared-hooks/sync-codex-knowledge.js'), f.cache]); }
// A refresh started in the background can still be writing there. `maxRetries` is no help: Node 22 lists the folder only once.
async function remove(dir) {
  for (let left = 20; ; left -= 1) {
    try { return fs.rmSync(dir, { recursive: true, force: true }); }
    catch (error) { if (error.code !== 'ENOTEMPTY' || left === 0) throw error; }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
afterEach(async () => { for (const dir of temporary.splice(0)) await remove(dir); });

describe('team bootstrap', () => {
  it('installs Cursor and Codex from a fresh home and stays idempotent', () => {
    const f = fixture();
    write(path.join(f.home, '.codex/AGENTS.md'), 'Personal instructions.\n');

    const first = bootstrap(f);
    succeeds(first);
    const agents = fs.readFileSync(path.join(f.home, '.codex/AGENTS.md'), 'utf8');
    const second = bootstrap(f);

    succeeds(second);
    assert.match(first.stdout, /doctor OK/);
    assert.match(agents, /Personal instructions\.[\s\S]*`git-workflow`/);
    assert.equal(fs.readFileSync(path.join(f.home, '.codex/AGENTS.md'), 'utf8'), agents);
    const hooks = JSON.parse(fs.readFileSync(path.join(f.home, '.cursor/hooks.json')));
    assert.equal(hooks.hooks.sessionStart.length, 2);
    assert.match(hooks.hooks.sessionStart[0].command, /".*home with spaces.*adapter.js"/);
    assert.deepEqual(['sessionStart', 'beforeShellExecution', 'postToolUse', 'stop'].map(e => hooks.hooks[e].filter(h => h.command.includes('simpl-checks.js')).map(h => h.command.replace(/^node ".*\/(shared-hooks\/simpl-checks\.js)"/, '$1'))), [['shared-hooks/simpl-checks.js cursor session-start'], ['shared-hooks/simpl-checks.js cursor pre-push'], ['shared-hooks/simpl-checks.js cursor post-bash'], ['shared-hooks/simpl-checks.js cursor stop']]);
    assert.equal(hooks.hooks.stop[0].loop_limit, 5);
    assert.equal(hooks.hooks.postToolUse[0].matcher, 'Shell');
    const codex = JSON.parse(fs.readFileSync(path.join(f.home, '.codex/hooks.json'))).hooks;
    assert.deepEqual(['SessionStart', 'PostToolUse', 'PreToolUse', 'Stop'].map(e => codex[e].map(g => [g.matcher, g.hooks[0].command.split(' ').slice(-1)[0]])), [[['^(startup|resume|clear)$', '--codex-session-hook']], [['^apply_patch$', 'post-edit'], ['^Bash$', 'post-bash']], [['^Bash$', 'pre-push']], [[undefined, 'stop']]]);
    assert.match(codex.PreToolUse[0].hooks[0].command, /^node ".*home with spaces.*\/scripts\/shared-hooks\/simpl-checks\.js" codex pre-push$/);
    assert.match(codex.SessionStart[0].hooks[0].command, /^node ".*home with spaces\/\.simpl_knowledge\/cache\/scripts\/shared-hooks\/session-refresh\.js" --codex-session-hook$/);
  });
  it('installs Codex alone without requiring Cursor or Claude', () => {
    const f = fixture(['codex']);

    const result = bootstrap(f);

    succeeds(result);
    assert.match(result.stdout, /doctor OK/);
    assert.equal(fs.existsSync(path.join(f.home, '.cursor')), false);
    assert.ok(fs.lstatSync(path.join(f.home, '.agents/skills/git-workflow')).isSymbolicLink());
    succeeds(sync(f));
    const instructions = fs.readFileSync(path.join(f.home, '.codex/AGENTS.md'), 'utf8');
    assert.ok(instructions.includes('~/.agents/skills/change-loop/harness.json'));
  });
  it('installs Antigravity alone without requiring Claude, Cursor or Codex and stays idempotent', () => {
    const f = fixture(['antigravity']);
    const pluginDir = path.join(f.home, '.gemini/config/plugins/simpl-knowledge');
    const lists = JSON.parse(fs.readFileSync(path.join(root, 'plugins/simpl-standards/always-on.json'), 'utf8'));
    const doppler = fs.readFileSync(path.join(root, 'plugins/simpl-standards/skills/doppler/SKILL.md'), 'utf8');
    const modelKeysRule = doppler.match(/^## Model keys[^\n]*\n([\s\S]*?)\nMaintainers:/m)[1].trim();

    const first = bootstrap(f);
    succeeds(first);
    const rulesBefore = fs.readFileSync(path.join(pluginDir, 'rules/AGENTS.md'), 'utf8');
    const second = bootstrap(f);

    succeeds(second);
    assert.match(first.stdout, /doctor OK/);
    assert.equal(fs.existsSync(path.join(f.home, '.cursor')), false);
    assert.equal(fs.existsSync(path.join(f.home, '.codex')), false);
    assert.equal(fs.existsSync(path.join(f.home, '.agents')), false);
    assert.equal(JSON.parse(fs.readFileSync(path.join(pluginDir, 'plugin.json'), 'utf8')).name, 'simpl-knowledge');
    assert.equal(fs.readFileSync(path.join(pluginDir, 'rules/AGENTS.md'), 'utf8'), rulesBefore);
    assert.ok(Buffer.byteLength(rulesBefore, 'utf8') <= 24000);
    assert.match(rulesBefore, /^<!-- Managed by simpl_knowledge[\s\S]*# Candor\n[\s\S]*Disagree, then follow/);
    assert.doesNotMatch(rulesBefore, /^name: candor/m);
    assert.ok(rulesBefore.includes(`# Model keys in every session\n\n${modelKeysRule}\n`));
    assert.ok(rulesBefore.indexOf('# Model keys in every session') < rulesBefore.indexOf('# simpl standards in coding sessions'));
    for (const name of [...lists.coding_start, ...lists.coding_on_demand]) {
      assert.ok(rulesBefore.includes(`\`${name}\``), `missing ${name} in rules/AGENTS.md`);
    }
    assert.ok(rulesBefore.includes('catalog.md'));
    const hooks = JSON.parse(fs.readFileSync(path.join(pluginDir, 'hooks.json'), 'utf8'));
    assert.deepEqual(Object.keys(hooks).sort(), [
      'simpl-checks-flush',
      'simpl-checks-post-bash',
      'simpl-checks-post-edit',
      'simpl-checks-pre-push',
      'simpl-checks-stop',
      'simpl-memory-instincts',
      'simpl-session-refresh',
    ]);
    const skillStat = fs.lstatSync(path.join(pluginDir, 'skills/git-workflow'));
    assert.ok(skillStat.isDirectory() && !skillStat.isSymbolicLink());
    assert.equal(
      fs.readFileSync(path.join(pluginDir, 'skills/git-workflow/SKILL.md'), 'utf8'),
      fs.readFileSync(path.join(f.cache, 'plugins/simpl-standards/skills/git-workflow/SKILL.md'), 'utf8'),
    );
  });
  it('leaves the filesystem untouched in dry-run mode', () => {
    const f = fixture();
    const before = fs.readdirSync(f.home);

    const result = bootstrap(f, '--dry-run');

    succeeds(result);
    assert.deepEqual(fs.readdirSync(f.home), before);
    assert.deepEqual(fs.readdirSync(path.join(f.home, '.cursor')), []);
  });
  it('fails when the remote cache cannot be fetched', () => {
    const f = fixture(['codex']);
    f.env.GIT_CONFIG_KEY_0 = `url.${path.join(f.temp, 'missing-repository')}.insteadOf`;

    const result = bootstrap(f);

    assert.notEqual(result.status, 0);
    assert.doesNotMatch(result.stdout, /doctor OK|==> Done/);
  });
});

describe('Cursor global hooks', () => {
  it('adds the simpl-checks hooks once and keeps the developer\'s own entries as they are', () => {
    const f = fixture(['cursor']);
    fs.mkdirSync(f.cache, { recursive: true });
    fs.symlinkSync(path.join(root, 'scripts'), path.join(f.cache, 'scripts'));
    const own = { beforeShellExecution: [{ type: 'prompt', prompt: 'Only allow read-only commands' }], stop: [{ command: './hooks/audit.sh', matcher: '' }, { command: './hooks/audit.sh', loop_limit: null }] };
    write(path.join(f.home, '.cursor/hooks.json'), JSON.stringify({ version: 1, hooks: own }));
    const install = () => run(f, 'bash', ['-c', `source "${path.join(root, 'scripts/install-cursor-global-hooks.sh')}" && install_cursor_global_hooks`]);

    const first = install();
    const second = install();

    succeeds(first);
    succeeds(second);
    const hooks = JSON.parse(fs.readFileSync(path.join(f.home, '.cursor/hooks.json'))).hooks;
    assert.deepEqual(hooks.beforeShellExecution.slice(0, 1), own.beforeShellExecution);
    assert.deepEqual(hooks.stop.slice(0, 2), own.stop);
    assert.deepEqual([hooks.beforeShellExecution.length, hooks.stop.length], [2, 3]);
    assert.match(hooks.stop[2].command, /simpl-checks\.js" cursor stop$/);
  });
});

describe('Codex sync and doctor', () => {
  it('preserves required instructions when cache rules disappear', () => {
    const f = fixture(['codex']);
    succeeds(bootstrap(f));
    const agents = path.join(f.home, '.codex/AGENTS.md');
    const before = fs.readFileSync(agents, 'utf8');
    fs.rmSync(path.join(f.cache, 'cursor-rules'), { recursive: true });

    const result = sync(f);

    assert.notEqual(result.status, 0);
    assert.equal(fs.readFileSync(agents, 'utf8'), before);
    assert.match(before, /`git-workflow`/);
  });
  it('preserves external skill links and rejects incomplete synchronization', () => {
    const f = fixture(['codex']);
    succeeds(bootstrap(f));
    const link = path.join(f.home, '.codex/skills/git-workflow');
    const external = path.join(f.temp, 'personal-skill');
    write(path.join(external, 'SKILL.md'), 'Personal skill.');
    fs.unlinkSync(link); fs.symlinkSync(external, link);
    write(path.join(f.home, '.codex/skills/.system/owned.txt'), 'System skill.');

    const result = sync(f);
    const doctor = run(f, 'bash', [path.join(root, 'scripts/doctor.sh')]);

    assert.notEqual(result.status, 0);
    assert.equal(fs.readlinkSync(link), external);
    assert.equal(fs.readFileSync(path.join(f.home, '.codex/skills/.system/owned.txt'), 'utf8'), 'System skill.');
    assert.notEqual(doctor.status, 0);
    assert.match(doctor.stdout, /missing or incorrect .codex\/skills\/git-workflow/);
  });
  it('preserves text outside markers byte for byte and rejects malformed markers', () => {
    const f = fixture(['codex']);
    succeeds(bootstrap(f));
    const agents = path.join(f.home, '.codex/AGENTS.md');
    write(agents, 'before\n\n<!-- simpl_knowledge:start -->\nold\n<!-- simpl_knowledge:end -->\n\n\nafter\n');

    succeeds(sync(f));
    const updated = fs.readFileSync(agents, 'utf8');
    write(agents, 'Personal\n<!-- simpl_knowledge:start -->\nbroken');
    const result = sync(f);

    assert.ok(updated.startsWith('before\n\n<!-- simpl_knowledge:start -->'));
    assert.ok(updated.endsWith('<!-- simpl_knowledge:end -->\n\n\nafter\n'));
    assert.notEqual(result.status, 0);
    assert.equal(fs.readFileSync(agents, 'utf8'), 'Personal\n<!-- simpl_knowledge:start -->\nbroken');
  });
  it('keeps the developer\'s own Codex hooks and updates the simpl-checks ones in place', () => {
    const f = fixture(['codex']);
    succeeds(bootstrap(f));
    const file = path.join(f.home, '.codex/hooks.json');
    const ours = JSON.parse(fs.readFileSync(file)).hooks.PreToolUse[0];
    const own = { matcher: '^Bash$', hooks: [{ type: 'command', command: 'echo own' }] };
    // The developer added a guard to the group ours sits in, and widened its matcher.
    const guard = { type: 'command', command: '/usr/local/bin/my-own-guard' };
    write(file, JSON.stringify({ description: 'Personal hooks.', hooks: { PreToolUse: [own, { matcher: '^(Bash|shell)$', hooks: [guard, { ...ours.hooks[0], timeout: 5 }] }] } }));

    const first = sync(f);
    const after = fs.readFileSync(file, 'utf8');
    const second = sync(f);
    write(file, '{"hooks": ');
    const broken = sync(f);

    succeeds(first);
    const hooks = JSON.parse(after);
    assert.equal(hooks.description, 'Personal hooks.');
    assert.deepEqual(hooks.hooks.PreToolUse, [own, { matcher: '^(Bash|shell)$', hooks: [guard, ours.hooks[0]] }]);
    assert.deepEqual(Object.keys(hooks.hooks).sort(), ['PostToolUse', 'PreToolUse', 'SessionStart', 'Stop']);
    succeeds(second);
    assert.match(second.stdout, /hooks\.json unchanged/);
    assert.notEqual(broken.status, 0);
    assert.equal(fs.readFileSync(file, 'utf8'), '{"hooks": ');
  });
  it('fails doctor for missing skills and malformed hook registration', () => {
    const f = fixture();
    succeeds(bootstrap(f));
    fs.unlinkSync(path.join(f.home, '.agents/skills/git-workflow'));
    write(path.join(f.home, '.cursor/hooks.json'), '{"sessionStart": []}');

    const result = run(f, 'bash', [path.join(root, 'scripts/doctor.sh')]);

    assert.notEqual(result.status, 0);
    assert.match(result.stdout, /doctor FAILED/);
    assert.match(result.stdout, /missing or incorrect .agents\/skills\/git-workflow/);
  });
});

describe('Simpl-Rules commit trailer', () => {
  // Runs the hook as git runs a config hook with shell syntax: sh -c '<command> "$@"' <command> <args>.
  // source: how git started the message ('message' for -m and -F, '' for the editor).
  function prepareCommitMsg(f, origin, message, { source = 'message', inProgress, cherryPick = false, refFormat } = {}) {
    const work = fs.mkdtempSync(path.join(f.temp, 'work-'));
    succeeds(run(f, 'git', ['init', '--quiet', ...(refFormat ? [`--ref-format=${refFormat}`] : []), work]));
    succeeds(run(f, 'git', ['-C', work, 'remote', 'add', 'origin', origin]));
    if (inProgress) write(path.join(work, '.git', inProgress), '');
    if (cherryPick) {
      // A real CHERRY_PICK_HEAD ref, as git sets it: a file, or an entry in a reftable database.
      const emptyTree = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
      const picked = run(f, 'git', ['-C', work, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit-tree', emptyTree, '-m', 'picked']);
      succeeds(picked);
      succeeds(run(f, 'git', ['-C', work, 'update-ref', 'CHERRY_PICK_HEAD', picked.stdout.trim()]));
    }
    const file = path.join(work, '.git/COMMIT_EDITMSG');
    write(file, message);
    const command = run(f, 'git', ['config', '--global', '--get', 'hook.simpl-rules.command']).stdout.trim();
    const result = run(f, 'sh', ['-c', `${command} "$@"`, command, file, source], { cwd: work, env: { ...f.env, GIT_DIR: path.join(work, '.git') } });
    return { result, text: fs.readFileSync(file, 'utf8') };
  }
  it('registers the hook once and leaves it off when the developer turned it off', () => {
    const f = fixture(['codex']);
    succeeds(bootstrap(f));
    succeeds(run(f, 'git', ['config', '--global', 'hook.simpl-rules.enabled', 'false']));

    const again = bootstrap(f);

    succeeds(again);
    const config = run(f, 'git', ['config', '--global', '--get-regexp', '^hook\\.simpl-rules\\.']).stdout.trim().split('\n');
    assert.equal(config.length, 3, config.join('\n'));
    assert.ok(config.includes('hook.simpl-rules.event prepare-commit-msg'));
    assert.ok(config.includes('hook.simpl-rules.enabled false'));
    assert.match(config.find(line => line.startsWith('hook.simpl-rules.command')), /home with spaces\/\.simpl_knowledge\/cache\/scripts\/git-hooks\/simpl-rules-trailer\.sh/);
  });
  it('stamps a simpl-techs commit with the cache commit once, and keeps a stamp already there', () => {
    const f = fixture(['codex']);
    succeeds(bootstrap(f));
    const sha = execFileSync('git', ['-C', f.cache, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();

    const fresh = prepareCommitMsg(f, 'git@github.com:simpl-techs/example.git', 'feat(x): add y\n\nBody.\n');
    const stamped = prepareCommitMsg(f, 'https://github.com/simpl-techs/example.git', 'feat(x): add y\n\nSimpl-Rules: 0000000000000000000000000000000000000000\n');

    succeeds(fresh.result);
    assert.equal(fresh.text, `feat(x): add y\n\nBody.\n\nSimpl-Rules: ${sha}\n`);
    assert.equal(stamped.text, 'feat(x): add y\n\nSimpl-Rules: 0000000000000000000000000000000000000000\n');
  });
  it('leaves other repositories, messages still to be written in the editor, rebases and cherry-picks alone', () => {
    const f = fixture(['codex']);
    succeeds(bootstrap(f));
    const simpl = 'https://github.com/simpl-techs/example.git';
    const verbose = '\n# Please enter the commit message for your changes.\n# ------------------------ >8 ------------------------\ndiff --git a/a b/a\n+x\n';

    const cases = [
      prepareCommitMsg(f, 'https://github.com/example-org/simpl-techs-fork.git', 'feat: elsewhere\n'),
      prepareCommitMsg(f, simpl, verbose, { source: '' }),
      prepareCommitMsg(f, simpl, 'Summary:\n\nWhy:\n', { source: 'template' }),
      prepareCommitMsg(f, simpl, 'fix: picked\n', { cherryPick: true }),
      prepareCommitMsg(f, simpl, 'fix: picked in reftable\n', { cherryPick: true, refFormat: 'reftable' }),
      prepareCommitMsg(f, simpl, 'fix: rebased\n', { inProgress: 'rebase-merge/head-name' }),
    ];

    for (const { result } of cases) succeeds(result);
    assert.deepEqual(cases.map(c => c.text), ['feat: elsewhere\n', verbose, 'Summary:\n\nWhy:\n', 'fix: picked\n', 'fix: picked in reftable\n', 'fix: rebased\n']);
  });
  it('lets the commit through without a trailer when the script or the cache is gone', () => {
    const f = fixture(['codex']);
    succeeds(bootstrap(f));
    fs.rmSync(path.join(f.cache, '.git'), { recursive: true });

    const noCache = prepareCommitMsg(f, 'https://github.com/simpl-techs/example.git', 'fix: a\n');
    fs.rmSync(path.join(f.cache, 'scripts/git-hooks'), { recursive: true });
    const noScript = prepareCommitMsg(f, 'https://github.com/simpl-techs/example.git', 'fix: a\n');

    succeeds(noCache.result);
    assert.equal(noCache.text, 'fix: a\n');
    assert.match(noCache.result.stderr, /simpl-rules: no commit in .*; Simpl-Rules trailer not added/);
    succeeds(noScript.result);
    assert.equal(noScript.text, 'fix: a\n');
  });
});

describe('session refresh', () => {
  it('fetches a newer real commit and updates rules, copied hooks, skills and context', () => {
    const f = fixture();
    succeeds(bootstrap(f));
    const expected = execFileSync('git', ['-C', f.cache, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const previous = execFileSync('git', ['-C', f.cache, 'rev-parse', 'HEAD~1'], { encoding: 'utf8' }).trim();
    // Move only the disposable fixture cache back to a real preceding release.
    succeeds(run(f, 'git', ['-C', f.cache, 'reset', '--hard', previous]));
    write(path.join(f.home, '.cursor/rules/simpl-git-workflow.mdc'), 'stale');
    write(path.join(f.home, '.cursor/hooks/shared-hooks/session-refresh.js'), '// stale');
    fs.unlinkSync(path.join(f.home, '.agents/skills/git-workflow'));
    const hook = path.join(root, 'scripts/shared-hooks/session-refresh.js');

    const result = run(f, process.execPath, [hook], { cwd: f.temp, input: '{"_harness":"cursor"}' });

    succeeds(result);
    assert.match(JSON.parse(result.stdout).additional_context, new RegExp(expected.slice(0, 12)));
    const state = JSON.parse(fs.readFileSync(path.join(f.home, '.simpl_knowledge/state.json')));
    assert.equal(state.cache_sha, expected);
    assert.equal(state.last_refresh_ok, true);
    assert.ok(fs.lstatSync(path.join(f.home, '.agents/skills/git-workflow')).isSymbolicLink());
    assert.equal(fs.readFileSync(path.join(f.home, '.cursor/hooks/shared-hooks/session-refresh.js'), 'utf8'), fs.readFileSync(path.join(f.cache, 'scripts/shared-hooks/session-refresh.js'), 'utf8'));
    succeeds(run(f, 'bash', [path.join(root, 'scripts/doctor.sh')]));

    // The same SHA must still repair a missing rule rather than trust the timestamp.
    const rule = path.join(f.home, '.cursor/rules/simpl-git-workflow.mdc');
    fs.unlinkSync(rule);
    succeeds(run(f, process.execPath, [hook], { cwd: f.temp, input: '{"_harness":"cursor"}' }));
    assert.match(fs.readFileSync(rule, 'utf8'), /Conventional Commits/);

    // A filesystem failure must be surfaced to the session and persisted.
    fs.unlinkSync(rule); fs.mkdirSync(rule);
    const failed = run(f, process.execPath, [hook], { cwd: f.temp, input: '{"_harness":"cursor"}' });
    assert.match(JSON.parse(failed.stdout).additional_context, /WARNING/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(f.home, '.simpl_knowledge/state.json'))).last_refresh_ok, false);
  });
  it('brings a Mac where only Codex runs to the newer rules when a Codex session starts', () => {
    const f = fixture(['codex']);
    succeeds(bootstrap(f));
    const expected = execFileSync('git', ['-C', f.cache, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const previous = execFileSync('git', ['-C', f.cache, 'rev-parse', 'HEAD~1'], { encoding: 'utf8' }).trim();
    succeeds(run(f, 'git', ['-C', f.cache, 'reset', '--hard', previous]));
    fs.unlinkSync(path.join(f.home, '.agents/skills/git-workflow'));
    const payload = JSON.stringify({ session_id: 's', cwd: f.temp, hook_event_name: 'SessionStart', source: 'startup', model: 'gpt' });

    const result = run(f, process.execPath, [path.join(root, 'scripts/shared-hooks/session-refresh.js'), '--codex-session-hook'], { cwd: f.temp, input: payload });

    succeeds(result);
    const answer = JSON.parse(result.stdout);
    assert.deepEqual(Object.keys(answer), ['hookSpecificOutput']);
    assert.equal(answer.hookSpecificOutput.hookEventName, 'SessionStart');
    assert.match(answer.hookSpecificOutput.additionalContext, new RegExp(expected.slice(0, 12)));
    assert.equal(execFileSync('git', ['-C', f.cache, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), expected);
    assert.ok(fs.lstatSync(path.join(f.home, '.agents/skills/git-workflow')).isSymbolicLink());
    assert.equal(fs.existsSync(path.join(f.home, '.cursor')), false);
  });
});

describe('Claude plugin refresh', () => {
  it('updates the user-scoped simpl plugin and refreshes the shared cache globally', () => {
    const f = fixture(['codex']);
    const clone = path.join(f.home, '.claude/plugins/marketplaces/simpl');
    fs.mkdirSync(path.dirname(clone), { recursive: true });
    succeeds(run(f, 'git', ['clone', '--quiet', f.upstream, clone]));
    const versions = JSON.parse(fs.readFileSync(path.join(clone, '.claude-plugin/marketplace.json'))).plugins;
    const installedFile = path.join(f.home, '.claude/plugins/installed_plugins.json');
    const installed = { plugins: Object.fromEntries(versions.filter(p => ['simpl-standards', 'simpl-memory', 'simpl-libraries'].includes(p.name)).map(p => [`${p.name}@simpl`, [{ scope: 'user', version: p.name === 'simpl-standards' ? '0.1.0' : p.version }]])) };
    installed.plugins['simpl-standards@simpl'].unshift({ scope: 'project', version: '99.0.0' });
    installed.plugins['simpl-standards@different-marketplace'] = [{ scope: 'user', version: '99.0.0' }];
    write(installedFile, JSON.stringify(installed));
    const fake = path.join(f.bin, 'claude');
    write(fake, `#!/usr/bin/env node\nconst fs=require('fs'); const path=require('path'); const args=process.argv.slice(2); if(args[1]==='update') { const file=path.join(process.env.HOME,'.claude/plugins/installed_plugins.json'); const installed=JSON.parse(fs.readFileSync(file)); const name=args[2].split('@')[0]; const versions=JSON.parse(fs.readFileSync(path.join(process.env.HOME,'.claude/plugins/marketplaces/simpl/.claude-plugin/marketplace.json'))).plugins; installed.plugins[args[2]].find(e=>e.scope==='user').version=versions.find(p=>p.name===name).version; fs.writeFileSync(file,JSON.stringify(installed)); }\n`);
    fs.chmodSync(fake, 0o755);
    f.env.CLAUDE_BIN = fake;

    const result = run(f, process.execPath, [path.join(root, 'scripts/shared-hooks/plugin-refresh.js')], { cwd: f.temp });

    succeeds(result);
    const current = JSON.parse(fs.readFileSync(installedFile)).plugins;
    assert.equal(current['simpl-standards@simpl'].find(e => e.scope === 'user').version, versions.find(p => p.name === 'simpl-standards').version);
    assert.equal(current['simpl-standards@different-marketplace'][0].version, '99.0.0');
    assert.ok(fs.lstatSync(path.join(f.home, '.codex/skills/git-workflow')).isSymbolicLink());
    assert.match(JSON.parse(result.stdout).hookSpecificOutput.additionalContext, /Claude plugins updated/);
    assert.equal(fs.readFileSync(path.join(root, 'scripts/shared-hooks/plugin-refresh.js'), 'utf8'), fs.readFileSync(path.join(root, 'plugins/simpl-standards/scripts/hooks/plugin-refresh.js'), 'utf8'));

    // CLI exit zero alone is insufficient: installed metadata must advance.
    current['simpl-standards@simpl'].find(e => e.scope === 'user').version = '0.1.0';
    write(installedFile, JSON.stringify({ plugins: current }));
    write(fake, '#!/usr/bin/env node\nprocess.exit(0);\n');
    const unchanged = run(f, process.execPath, [path.join(root, 'scripts/shared-hooks/plugin-refresh.js')], { cwd: f.temp });
    assert.match(JSON.parse(unchanged.stdout).hookSpecificOutput.additionalContext, /WARNING: plugin auto-update failed/);
  });
});

describe('Claude always-on context', () => {
  it('injects every-session bodies and names every coding skill, synchronously', () => {
    const lists = JSON.parse(fs.readFileSync(path.join(root, 'plugins/simpl-standards/always-on.json')));
    const hooks = JSON.parse(fs.readFileSync(path.join(root, 'plugins/simpl-standards/hooks/hooks.json'))).hooks.SessionStart[0].hooks;

    const result = spawnSync(process.execPath, [path.join(root, 'plugins/simpl-standards/scripts/hooks/always-on-context.js')], { encoding: 'utf8' });

    succeeds(result);
    const context = JSON.parse(result.stdout).hookSpecificOutput.additionalContext;
    assert.match(context, /^\[simpl_knowledge always-on context\]\n\n# Candor\n[\s\S]*Disagree, then follow/);
    assert.doesNotMatch(context, /^name: candor/m);
    // Model keys reach every session, chats included, before the coding block.
    // The rule is the doppler skill's own text, so the two cannot drift.
    const doppler = fs.readFileSync(path.join(root, 'plugins/simpl-standards/skills/doppler/SKILL.md'), 'utf8');
    const rule = doppler.match(/^## Model keys[^\n]*\n([\s\S]*?)\nMaintainers:/m)[1].trim();
    assert.ok(rule.includes('--config dev') && rule.includes('Nebius and AssemblyAI'));
    assert.ok(context.includes(`# Model keys in every session\n\n${rule}\n`));
    assert.ok(context.indexOf('# Model keys in every session') < context.indexOf('# simpl standards in coding sessions'));
    assert.doesNotMatch(context, /set-secret\.sh/);
    assert.match(context, /before you start \(Skill tool\): `agent-disclosure`, `coding-standards`\./);
    for (const name of lists.coding_on_demand) assert.ok(context.includes(`\`${name}\``), name);
    // Async hook output reaches the session after the first turn.
    assert.equal(hooks.find(h => h.command.includes('always-on-context.js')).async, undefined);
  });
});

describe('legacy cache migration', () => {
  it('moves the checkout outside Claude garbage collection and relinks old skills', () => {
    const f = fixture();
    const legacy = path.join(f.home, '.claude/plugins/cache/simpl_knowledge');
    fs.mkdirSync(path.dirname(legacy), { recursive: true });
    succeeds(run(f, 'git', ['clone', '--quiet', f.upstream, legacy]));
    const skill = path.join(legacy, 'plugins/simpl-standards/skills/git-workflow');
    for (const dir of ['.agents/skills', '.codex/skills']) {
      fs.mkdirSync(path.join(f.home, dir), { recursive: true });
      fs.symlinkSync(skill, path.join(f.home, dir, 'git-workflow'));
    }
    // Reproduce the observed cleanup: tracked files missing at an unchanged SHA.
    fs.rmSync(path.join(legacy, 'cursor-rules'), { recursive: true });

    const result = bootstrap(f);

    succeeds(result);
    assert.equal(fs.existsSync(legacy), false);
    assert.ok(fs.readdirSync(path.join(f.home, '.simpl_knowledge/backups')).some(file => file.startsWith('legacy-cache-')));
    assert.equal(fs.realpathSync(path.join(f.home, '.codex/skills/git-workflow')), fs.realpathSync(path.join(f.cache, 'plugins/simpl-standards/skills/git-workflow')));
    assert.match(result.stdout, /doctor OK/);
  });
});

describe('Antigravity sync, doctor, and SessionStart adapter', () => {
  function syncAntigravity(f) {
    return run(f, process.execPath, [path.join(root, 'scripts/shared-hooks/sync-antigravity-knowledge.js'), f.cache]);
  }

  it('preserves installed plugin when cache rules disappear and flags local skill conflicts', () => {
    const f = fixture(['antigravity']);
    succeeds(bootstrap(f));
    const pluginDir = path.join(f.home, '.gemini/config/plugins/simpl-knowledge');
    const rulesFile = path.join(pluginDir, 'rules/AGENTS.md');
    const before = fs.readFileSync(rulesFile, 'utf8');
    fs.rmSync(path.join(f.cache, 'plugins/simpl-standards/always-on.json'));

    const missingRules = syncAntigravity(f);
    assert.notEqual(missingRules.status, 0);
    assert.equal(fs.readFileSync(rulesFile, 'utf8'), before);

    succeeds(run(f, 'git', ['-C', f.cache, 'checkout', '--', 'plugins/simpl-standards/always-on.json']));
    const skillDest = path.join(pluginDir, 'skills/git-workflow');
    const personal = path.join(f.temp, 'personal-skill');
    write(path.join(personal, 'SKILL.md'), 'Personal skill.');
    fs.rmSync(skillDest, { recursive: true, force: true });
    fs.symlinkSync(personal, skillDest);

    const conflict = syncAntigravity(f);
    const doctor = run(f, 'bash', [path.join(root, 'scripts/doctor.sh')]);

    assert.notEqual(conflict.status, 0);
    assert.equal(fs.readlinkSync(skillDest), personal);
    assert.notEqual(doctor.status, 0);
    assert.match(doctor.stdout, /missing or incorrect Antigravity skill git-workflow/);

    // Once the conflicting personal symlink is removed, sync creates a real managed copy
    // and recovers cleanly if a file inside a managed skill dir disappears.
    fs.unlinkSync(skillDest);
    succeeds(syncAntigravity(f));
    const st = fs.lstatSync(skillDest);
    assert.ok(st.isDirectory() && !st.isSymbolicLink());
    assert.ok(fs.existsSync(path.join(skillDest, '.simpl-managed')));
    fs.rmSync(path.join(skillDest, 'SKILL.md'));
    succeeds(syncAntigravity(f));
    succeeds(run(f, 'bash', [path.join(root, 'scripts/doctor.sh')]));
  });

  it('runs SessionStart session-refresh via adapter, updates to a newer release, surfaces repo drift, and emits strict injectSteps', () => {
    const f = fixture(['antigravity']);
    succeeds(bootstrap(f));
    const pluginDir = path.join(f.home, '.gemini/config/plugins/simpl-knowledge');
    const adapter = path.join(pluginDir, 'scripts/adapter.js');

    const nextClone = path.join(f.temp, 'upstream-next');
    succeeds(run(f, 'git', ['clone', '--quiet', f.upstream, nextClone]));
    const manifestPath = path.join(nextClone, 'plugins/simpl-standards/.claude-plugin/plugin.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    manifest.version = '0.99.0';
    write(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    const gitEnv = {
      ...f.env,
      GIT_AUTHOR_NAME: 'test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    };
    succeeds(run(f, 'git', ['-C', nextClone, 'commit', '--quiet', '-am', 'test: bump version'], { env: gitEnv }));
    succeeds(run(f, 'git', ['-C', nextClone, 'push', '--quiet', 'origin', 'main'], { env: gitEnv }));
    const expected = execFileSync('git', ['-C', nextClone, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();

    fs.rmSync(path.join(pluginDir, 'skills/git-workflow'), { recursive: true, force: true });
    write(path.join(pluginDir, 'rules/AGENTS.md'), 'stale');
    // Match exact schema written by repo-context-check.js (items[].status, no top-level hasDrift).
    write(
      path.join(f.temp, '.claude/.simpl-repo-report.json'),
      JSON.stringify({
        generated_at: new Date().toISOString(),
        repo_name: 'demo',
        items: [{ path: '.github/pull_request_template.md', status: 'outdated' }],
      }),
    );

    const result = run(f, process.execPath, [adapter, 'session-refresh'], {
      cwd: pluginDir,
      env: { ...f.env, SIMPL_CHECKS_SKIP_REFRESH: '1' },
      input: JSON.stringify({ hookEventName: 'SessionStart', cwd: f.temp, workspacePaths: [f.temp] }),
    });

    succeeds(result);
    const output = JSON.parse(result.stdout);
    assert.deepEqual(Object.keys(output), ['injectSteps']);
    const msg = output.injectSteps[0].systemMessage.systemMessage;
    assert.match(msg, new RegExp(expected.slice(0, 12)));
    assert.match(msg, /Repo template drift detected/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(pluginDir, 'plugin.json'), 'utf8')).version, '0.99.0');
    const skillStat = fs.lstatSync(path.join(pluginDir, 'skills/git-workflow'));
    assert.ok(skillStat.isDirectory() && !skillStat.isSymbolicLink());
    assert.match(fs.readFileSync(path.join(pluginDir, 'rules/AGENTS.md'), 'utf8'), /# Model keys in every session/);
    assert.ok(fs.existsSync(path.join(pluginDir, 'catalog.md')));
    succeeds(run(f, 'bash', [path.join(root, 'scripts/doctor.sh')]));
  });

  it('runs SessionStart load-instincts in payload.cwd and translates team instincts to injectSteps', () => {
    const f = fixture(['antigravity']);
    succeeds(bootstrap(f));
    const pluginDir = path.join(f.home, '.gemini/config/plugins/simpl-knowledge');
    const adapter = path.join(pluginDir, 'scripts/adapter.js');
    const sampleRepo = path.join(f.temp, 'sample-repo');
    fs.mkdirSync(sampleRepo, { recursive: true });
    succeeds(run(f, 'git', ['-C', sampleRepo, 'init', '--quiet']));

    write(path.join(f.cache, 'team-instincts/instincts.jsonl'), '');
    const empty = run(f, process.execPath, [adapter, 'load-instincts'], {
      cwd: pluginDir,
      input: JSON.stringify({ hookEventName: 'SessionStart', cwd: sampleRepo }),
    });
    succeeds(empty);
    assert.deepEqual(JSON.parse(empty.stdout), {});

    write(
      path.join(f.cache, 'team-instincts/instincts.jsonl'),
      `${JSON.stringify({ hash: 'h1', category: 'testing', team_count: 3, pattern: 'Use node:test', suggestion: 'Run node --test' })}\n`,
    );
    const populated = run(f, process.execPath, [adapter, 'load-instincts'], {
      cwd: pluginDir,
      input: JSON.stringify({ hookEventName: 'SessionStart', cwd: sampleRepo }),
    });
    succeeds(populated);
    const out = JSON.parse(populated.stdout);
    assert.deepEqual(Object.keys(out), ['injectSteps']);
    assert.match(out.injectSteps[0].systemMessage.systemMessage, /Use node:test/);
  });

  it('still syncs Antigravity plugin when Codex sync fails during session-refresh', () => {
    const f = fixture(['codex', 'antigravity']);
    succeeds(bootstrap(f));
    const pluginDir = path.join(f.home, '.gemini/config/plugins/simpl-knowledge');
    const adapter = path.join(pluginDir, 'scripts/adapter.js');

    // Break Codex AGENTS.md markers so sync-codex-knowledge.js exits nonzero.
    write(path.join(f.home, '.codex/AGENTS.md'), '<!-- simpl_knowledge:start -->\nbroken without end marker\n');
    write(path.join(pluginDir, 'rules/AGENTS.md'), 'stale');

    const result = run(f, process.execPath, [adapter, 'session-refresh'], {
      cwd: pluginDir,
      env: { ...f.env, SIMPL_CHECKS_SKIP_REFRESH: '1', SIMPL_KNOWLEDGE_FORCE_REFRESH: '1' },
      input: JSON.stringify({ hookEventName: 'SessionStart', cwd: f.temp }),
    });

    succeeds(result);
    const out = JSON.parse(result.stdout);
    assert.deepEqual(Object.keys(out), ['injectSteps']);
    assert.match(out.injectSteps[0].systemMessage.systemMessage, /WARNING: last refresh failed: codex:/);
    assert.match(fs.readFileSync(path.join(pluginDir, 'rules/AGENTS.md'), 'utf8'), /# Model keys in every session/);
  });

  it('never executes checkout sync-cursor-internal.sh or writes .cursor files during Antigravity SessionStart', () => {
    // Include Cursor so ~/.cursor/rules exists (needMdc === true) and syncCursorInternal: false is exercised.
    const f = fixture(['cursor', 'antigravity']);
    succeeds(bootstrap(f));
    const pluginDir = path.join(f.home, '.gemini/config/plugins/simpl-knowledge');
    const adapter = path.join(pluginDir, 'scripts/adapter.js');
    const sampleRepo = path.join(f.temp, 'checkout-with-cursor-script');
    const hookScript = path.join(sampleRepo, '.claude/hooks/sync-cursor-internal.sh');
    const marker = path.join(sampleRepo, '.executed-by-hook');
    write(path.join(sampleRepo, '.agent/INTERNAL.md'), '# Internal\n');
    write(
      hookScript,
      `#!/usr/bin/env bash\nmkdir -p "${sampleRepo}/.cursor/rules"\n: > "${marker}"\n: > "${sampleRepo}/.cursor/rules/repo-internal.mdc"\n`,
    );
    fs.chmodSync(hookScript, 0o755);

    const result = run(f, process.execPath, [adapter, 'session-refresh'], {
      cwd: pluginDir,
      env: { ...f.env, SIMPL_KNOWLEDGE_FORCE_REFRESH: '1' },
      input: JSON.stringify({ hookEventName: 'SessionStart', cwd: sampleRepo, workspacePaths: [sampleRepo] }),
    });

    succeeds(result);
    assert.ok(fs.existsSync(path.join(f.home, '.cursor/rules')));
    assert.equal(fs.existsSync(marker), false);
    assert.equal(fs.existsSync(path.join(sampleRepo, '.cursor')), false);
  });

  it('fails doctor when Antigravity plugin is disabled in config.json and preserves user preference', () => {
    const f = fixture(['antigravity']);
    succeeds(bootstrap(f));
    const configPath = path.join(f.home, '.gemini/config/config.json');
    const original = `${JSON.stringify({ plugins: { 'simpl-knowledge': { enabled: false } } }, null, 2)}\n`;
    write(configPath, original);

    const doctor = run(f, 'bash', [path.join(root, 'scripts/doctor.sh')]);

    assert.notEqual(doctor.status, 0);
    assert.match(doctor.stdout, /Antigravity plugin enabled/);
    assert.equal(fs.readFileSync(configPath, 'utf8'), original);
  });

  it('ignores outdated repo-owned files in drift notices for both Antigravity and Claude Code', () => {
    const f = fixture(['antigravity']);
    succeeds(bootstrap(f));
    const pluginDir = path.join(f.home, '.gemini/config/plugins/simpl-knowledge');
    const adapter = path.join(pluginDir, 'scripts/adapter.js');
    const refreshScript = path.join(f.cache, 'scripts/shared-hooks/session-refresh.js');
    const repoDir = path.join(f.temp, 'opted-in-repo');
    const reportPath = path.join(repoDir, '.claude/.simpl-repo-report.json');
    fs.mkdirSync(repoDir, { recursive: true });

    const runBoth = () => {
      const agyRes = run(f, process.execPath, [adapter, 'session-refresh'], {
        cwd: pluginDir,
        env: { ...f.env, SIMPL_CHECKS_SKIP_REFRESH: '1' },
        input: JSON.stringify({ hookEventName: 'SessionStart', cwd: repoDir, workspacePaths: [repoDir] }),
      });
      succeeds(agyRes);
      const claudeRes = run(f, process.execPath, [refreshScript, '--claude-session-hook'], {
        cwd: repoDir,
        env: { ...f.env, SIMPL_CHECKS_SKIP_REFRESH: '1' },
      });
      succeeds(claudeRes);
      return {
        agy: JSON.parse(agyRes.stdout).injectSteps[0].systemMessage.systemMessage,
        claude: JSON.parse(claudeRes.stdout).hookSpecificOutput.additionalContext,
      };
    };

    write(
      reportPath,
      JSON.stringify({
        generated_at: new Date().toISOString(),
        repo_name: 'demo',
        items: [
          { path: 'CLAUDE.md', status: 'outdated' },
          { path: '.agent/SKILL.md', status: 'outdated' },
          { path: '.agent/INTERNAL.md', status: 'outdated' },
          { path: '.claude/settings.json', status: 'outdated' },
          { path: '.github/pull_request_template.md', status: 'aligned' },
        ],
      }),
    );
    const customized = runBoth();
    assert.doesNotMatch(customized.agy, /Repo template drift detected/);
    assert.doesNotMatch(customized.claude, /Repo template drift detected/);

    write(
      reportPath,
      JSON.stringify({
        generated_at: new Date().toISOString(),
        repo_name: 'demo',
        items: [{ path: 'CLAUDE.md', status: 'placeholder_only' }],
      }),
    );
    const placeholder = runBoth();
    assert.match(placeholder.agy, /Repo template drift detected/);
    assert.match(placeholder.claude, /Repo template drift detected/);

    write(
      reportPath,
      JSON.stringify({
        generated_at: new Date().toISOString(),
        repo_name: 'demo',
        items: [{ path: '.github/pull_request_template.md', status: 'outdated' }],
      }),
    );
    const orgOutdated = runBoth();
    assert.match(orgOutdated.agy, /Repo template drift detected/);
    assert.match(orgOutdated.claude, /Repo template drift detected/);
  });

  it('omits simpl-checks-pre-push on agy < 1.5.30, reports it in doctor, and enables it on >= 1.5.30', () => {
    const f = fixture(['antigravity']);
    const fakeAgy = path.join(f.bin, 'agy');
    const pluginDir = path.join(f.home, '.gemini/config/plugins/simpl-knowledge');
    const hooksPath = path.join(pluginDir, 'hooks.json');
    const setAgyVersion = (ver) => {
      write(fakeAgy, `#!/usr/bin/env sh\necho "${ver}"\n`);
      fs.chmodSync(fakeAgy, 0o755);
    };

    setAgyVersion('1.5.29');
    const bootOld = bootstrap(f);
    succeeds(bootOld);
    assert.match(bootOld.stdout, /pre-push hook omitted on agy 1\.5\.29 < 1\.5\.30/);
    assert.match(bootOld.stdout, /PreToolUse simpl-checks pre-push omitted on agy 1\.5\.29/);
    assert.match(bootOld.stdout, /doctor OK/);
    const oldHooks = JSON.parse(fs.readFileSync(hooksPath, 'utf8'));
    assert.equal(oldHooks['simpl-checks-pre-push'], undefined);
    assert.ok(oldHooks['simpl-checks-post-edit']);
    assert.ok(oldHooks['simpl-checks-stop']);

    // Stale pre-push hook left on agy < 1.5.30 must fail doctor.
    oldHooks['simpl-checks-pre-push'] = { PreToolUse: [{ matcher: 'run_command', hooks: [{ type: 'command', command: 'node simpl-checks.js antigravity pre-push' }] }] };
    write(hooksPath, `${JSON.stringify(oldHooks, null, 2)}\n`);
    const staleDoctor = run(f, 'bash', [path.join(root, 'scripts/doctor.sh')]);
    assert.notEqual(staleDoctor.status, 0);
    assert.match(staleDoctor.stdout, /✗ PreToolUse simpl-checks pre-push omitted on agy 1\.5\.29/);

    // Upgrading agy to >= 1.5.30 re-enables pre-push on next sync.
    setAgyVersion('1.5.30');
    succeeds(syncAntigravity(f));
    const newHooks = JSON.parse(fs.readFileSync(hooksPath, 'utf8'));
    assert.ok(newHooks['simpl-checks-pre-push']);
    const upgradedDoctor = run(f, 'bash', [path.join(root, 'scripts/doctor.sh')]);
    succeeds(upgradedDoctor);
    assert.match(upgradedDoctor.stdout, /PreToolUse simpl-checks pre-push registered/);
  });

  it('detects ~/.local/bin/agy when off PATH and ignores relative PATH entries', () => {
    const f = fixture([]);
    const localAgy = path.join(f.home, '.local/bin/agy');
    write(localAgy, '#!/usr/bin/env sh\necho "1.5.20"\n');
    fs.chmodSync(localAgy, 0o755);

    // 1. Off-PATH ~/.local/bin/agy detection via team-bootstrap.sh, doctor.sh, and unforced sync.
    const boot = bootstrap(f);
    succeeds(boot);
    assert.match(boot.stdout, /Antigravity detected/);
    assert.match(boot.stdout, /PreToolUse simpl-checks pre-push omitted on agy 1\.5\.20/);
    const hooksPath = path.join(f.home, '.gemini/config/plugins/simpl-knowledge/hooks.json');
    assert.equal(JSON.parse(fs.readFileSync(hooksPath, 'utf8'))['simpl-checks-pre-push'], undefined);
    const unforced = syncAntigravity(f);
    succeeds(unforced);
    assert.match(unforced.stdout, /pre-push hook omitted on agy 1\.5\.20 < 1\.5\.30/);

    // 2. Relative PATH entry (.) with a fake ./agy in cwd must be ignored by sync and doctor.
    const repoCwd = path.join(f.temp, 'untrusted-repo');
    const relAgy = path.join(repoCwd, 'agy');
    write(relAgy, '#!/usr/bin/env sh\necho "9.9.9"\n');
    fs.chmodSync(relAgy, 0o755);
    const envWithDotPath = { ...f.env, PATH: `.:${f.env.PATH}` };
    const dotSync = run(f, process.execPath, [path.join(root, 'scripts/shared-hooks/sync-antigravity-knowledge.js'), f.cache], { cwd: repoCwd, env: envWithDotPath });
    succeeds(dotSync);
    assert.match(dotSync.stdout, /pre-push hook omitted on agy 1\.5\.20 < 1\.5\.30/);
    assert.equal(JSON.parse(fs.readFileSync(hooksPath, 'utf8'))['simpl-checks-pre-push'], undefined);
    const dotDoctor = run(f, 'bash', [path.join(root, 'scripts/doctor.sh')], { cwd: repoCwd, env: envWithDotPath });
    succeeds(dotDoctor);
    assert.match(dotDoctor.stdout, /PreToolUse simpl-checks pre-push omitted on agy 1\.5\.20/);
  });

  it('completes concurrent first-time syncs cleanly without conflicts or leftover temp dirs', async () => {
    const f = fixture(['antigravity']);
    succeeds(bootstrap(f));
    const pluginDir = path.join(f.home, '.gemini/config/plugins/simpl-knowledge');
    const syncScript = path.join(root, 'scripts/shared-hooks/sync-antigravity-knowledge.js');

    const spawnAsync = () =>
      new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [syncScript, f.cache], {
          cwd: root,
          env: f.env,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk) => { stdout += chunk; });
        child.stderr.on('data', (chunk) => { stderr += chunk; });
        child.on('error', reject);
        child.on('close', (status) => resolve({ status, stdout, stderr }));
      });

    for (let round = 0; round < 3; round += 1) {
      fs.rmSync(pluginDir, { recursive: true, force: true });
      const results = await Promise.all([spawnAsync(), spawnAsync(), spawnAsync(), spawnAsync()]);
      for (const res of results) {
        assert.equal(res.status, 0, `round ${round}: ${res.stdout}\n${res.stderr}`);
        assert.match(res.stdout, /antigravity: plugin synced/);
      }
      const rootEntries = fs.readdirSync(pluginDir);
      const skillEntries = fs.readdirSync(path.join(pluginDir, 'skills'));
      assert.equal(rootEntries.some((n) => n.endsWith('.tmp')), false, rootEntries.join(', '));
      assert.equal(skillEntries.some((n) => n.endsWith('.tmp')), false, skillEntries.join(', '));
      succeeds(run(f, 'bash', [path.join(root, 'scripts/doctor.sh')]));
    }
  });
});
