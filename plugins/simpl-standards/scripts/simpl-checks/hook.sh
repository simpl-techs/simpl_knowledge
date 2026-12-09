#!/usr/bin/env bash
# Claude Code hook: runs `simpl-checks hook EVENT` with the hook's JSON on stdin, and
# passes its answer back. Best effort: without the tool, or on its error, the agent goes
# on (exit 0); CI runs every check again.
set -u
event="${1:?usage: hook.sh post-edit|pre-push|post-bash|stop}"
bin="$(command -v simpl-checks 2>/dev/null || true)"
[ -n "$bin" ] || bin="${SIMPL_CHECKS_HOME:-$HOME/.simpl/simpl-checks}/bin/simpl-checks"
[ -x "$bin" ] || exit 0
"$bin" hook "$event" || true
exit 0
