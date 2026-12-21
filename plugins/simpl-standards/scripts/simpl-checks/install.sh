#!/usr/bin/env bash
# Bootstrap and Claude call this file directly. Shared refresh runs the same
# installer from Knowledge main, independent of any edits to the checkout.
# bash install.sh              install or upgrade now
# bash install.sh --if-stale   background refresh, best effort
set -u
root="${SIMPL_CHECKS_HOME:-$HOME/.simpl/simpl-checks}"
case "${1:-}" in
  --if-stale)
    mkdir -p "$(dirname "$root")" || exit 0
    exec >>"$(dirname "$root")/simpl-checks-install.log" 2>&1
    export GIT_TERMINAL_PROMPT=0 GH_PROMPT_DISABLED=1 PIP_NO_INPUT=1
    ;;
  "") ;;
  *) echo "usage: install.sh [--if-stale]" >&2; exit 2 ;;
esac

for candidate in "$root/bin/python" python3.13 python3.12 python3; do
  python="$(command -v "$candidate" 2>/dev/null || true)"
  if [ -n "$python" ] && "$python" -c 'import sys; sys.exit(not (3, 12) <= sys.version_info < (3, 14))' 2>/dev/null; then
    break
  fi
  python=""
done
if [ -z "$python" ]; then
  echo "simpl-checks: needs Python 3.12 or 3.13" >&2
  [ "${1:-}" = --if-stale ] && exit 0
  exit 1
fi

# Use the standard library shared by macOS and Linux for the process lock,
# bounded subprocesses and the atomic switch between tested environments.
"$python" -I - "$root" "$python" "${1:-}" <<'PY'
import base64
import fcntl
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile
import time

root = Path(sys.argv[1]).absolute()
python = sys.argv[2]
quiet = sys.argv[3] == "--if-stale"
link = Path.home() / ".local/bin/simpl-checks"
command = root / "bin/simpl-checks"
stamp = Path(f"{root}.checked")
releases = Path(f"{root}.releases").resolve()
repo = "simpl-techs/simpl_devops"
ref = os.environ.get("SIMPL_CHECKS_REF") or "main"
deadline = time.monotonic() + 150  # below Claude's 180 second hook timeout


def run(*args, env=None, capture=False):
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise TimeoutError("installation timed out")
    with subprocess.Popen(
        args, stdin=subprocess.DEVNULL, env=env, start_new_session=True, text=True,
        stdout=subprocess.PIPE if capture else subprocess.DEVNULL,
        stderr=subprocess.DEVNULL if capture else None,
    ) as child:
        try:
            stdout, _ = child.communicate(timeout=remaining)
        except subprocess.TimeoutExpired:
            os.killpg(child.pid, signal.SIGKILL)
            raise TimeoutError("installation timed out") from None
        if capture:
            return stdout.strip() if child.returncode == 0 else None
        return child.returncode == 0


def current_commit():
    env = os.environ.copy()
    token = run("gh", "auth", "token", capture=True) if shutil.which("gh") else None
    sha = None
    if token:
        sha = run("gh", "api", f"repos/{repo}/commits/{ref}", "--jq", ".sha", capture=True)
        basic = base64.b64encode(f"x-access-token:{token}".encode()).decode()
        env.update(GIT_CONFIG_COUNT="1", GIT_CONFIG_KEY_0="http.https://github.com/.extraheader",
                   GIT_CONFIG_VALUE_0=f"AUTHORIZATION: basic {basic}")
    if not sha:
        result = run("git", "ls-remote", f"https://github.com/{repo}.git", f"refs/heads/{ref}",
                     capture=True, env=env)
        sha = result.split()[0] if result else None
    if not sha or len(sha) != 40 or not all(c in "0123456789abcdef" for c in sha):
        raise RuntimeError(f"cannot read {repo} (run `gh auth login`)")
    return sha, env


def managed_link():
    return link.is_symlink() and link.readlink() == command


def install(sha, env):
    # A venv's launchers contain absolute paths. Build at the final address,
    # then change only the pointer. No live package is uninstalled by pip.
    releases.mkdir(exist_ok=True)
    stage = Path(tempfile.mkdtemp(prefix="build-", dir=releases))
    pointer = stage / "activate"
    try:
        if not run(python, "-m", "venv", stage):
            raise RuntimeError("could not create the virtual environment")
        if not run(stage / "bin/python", "-m", "pip", "install", "-q", "--disable-pip-version-check",
                   "--upgrade", "--force-reinstall", f"simpl-devops @ git+https://github.com/{repo}.git@{sha}",
                   env=env):
            raise RuntimeError(f"pip could not install {repo} at {sha[:12]}")
        if not run(stage / "bin/simpl-checks", "--help"):
            raise RuntimeError("the new simpl-checks command failed to start")
        (stage / ".simpl-devops-sha").write_text(sha + "\n")
        pointer.symlink_to(stage, target_is_directory=True)
        backup = None
        if root.exists() and not root.is_symlink():
            if not (root / "pyvenv.cfg").is_file():
                raise RuntimeError(f"leaving an unmanaged {root} in place")
            backup = Path(tempfile.mkdtemp(prefix="previous-", dir=releases)) / "venv"
            root.rename(backup)
        try:
            pointer.replace(root)
        except OSError:
            if backup:
                backup.rename(root)
            raise
    except Exception:
        shutil.rmtree(stage, ignore_errors=True)
        raise


def update():
    if quiet and os.path.lexists(link) and not managed_link():
        raise RuntimeError(f"leaving an unmanaged {link} in place")
    if (quiet and managed_link() and os.access(command, os.X_OK)
            and python == str(root / "bin/python") and stamp.exists()
            and 0 <= time.time() - stamp.stat().st_mtime < 15 * 60):
        return
    sha, env = current_commit()
    marker = root / ".simpl-devops-sha"
    previous = root.resolve() if root.is_symlink() else None
    unchanged = (marker.is_file() and marker.read_text().strip() == sha
                 and python == str(root / "bin/python") and os.access(command, os.X_OK)
                 and run(command, "--help"))
    if not unchanged:
        install(sha, env)
    link.parent.mkdir(parents=True, exist_ok=True)
    if not managed_link():
        if not quiet and link.is_symlink():
            link.unlink()
        link.symlink_to(command)
    stamp.touch()
    print(f"simpl-checks {'is up to date' if unchanged else 'installed'} at {sha[:12]}: {link}")
    if not quiet and str(link.parent) not in os.get_exec_path():
        print("Add ~/.local/bin to your PATH to run it by name")
    # Keep one previous release for commands already running, and the original
    # installation. Remove only directories created by this installer.
    active = root.resolve()
    if active.parent != releases:
        return
    for old in releases.glob("build-*"):
        if old not in (active, previous) and not old.is_symlink() and (old / ".simpl-devops-sha").is_file():
            shutil.rmtree(old, ignore_errors=True)


def main():
    root.parent.mkdir(parents=True, exist_ok=True)
    # The kernel releases this lock even when the installer dies. A leftover
    # file is harmless. Respect an older installer during the first rollout.
    with Path(f"{root}.update.lock").open("a") as guard:
        try:
            fcntl.flock(guard, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise RuntimeError("another install is running") from None
        legacy = Path(f"{root}.lock")
        if legacy.exists() and time.time() - legacy.stat().st_mtime < 15 * 60:
            raise RuntimeError("another install is running")
        update()


try:
    main()
except (OSError, RuntimeError) as error:
    print(f"simpl-checks: {error}", file=sys.stderr)
    sys.exit(0 if quiet else 1)
PY
