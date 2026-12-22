const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync, execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const install = path.join(root, 'plugins/simpl-standards/scripts/simpl-checks/install.sh');
const temporary = [];
afterEach(() => { for (const dir of temporary.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });

// A home with gh and Python faked at their command line: gh names $FAKE_SHA as main's
// commit, and pip writes each install's arguments to $FAKE_PIP_LOG.
function machine() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'simpl-checks-install-'));
  temporary.push(temp);
  const bin = path.join(temp, 'bin');
  fs.mkdirSync(bin);
  for (const name of ['bash', 'mkdir', 'touch', 'cp', 'chmod', 'dirname']) {
    fs.symlinkSync(execFileSync('/bin/sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).trim(), path.join(bin, name));
  }
  fs.writeFileSync(path.join(bin, 'gh'), '#!/bin/sh\ncase "$1 $2" in\n  "auth token") echo token-0000 ;;\n  "api repos/simpl-techs/simpl_devops/commits/main") echo "$FAKE_SHA" ;;\n  *) exit 1 ;;\nesac\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'python3.13'), [
    '#!/bin/sh',
    'if [ "$1" = -I ]; then exec "$TEST_PYTHON" "$@"; fi',
    'case "$1 $2" in',
    '  "-m venv") mkdir -p "$3/bin" && touch "$3/pyvenv.cfg" && cp "$0" "$3/bin/python" && printf \'#!/bin/sh\\n\' > "$3/bin/simpl-checks" && chmod +x "$3/bin/simpl-checks" ;;',
    '  "-m pip") shift 2; echo "$*" >> "$FAKE_PIP_LOG"; if [ "$FAIL_PIP" = 1 ]; then exit 1; fi; if [ "$BAD_CLI" = 1 ]; then echo "exit 1" >> "$(dirname "$0")/simpl-checks"; fi ;;',
    'esac',
    '',
  ].join('\n'), { mode: 0o755 });
  const home = path.join(temp, 'home');
  fs.mkdirSync(home);
  return { home, bin, log: path.join(temp, 'pip.log'), env: { HOME: home, PATH: bin,
    TEST_PYTHON: execFileSync('/bin/sh', ['-c', 'command -v python3'], { encoding: 'utf8' }).trim(),
    FAKE_PIP_LOG: path.join(temp, 'pip.log') } };
}
function run(m, sha, ...args) {
  return spawnSync(path.join(m.bin, 'bash'), [install, ...args], { encoding: 'utf8', timeout: 20000, env: { ...m.env, FAKE_SHA: sha } });
}
function pipCalls(m) { return fs.existsSync(m.log) ? fs.readFileSync(m.log, 'utf8').trim().split('\n') : []; }

describe('simpl-checks install', () => {
  it('reinstalls simpl-devops whenever main moves, even when its version did not', () => {
    const m = machine();
    const first = '1'.repeat(40);
    const next = '2'.repeat(40);

    const installed = run(m, first);
    const unchanged = run(m, first);
    const moved = run(m, next);

    for (const result of [installed, unchanged, moved]) assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.match(unchanged.stdout, /up to date/);
    const calls = pipCalls(m);
    assert.equal(calls.length, 2, calls.join('\n'));
    for (const [call, sha] of [[calls[0], first], [calls[1], next]]) {
      assert.match(call, /^install .*--force-reinstall/);
      assert.ok(call.endsWith(`simpl-devops @ git+https://github.com/simpl-techs/simpl_devops.git@${sha}`), call);
    }
    assert.equal(fs.readFileSync(path.join(m.home, '.simpl/simpl-checks/.simpl-devops-sha'), 'utf8').trim(), next);
    assert.equal(fs.readlinkSync(path.join(m.home, '.local/bin/simpl-checks')), path.join(m.home, '.simpl/simpl-checks/bin/simpl-checks'));
  });

  it('leaves a separately installed command alone on automatic refresh', () => {
    const m = machine();
    const custom = path.join(m.home, '.local/bin/simpl-checks');
    fs.mkdirSync(path.dirname(custom), { recursive: true });
    fs.writeFileSync(custom, 'custom', { mode: 0o755 });

    const result = run(m, '1'.repeat(40), '--if-stale');

    assert.equal(result.status, 0);
    assert.deepEqual(pipCalls(m), []);
    assert.equal(fs.readFileSync(custom, 'utf8'), 'custom');
  });

  it('checks again after fifteen minutes and skips a recent check', () => {
    const m = machine();
    const first = '1'.repeat(40);
    const next = '2'.repeat(40);
    const stamp = path.join(m.home, '.simpl/simpl-checks.checked');
    assert.equal(run(m, first).status, 0);

    const recent = run(m, next, '--if-stale');
    assert.equal(pipCalls(m).length, 1);
    const earlier = new Date(Date.now() - 16 * 60_000);
    fs.utimesSync(stamp, earlier, earlier);
    const expired = run(m, next, '--if-stale');

    assert.equal(recent.status, 0);
    assert.equal(expired.status, 0);
    assert.equal(expired.stdout + expired.stderr, '');
    assert.equal(pipCalls(m).length, 2);
    assert.ok(pipCalls(m)[1].endsWith('@' + next));
  });

  it('repairs a missing Desk command without downloading the package again', () => {
    const m = machine();
    const sha = '1'.repeat(40);
    const command = path.join(m.home, '.local/bin/simpl-checks');
    assert.equal(run(m, sha).status, 0);
    fs.unlinkSync(command);

    const restored = run(m, sha, '--if-stale');

    assert.equal(restored.status, 0);
    assert.equal(fs.readlinkSync(command), path.join(m.home, '.simpl/simpl-checks/bin/simpl-checks'));
    assert.equal(pipCalls(m).length, 1);
  });

  it('keeps the previous install on a failed update and retries the next refresh', () => {
    const m = machine();
    const first = '1'.repeat(40);
    const next = '2'.repeat(40);
    const marker = path.join(m.home, '.simpl/simpl-checks/.simpl-devops-sha');
    assert.equal(run(m, first).status, 0);
    fs.unlinkSync(path.join(m.home, '.simpl/simpl-checks.checked'));
    m.env.FAIL_PIP = '1';

    const failed = run(m, next, '--if-stale');

    assert.equal(failed.status, 0);
    assert.equal(failed.stdout + failed.stderr, '');
    assert.equal(fs.readFileSync(marker, 'utf8').trim(), first);
    fs.accessSync(path.join(m.home, '.local/bin/simpl-checks'), fs.constants.X_OK);
    assert.match(fs.readFileSync(path.join(m.home, '.simpl/simpl-checks-install.log'), 'utf8'), /pip could not install/);
    delete m.env.FAIL_PIP;
    assert.equal(run(m, next, '--if-stale').status, 0);
    assert.equal(fs.readFileSync(marker, 'utf8').trim(), next);
  });

  it('rebuilds a broken interpreter even if the package commit matches', () => {
    const m = machine();
    const sha = '1'.repeat(40);
    const venv = path.join(m.home, '.simpl/simpl-checks');
    assert.equal(run(m, sha).status, 0);
    fs.unlinkSync(path.join(venv, 'bin/python'));
    fs.symlinkSync('removed-python', path.join(venv, 'bin/python'));

    const result = run(m, sha, '--if-stale');

    assert.equal(result.status, 0);
    assert.equal(pipCalls(m).length, 2);
    assert.ok(fs.existsSync(path.join(venv, 'bin/python')));
    assert.equal(fs.existsSync(path.join(venv, 'bin/removed-python')), false);
  });

  it('keeps the previous CLI if the new package installs but cannot start', () => {
    const m = machine();
    assert.equal(run(m, '1'.repeat(40)).status, 0);
    const command = path.join(m.home, '.local/bin/simpl-checks');
    const before = fs.realpathSync(command);
    m.env.BAD_CLI = '1';
    fs.unlinkSync(path.join(m.home, '.simpl/simpl-checks.checked'));

    const failed = run(m, '2'.repeat(40), '--if-stale');

    assert.equal(failed.status, 0);
    assert.equal(pipCalls(m).length, 2);
    assert.equal(fs.realpathSync(command), before);
    assert.equal(spawnSync(command, ['--help']).status, 0);
    assert.equal(fs.existsSync(path.join(m.home, '.simpl/simpl-checks.checked')), false);
  });

  it('preserves a dangling link owned by a different installation', () => {
    const m = machine();
    const command = path.join(m.home, '.local/bin/simpl-checks');
    fs.mkdirSync(path.dirname(command), { recursive: true });
    fs.symlinkSync('on-an-external-disk', command);

    const result = run(m, '1'.repeat(40), '--if-stale');

    assert.equal(result.status, 0);
    assert.equal(fs.readlinkSync(command), 'on-an-external-disk');
    assert.deepEqual(pipCalls(m), []);
  });

  it('honours a live OS lock and retries immediately when the owner exits', () => {
    const m = machine();
    const lock = path.join(m.home, '.simpl/simpl-checks.update.lock');
    fs.mkdirSync(path.dirname(lock), { recursive: true });
    const holder = [
      'import fcntl, os, subprocess, sys',
      'guard = open(sys.argv[1], "a")',
      'fcntl.flock(guard, fcntl.LOCK_EX)',
      'os.utime(sys.argv[1], (1000, 1000))',
      'subprocess.run(["bash", sys.argv[2], "--if-stale"], check=True)',
      'os._exit(0)',
    ];

    execFileSync(m.env.TEST_PYTHON, ['-c', holder.join('\n'), lock, install], {
      env: { ...m.env, FAKE_SHA: '1'.repeat(40) }, timeout: 10000,
    });

    assert.deepEqual(pipCalls(m), []);
    assert.equal(run(m, '1'.repeat(40), '--if-stale').status, 0);
    assert.equal(pipCalls(m).length, 1);
  });

  it('leaves a concurrent install alone and checks again after it finishes', () => {
    const m = machine();
    const lock = path.join(m.home, '.simpl/simpl-checks.lock');
    fs.mkdirSync(lock, { recursive: true });

    const busy = run(m, '1'.repeat(40), '--if-stale');

    assert.equal(busy.status, 0);
    assert.ok(fs.existsSync(lock));
    assert.deepEqual(pipCalls(m), []);
    fs.rmdirSync(lock);
    assert.equal(run(m, '1'.repeat(40), '--if-stale').status, 0);
    assert.equal(pipCalls(m).length, 1);
  });
});

// Refresh an isolated Git cache through the same URL used by team-bootstrap.
// The private DevOps fetch and package install still use the machine's test doubles.
function cachedMachine() {
  const m = machine();
  const upstream = path.join(m.home, 'upstream');
  const cache = path.join(m.home, '.simpl_knowledge/cache');
  fs.symlinkSync(execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim(), path.join(m.bin, 'git'));
  const url = 'https://github.com/simpl-techs/simpl_knowledge.git';
  Object.assign(m.env, {
    GIT_ALLOW_PROTOCOL: 'file', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'url.' + upstream + '.insteadOf', GIT_CONFIG_VALUE_0: url,
  });
  const git = (...args) => execFileSync('git', args, { env: m.env });
  git('init', '-q', '-b', 'main', upstream);
  const script = path.relative(root, install);
  fs.mkdirSync(path.join(upstream, path.dirname(script)), { recursive: true });
  fs.copyFileSync(install, path.join(upstream, script));
  fs.mkdirSync(path.join(upstream, 'cursor-rules'));
  fs.writeFileSync(path.join(upstream, 'cursor-rules/simpl-example.mdc'), 'rule');
  fs.mkdirSync(path.join(upstream, 'scripts/shared-hooks'), { recursive: true });
  fs.writeFileSync(path.join(upstream, 'scripts/shared-hooks/sync-codex-knowledge.js'), '');
  git('-C', upstream, 'add', '.');
  git('-C', upstream, '-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'installer');
  git('clone', '-q', url, cache);
  // A local edit in the cache should never be used to install a package.
  fs.writeFileSync(path.join(cache, script), 'exit 1\n');
  fs.mkdirSync(path.join(m.home, '.simpl'));
  return m;
}

function waitForInstall(home) {
  const folder = path.join(home, '.simpl');
  return new Promise((resolve, reject) => {
    const watcher = fs.watch(folder, check);
    const timer = setTimeout(() => {
      watcher.close();
      reject(new Error('Lanes did not finish updating'));
    }, 10000);
    function check() {
      if (!fs.existsSync(path.join(folder, 'simpl-checks.checked'))) return;
      clearTimeout(timer);
      watcher.close();
      resolve();
    }
    check();
  });
}

describe('Lanes on shared Knowledge refresh', () => {
  it('finds a new release on a second refresh of the same Knowledge commit', async () => {
    const m = cachedMachine();
    const hook = path.join(root, 'scripts/shared-hooks/session-refresh.js');
    const refresh = (sha) => spawnSync(process.execPath, [hook, '--codex-session-hook'], {
      cwd: m.home, env: { ...m.env, FAKE_SHA: sha }, encoding: 'utf8', timeout: 15000,
    });
    const first = refresh('1'.repeat(40));
    await waitForInstall(m.home);
    fs.unlinkSync(path.join(m.home, '.simpl/simpl-checks.checked'));

    const second = refresh('2'.repeat(40));
    await waitForInstall(m.home);

    assert.equal(first.status, 0);
    assert.equal(second.status, 0);
    assert.equal(pipCalls(m).length, 2);
    assert.ok(pipCalls(m)[1].endsWith('@' + '2'.repeat(40)));
  });

  for (const [client, args] of [
    ['Desk and Claude', ['--claude-session-hook']],
    ['Codex', ['--codex-session-hook']],
    ['Cursor', []],
    ['Antigravity', ['--antigravity-session-hook']],
  ]) {
    it('installs for ' + client + ' without mixing installer output into the session', async () => {
      const m = cachedMachine();
      const hook = path.join(root, 'scripts/shared-hooks/session-refresh.js');
      const sha = '3'.repeat(40);
      const env = { ...m.env, FAKE_SHA: sha };

      const result = spawnSync(process.execPath, [hook, ...args], {
        cwd: m.home, env, input: '{"_harness":"cursor"}', encoding: 'utf8', timeout: 15000,
      });

      assert.equal(result.status, 0, result.stderr);
      const output = JSON.parse(result.stdout);
      const text =
        output.additional_context ??
        output.hookSpecificOutput?.additionalContext ??
        output.injectSteps?.[0]?.systemMessage?.systemMessage;
      assert.match(text, /cache sha/);
      await waitForInstall(m.home);
      assert.equal(pipCalls(m).length, 1);
      assert.ok(pipCalls(m)[0].endsWith('@' + sha));
      assert.ok(fs.existsSync(path.join(m.home, '.local/bin/simpl-checks')));
    });
  }
});
