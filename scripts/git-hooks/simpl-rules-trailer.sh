#!/bin/sh
# prepare-commit-msg: adds `Simpl-Rules: <sha>` to a commit in a simpl-techs repository,
# the simpl_knowledge commit this machine's rules come from (the clone this script lives
# in, ~/.simpl_knowledge/cache, which every Claude Code and Cursor session refreshes). A
# break can then be traced to a change written on stale rules. No tool or model name.
#
# Installed by team-bootstrap.sh as a git config hook (git 2.54 or later), which runs next
# to a repository's own hooks. Off: `git config --global hook.simpl-rules.enabled false`,
# or without --global for one repository.
#
#   simpl-rules-trailer.sh MESSAGE_FILE [SOURCE]
#
# Never fails the commit: a hook that exits non-zero would abort it.

message="$1"

# An editor about to open on a message not written yet (plain `git commit`, `-v`, a
# commit.template): a trailer there would turn git's abort on an empty or untouched
# message into a commit.
case "${2:-}" in
  "" | template) exit 0 ;;
esac

case "$(git config --get remote.origin.url 2>/dev/null)" in
  *simpl-techs/*) ;;
  *) exit 0 ;;
esac

# A rebase or cherry-pick commits a change written earlier, maybe by someone else: a
# trailer it has stays, and one it lacks is not made up from this machine's rules.
for marker in rebase-merge rebase-apply; do
  [ ! -e "$(git rev-parse --git-path "$marker" 2>/dev/null)" ] || exit 0
done
# CHERRY_PICK_HEAD is a ref, not always a file: a reftable repository keeps it in its
# ref database, where a file test never finds it.
if git rev-parse -q --verify CHERRY_PICK_HEAD >/dev/null 2>&1; then exit 0; fi

[ -n "$(git stripspace --strip-comments < "$message" 2>/dev/null)" ] || exit 0

cache="$(cd "$(dirname "$0")/../.." && pwd)"
# --git-dir: git runs hooks with the committing repository's GIT_DIR set.
sha="$(git --git-dir="$cache/.git" rev-parse --verify --quiet HEAD)"
if [ -z "$sha" ]; then
  echo "simpl-rules: no commit in $cache; Simpl-Rules trailer not added" >&2
  exit 0
fi

# doNothing: `--amend --no-edit` keeps the rules the change was first written with.
git interpret-trailers --in-place --if-exists doNothing --trailer "Simpl-Rules: $sha" "$message" \
  || echo "simpl-rules: could not add the Simpl-Rules trailer to $message" >&2
exit 0
