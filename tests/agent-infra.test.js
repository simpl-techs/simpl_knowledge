const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync, execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const temporary = [];
function write(file, data) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data); }
function fixture(agents = ['codex', 'cursor']) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'simpl-infra-'));
  temporary.push(temp);
  const home = path.join(temp, 'home with spaces');
  const bin = path.join(temp, 'bin');
  // Actions checks out PRs detached; expose that exact commit as the fixture main.
  const upstream = path.join(temp, 'upstream.git');
  execFileSync('git', ['clone', '--quiet', '--bare', root, upstream]);
  execFileSync('git', ['--git-dir', upstream, 'update-ref', 'refs/heads/main', execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()]);
  execFileSync('git', ['--git-dir', upstream, 'symbolic-ref', 'HEAD', 'refs/heads/main']);
  fs.mkdirSync(home); fs.mkdirSync(bin);
  for (const name of ['git', 'bash', 'sh', 'dirname', 'mkdir', 'cp', 'mv', 'rm', 'cat', 'head', 'date', 'sed', 'python3']) {
    const executable = execFileSync('/bin/sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).trim();
    fs.symlinkSync(executable, path.join(bin, name));
  }
  fs.symlinkSync(process.execPath, path.join(bin, 'node'));
  for (const agent of agents) fs.mkdirSync(path.join(home, `.${agent}`));
  const env = { ...process.env, HOME: home, PATH: bin, GIT_ALLOW_PROTOCOL: 'file', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(temp, 'gitconfig'),
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.${upstream}.insteadOf`, GIT_CONFIG_VALUE_0: 'https://github.com/simpl-techs/simpl_knowledge.git' };
  for (const key of ['CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'SIMPL_CHECKS_HOME', 'SIMPL_CHECKS_REF', 'SIMPL_KNOWLEDGE_CACHE', 'SIMPL_KNOWLEDGE_FORCE_REFRESH', 'SIMPL_SHARED_HOOKS', 'VALIDATE_BASE_REF', 'GITHUB_BASE_REF', 'GITHUB_WORKSPACE']) delete env[key];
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
