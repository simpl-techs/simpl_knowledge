#!/usr/bin/env bash
# Installs or upgrades `simpl-checks` (simpl-techs/simpl_devops, base package: standard
# library only) into its own venv, and links it into ~/.local/bin.
#
#   bash install.sh             install, or upgrade to simpl_devops main; says what it did
#   bash install.sh --if-stale  the plugin's SessionStart: at most once every 6 hours,
#                               silent, never fails the session (log: ~/.simpl/simpl-checks-install.log)
#
# SIMPL_CHECKS_REF installs another branch of simpl_devops (default main).
# Needs Python 3.12 or later. The repository is private: the install reads it with the
# `gh` login when there is one (through an environment-only git header, never written
# to disk), else with git's own credentials.
set -u

HOME_DIR="${SIMPL_CHECKS_HOME:-$HOME/.simpl/simpl-checks}"
REPO="simpl-techs/simpl_devops"
REF="${SIMPL_CHECKS_REF:-main}"
STAMP="$HOME_DIR.checked"
LOCK="$HOME_DIR.lock"
LOG="$(dirname "$HOME_DIR")/simpl-checks-install.log"
STALE_MINUTES=360
QUIET=false

case "${1:-}" in
  --if-stale)
    QUIET=true
    mkdir -p "$(dirname "$HOME_DIR")"
    if [ -f "$STAMP" ] && [ -n "$(find "$STAMP" -mmin -"$STALE_MINUTES" 2>/dev/null)" ]; then
      exit 0
    fi
    exec >>"$LOG" 2>&1
    echo "--- $(date -u +%Y-%m-%dT%H:%M:%SZ)"
    ;;
  "") ;;
  *) echo "usage: install.sh [--if-stale]" >&2; exit 2 ;;
esac

fail() {
  echo "simpl-checks: $*" >&2
  [ "$QUIET" = "true" ] && exit 0
  exit 1
}

# One install at a time: two sessions can start together. A lock older than 15
# minutes is left over from a killed run.
mkdir -p "$(dirname "$HOME_DIR")"
if ! mkdir "$LOCK" 2>/dev/null; then
  if [ -n "$(find "$LOCK" -maxdepth 0 -mmin +15 2>/dev/null)" ]; then
    rm -rf "$LOCK" && mkdir "$LOCK" 2>/dev/null || exit 0
  else
    [ "$QUIET" = "true" ] && exit 0
    fail "another install is running ($LOCK)"
  fi
fi
trap 'rm -rf "$LOCK"' EXIT
touch "$STAMP"

python=""
for candidate in python3.13 python3.12 python3; do
  found="$(command -v "$candidate" 2>/dev/null || true)"
  if [ -n "$found" ] && "$found" -c 'import sys; sys.exit(sys.version_info < (3, 12))' 2>/dev/null; then
    python="$found"
    break
  fi
done
[ -n "$python" ] || fail "needs Python 3.12 or later on the PATH"

git_env=()
sha=""
if command -v gh >/dev/null 2>&1 && token="$(gh auth token 2>/dev/null)" && [ -n "$token" ]; then
  sha="$(gh api "repos/$REPO/commits/$REF" --jq .sha 2>/dev/null || true)"
  basic="$(printf 'x-access-token:%s' "$token" | base64 | tr -d '\n')"
  git_env=(GIT_CONFIG_COUNT=1 "GIT_CONFIG_KEY_0=http.https://github.com/.extraheader"
    "GIT_CONFIG_VALUE_0=AUTHORIZATION: basic $basic")
fi
[ -n "$sha" ] || sha="$(git ls-remote "https://github.com/$REPO.git" refs/heads/$REF 2>/dev/null | cut -f1)"
[ -n "$sha" ] || fail "cannot read $REPO (run \`gh auth login\`)"

installed="$(cat "$HOME_DIR/.simpl-devops-sha" 2>/dev/null || true)"
if [ "$installed" = "$sha" ] && [ -x "$HOME_DIR/bin/simpl-checks" ]; then
  [ "$QUIET" = "true" ] || echo "simpl-checks is up to date (${sha:0:12})"
  exit 0
fi

if [ ! -x "$HOME_DIR/bin/python" ]; then
  "$python" -m venv "$HOME_DIR" || fail "could not create the venv in $HOME_DIR"
fi
# --force-reinstall: simpl_devops sets its version after each merge, so a merge commit
# keeps the previous version until that step lands, and pip leaves an installed package
# whose version did not change, whatever its commit. simpl-devops has no runtime
# dependencies, so the reinstall is cheap.
env ${git_env[@]+"${git_env[@]}"} "$HOME_DIR/bin/python" -m pip install -q --disable-pip-version-check \
  --upgrade --force-reinstall "simpl-devops @ git+https://github.com/$REPO.git@$sha" \
  || fail "pip could not install $REPO at ${sha:0:12}"
[ -x "$HOME_DIR/bin/simpl-checks" ] || fail "$REPO at ${sha:0:12} has no simpl-checks command"
echo "$sha" >"$HOME_DIR/.simpl-devops-sha"

mkdir -p "$HOME/.local/bin"
ln -sf "$HOME_DIR/bin/simpl-checks" "$HOME/.local/bin/simpl-checks"
echo "simpl-checks installed at ${sha:0:12}: $HOME/.local/bin/simpl-checks"
case ":$PATH:" in
  *":$HOME/.local/bin:"*) ;;
  *) echo "Add ~/.local/bin to your PATH to run it by name; the hooks find it either way." ;;
esac
