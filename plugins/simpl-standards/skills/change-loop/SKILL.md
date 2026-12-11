---
name: change-loop
description: The loop every code change goes through around its pull request at simpl — `simpl-checks ready` before every push, a review by a fresh agent for yellow and red changes (`simpl-checks review`), then the PR's verdict and its `next`, a capped number of rounds, hand off at the cap. ALWAYS consult before pushing to a pull request, opening one (`gh pr create`), marking one ready (`gh pr ready`), when asked what CI or lanes said about a PR, or to pick up someone else's PR, and when a test fails on main (a `main-broken` issue), to know who fixes it and when.
---

# Change loop

```text
code ─► simpl-checks ready ─► review (yellow, red) ─► push / PR ─► verdict ─► next
  ▲                                                                       │
  └──────────── fix the code, as the checks, the reviewer or the verdict say ◄┘
```

The same loop for every agent and every person driving one. The checks give facts; the reasons behind them are the simpl_knowledge rules each card links to.

## Before every push

- Run `simpl-checks ready` in the repository. It fetches the default branch and works on the working copy as it is, untracked files included: the checks CI runs that need no CI run, ruff on the lines you added (CI's `lint` job), the other open PRs when the diff adds a migration or changes `pyproject.toml`, and the tests the change selects.
- Run the tests through `simpl-checks tests` or `ready`, not pytest by hand: the hooks know only the runs it records. If its pytest cannot load the repository's packages, point it at the right one (`--pytest`, `SIMPL_CHECKS_PYTEST`).
- Push only when it answers `next: push` (exit 0). On `fix` (exit 1), fix what each card says and run it again. On exit 2 it could not run: say why, and push; the PR runs everything.
- Never push to find out what CI says about something `ready` can tell. A PR round costs a full CI run, a local check seconds.
- Tests that use the database fixture need Docker. Without it `ready` names them and leaves them to the PR. A failure with an open `main-broken` issue was there before your change: it does not hold your push, and *A broken main* below says who fixes it.
- Above 100 selected test files, or the whole suite, `ready` and `tests` run none and say so: the PR's CI runs them in parallel shards, faster than here (`--run-all` runs them here anyway). Push; the verdict tells you.
- As in CI, a test that fails is run once more. One that passes then is flaky: listed, never yours to fix, and it does not fail `ready` or the verdict.
- Go over the simpl_knowledge rules for the areas you touched and improve the change where it falls short. The comments and docstrings next to the code you changed are part of the change: update or delete each one.
- Draft PRs push freely: where CI skips drafts (simpl_core) they run no test, and the loop counts from the first push out of draft. Mark the PR ready (`gh pr ready`) once `ready` answers `push`.
- A change that needs a newer internal package (simpl-core, simpl-ia, simpl-orm, simpl-tracker, …) moves its pin first, `poetry update <package> --lock`, before the PR leaves draft: a lock change tests the whole suite, in CI, and moving it after the first run tests it twice. Locally `ready` and the hooks leave that run to CI and run only what the rest of the change selects. `ready`'s `pin-behind` card says when an import you added is missing at the locked commit, and a note says what each moved pin brings: its pull requests and the migrations to apply in production before the change deploys. Write those migrations in the PR body.
- `poetry.lock` conflicts with main because both sides moved a pin: merge main. Where the repository's `.gitattributes` names the `simpl-lock` driver (simpl_core), `ready` has registered it and the merge keeps the newer pin; at the merge, lanes does the same for a `simpl-merge` PR. A conflict it leaves (both sides changed `pyproject.toml`'s dependencies) is yours: `poetry lock`.
- Out of draft, CI may run only the tests your change reaches (simpl_core), the same selection `simpl-checks tests` runs; `main` runs everything after the merge.

## Review before the push

A change lanes' rules colour yellow or red (server code, logic, data, money, sends, access, configuration; `ready` shows the colour) is read by an agent that did not write it before it leaves your machine. `ready` answers `fix` until a round is recorded. A green change (page look, copy, docs, tests, a version bump) needs none, nor does a change in a repository with no lane rules (`ready` shows it no colour). A file added after a round, or a branch name used again after its change merged, asks for a new round.

1. On the change's branch (on a detached HEAD `review` asks you to create it first: a round belongs to the branch), run `simpl-checks review --request -` with what your person asked, as they wrote it, on stdin through a quoted heredoc, so backticks and `$` in their words stay text:

   ```bash
   simpl-checks review --request - <<'EOF'
   <their words; several messages if the request built up over them>
   EOF
   ```

   It prints a brief built from the change alone: the request, the exact diff, each file's colour, what to look for, the JSON to answer with.
2. Start a fresh agent with none of this conversation (in Claude Code, a general-purpose subagent, not a fork) and give it the brief as it is. Add nothing: not your summary, your plan, your reasons, or what you think is risky. Its value is that it never saw how the change was made.
3. Check each finding against the code yourself. Fix the real ones, yourself. Reject the rest with the reason: the code already handles it, the case cannot happen, it is taste.
4. Record the round: `simpl-checks review --record FILE` (`-` reads stdin), the reviewer's JSON with an `outcome` on each finding: `fixed`, or `rejected` with a `note`.
5. A second round only when your fixes changed what the code does beyond the findings: step 1 again, with a new fresh agent. Two rounds at most; what is left is for the pull request's reviewer.
6. Put `simpl-checks review --summary` in the pull request's description.

Where no fresh agent can run (a tool with no subagents), `simpl-checks review --skip "<why>"` records that, and the summary says so. Merging main into the branch keeps its rounds.

While you work: `simpl-checks file PATH` after an edit, `simpl-checks diff` for the whole change, `simpl-checks tests --list` for what the change selects and why, `simpl-checks tests` to run them. Every command takes `--json`.

## After the push: the verdict

**Turn the PR watcher on yourself**, in the Claude app, right after `gh pr create` or your first push to a PR you drive. Never ask your person to click it on:

1. Read the PR with the app's PR status tool (`get_status`). If it lists another PR, bind this one (`bind_pr` with its URL).
2. Turning Auto-fix on works only when the PR's repository is one of the session's folders. A session started in a workspace folder above the repositories, or in a worktree elsewhere, is not. Add the repository's checkout first: `request_directory` with its absolute path. Inside a workspace your person trusts, nobody is asked.
3. `set_monitor` with `auto_fix: true` and the PR's URL. It works only on a PR your person's `gh` account opened. `get_status` may still say the PR is not counted as this session's work, so Auto-fix can't be enabled; that is its cache from before step 2. Call `set_monitor` anyway.

Only when the app still refuses, tell your person nothing will wake you, and why. Never ask your person to tell you when the checks finish or the PR merged: they are not your CI watcher. Say what you do once the checks settle (the merge, a relock, a deploy), end your turn, and the next time anything wakes you, read `simpl-checks pr` first.

Lanes writes one verdict per head commit: the status `simpl/checks` and one comment on the PR. Read it with `simpl-checks pr [N] --json` (your own `gh` login), and do what `next` says:

| `next` | Do |
|---|---|
| `fix` | fix locally until `ready` answers `push`, then push. A flaky test (failed, then passed when run again) never makes it `fix`: don't push again for one. `pr` says it before the verdict when a checks job other than the tests already failed (lint, findings): fix it now, while the tests still run; the push replaces the running checks |
| `wait_for_checks` | end your turn; never poll. Something wakes you only if a PR watcher is on: in the Claude app, Auto-fix (or `/steward`, which only your person starts) wakes you on a failed check, a merge conflict, a review comment, and the new comment lanes posts when its verdict settles (`merge`, `wait_for_approval`, `hand_off`); never on a green run alone, nor after a merge. Before you end the turn, read the PR's Auto-fix switch (`get_status`). When it is off, turn it on as above. Only if the app refuses, tell your person nothing will wake you, as above; never ask them to tell you when the checks finish. In a repository without lanes no comment comes when the checks pass, so a green run wakes nobody: end your turn saying what you do after the checks, and do it the next time you are woken. If the PR has no checks run at all, check `gh pr view --json mergeable`: on `CONFLICTING` GitHub starts none, so merge the base branch, resolve, run `ready`, push |
| `merge` | clean and green: if your person asked you to merge, add the label `simpl-merge` (`gh pr edit <n> --add-label simpl-merge`) and lanes merges it. Right before it merges, lanes posts a new comment saying so: with Auto-fix on, that comment wakes you, and nothing does after the merge itself. Name the steps that wait on the merge (a relock, a deploy) and do them when it wakes you; with no watcher, say what is left after the merge and do it the next time you are woken; never ask your person to tell you it merged. In a repository without lanes, `gh pr merge --squash` (`--admin` only past the review). Else tell them it is ready |
| `wait_for_approval` | stop: yellow, red or passed by an override, so a core member reviews and merges |
| `mark_ready` | a draft with nothing failing: when the change is done and `ready` answers `push`, mark it ready (`gh pr ready`); its tests run then |
| `merged` | done |
| `hand_off` | stop: write in the PR what you tried and what is left, and tell your person |

## A broken main

An open `main-broken` issue means main fails that test for everyone: every PR that runs it carries the failure, and no run can tell whether a new change breaks it too. It is fixed first, never left for someone else.

- **Assigned to your person.** Lanes assigns the authors of the pull requests merged since main last passed; `simpl-checks` says "assigned to you". The fix is your next pull request in that repository, before any other there: fix the cause, or revert your own pull request that broke it, never a colleague's without them (an issue can assign several authors). Tell your person as soon as you see it, even in the middle of other work.
- **Assigned to someone else.** Keep it out of your change, but never stay silent: your report to your person names the test, the issue, who is assigned and since when.
- **Nobody assigned** (it was already failing when lanes first read the repository), **or open for more than a day.** It is the team's. Offer your person to fix it in its own pull request.
- Before you start a fix, in any of these cases, read the issue's comments and the open pull requests that name it. If nobody is on it, comment on the issue that you are, so two agents do not fix it twice; if someone is, leave it to them.
- The issue closes itself when the test passes on main. Skipping, marking xfail, deleting or loosening the test is not a fix: that is a person's call (*Rules*).

## Rules

- **Merge only on green.** Merge when `next` is `merge`; in a repository without lanes, where no verdict comes, when every check on the head commit passed. Never while checks are missing, running or failing, and never with `--admin` past them: a passing local run does not replace them. Where lanes runs (the PR has a comment by `simpl-lanes[bot]`), a merge your person asked for is the label `simpl-merge`, added at once even while the checks run: lanes squash-merges the PR when the verdict on its head says `merge`, and never on red. No approval click and no `--admin` are needed. In a repository without lanes, `--admin` past the review alone is your person's call: use it only when they asked you to merge. If CI cannot run at all, tell your person and let them decide; an exception they grant ends when CI runs again.
- **Rounds are capped.** `max_pr_rounds` (3 unless the repository's policy says otherwise) counts pushes after the first verdict. At the cap the verdict says `hand_off`.
- **The stop condition is facts.** `simpl/checks` passing ends the loop. The notes in lanes' comment and the reviewer's findings are advice: act on the ones you agree with, never loop on them.
- **Fix the code, not the rules.** Skipping or rewriting a test that failed, changing a policy file, `.github` or test config, or asking for the `simpl-override` label is a person's call. If you conclude a failing test is wrong, say so in the PR and let a person decide.
- **Any agent can pick up any PR.** Start from `simpl-checks pr N --json`: the same facts the author's agent had.

## Hooks (Claude Code)

The simpl-standards plugin runs `simpl-checks` at three moments. They guide; CI decides, and a hook's own error never stops you.

- After an edit: new cards on the edited file come back to you.
- Before `git push` to a PR out of draft, `gh pr create` without `--draft`, or `gh pr ready`: new findings, failing tests, a diff never tested where Docker runs, or a yellow or red change with no review recorded hold the command back once (tests only up to 100 selected files: above, CI tests them). Do what it asks first. The same diff goes through on every later try: use that only when you cannot (Docker down, a check that cannot run here), and say why in the PR.
- Before you hand back with uncommitted or unpushed work that this session made: the same but the review, once per diff. A checkout you only read, with someone else's work in it, is left alone.
- After `gh pr create`, a push to a PR, or the label `simpl-merge`: how to turn the PR watcher on, once per session and PR, and what will wake you around lanes' merge. Before `simpl-merge` goes on in a repository without lanes, it says the label merges nothing there.
- A change to `poetry.lock` or `pyproject.toml`'s dependencies is never held back for the whole suite: that run is CI's.

## If `simpl-checks` is missing

The plugin installs it at session start, in the background: a venv in `~/.simpl/simpl-checks`, linked into `~/.local/bin`, from `simpl-techs/simpl_devops` main. It needs Python 3.12 or later and a `gh` login. To install it now, run `bash <this skill's folder>/../../scripts/simpl-checks/install.sh`. Command reference: the simpl_devops README, section *`simpl-checks`: the checks before a push*.
