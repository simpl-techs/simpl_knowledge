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
  for (const name of ['bash', 'mkdir', 'find', 'date', 'touch', 'rm', 'cat', 'cp', 'chmod', 'base64', 'tr', 'cut', 'ln', 'env', 'dirname']) {
    fs.symlinkSync(execFileSync('/bin/sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).trim(), path.join(bin, name));
  }
  fs.writeFileSync(path.join(bin, 'gh'), '#!/bin/sh\ncase "$1 $2" in\n  "auth token") echo token-0000 ;;\n  "api repos/simpl-techs/simpl_devops/commits/main") echo "$FAKE_SHA" ;;\n  *) exit 1 ;;\nesac\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'python3.13'), [
    '#!/bin/sh',
    'case "$1 $2" in',
    '  "-m venv") mkdir -p "$3/bin" && cp "$0" "$3/bin/python" && printf \'#!/bin/sh\\n\' > "$3/bin/simpl-checks" && chmod +x "$3/bin/simpl-checks" ;;',
    '  "-m pip") shift 2; echo "$*" >> "$FAKE_PIP_LOG" ;;',
    'esac',
    '',
  ].join('\n'), { mode: 0o755 });
  const home = path.join(temp, 'home');
  fs.mkdirSync(home);
  return { home, bin, log: path.join(temp, 'pip.log'), env: { HOME: home, PATH: bin, FAKE_PIP_LOG: path.join(temp, 'pip.log') } };
}
function run(m, sha) {
  return spawnSync(path.join(m.bin, 'bash'), [install], { encoding: 'utf8', timeout: 20000, env: { ...m.env, FAKE_SHA: sha } });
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
});
