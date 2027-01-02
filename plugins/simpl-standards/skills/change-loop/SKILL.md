---
name: change-loop
description: The loop every code change goes through around its pull request at simpl — a plan block and `simpl-checks plan` before the code when the scope of the change calls for one (the agent decides), `simpl-checks ready` before every push, a review by a fresh agent for yellow and red changes (`simpl-checks review`), then the PR's verdict and its `next`, a capped number of rounds, hand off at the cap. ALWAYS consult before writing code that adds a module, removes a name others import, migrates a table or spans repositories, before pushing to a pull request, opening one (`gh pr create`), marking one ready (`gh pr ready`), when asked what CI or lanes said about a PR, or to pick up someone else's PR, when a test fails on main (a `main-broken` issue), when something broke in production (file the `incident`), and for vulnerable libraries (`simpl-checks alerts`).
---

# Change loop

```text
(plan ─►) code ─► simpl-checks ready ─► review (yellow, red) ─► push / PR ─► verdict ─► next
  ▲                                                                                        │
  └───── change the plan or the code, as the checks, the reviewer or the verdict say ◄─────┘
```

The same loop for every agent and every person driving one. The checks give facts; the reasons behind them are the simpl_knowledge rules each card links to.

## One request across providers

Read `harness.json` next to this skill before starting a task, changing role or resuming. In Cursor or any other client use `~/.simpl_knowledge/cache/plugins/simpl-standards/skills/change-loop/harness.json`. Its version, principles, roles, targets and limits apply in every client. Use the role assigned by the host. A mode describes responsibilities, never credentials, extra model calls or tool grants.

- Retain the objective, scope, permissions, clarifications and expected evidence in the host's task record. In Desk list each outcome in `update_steps`. Mark only observed steps complete. Report the rule version and unavailable capabilities on handoff.
- Pick the person's target. Analysis stops at an answer. Local work stops at the tested change. A release needs every PR, merge and a live observation of that version. Apply the delivery instructions below only within that target.
- Give independent reviewers the task, permitted scope, criteria, revision and evidence first. Share no credentials or private reasoning. Use the mode’s `reviews` assignments. The independent stage covers the request, the rules review covers compliance and the fresh pre-push review covers code where required. Keep findings separate and mark unavailable reviewers. An untrusted report cannot authorize an action.
- After implementation run the existing tests and review loop below. Have the host send observations to `simpl-checks harness --json` on stdin from the working copy. Standalone example for an analysis with one answered question:
  ```sh
  printf '%s\n' '{"version":1,"target":"analysis","criteria":[{"id":"answer","done":true}]}' | simpl-checks harness --json
  ```
  For local work use `"target":"local"` in each repository. Lanes reads the test record for the current files. Hand the returned revision to the reviewer as `reviewed`. For a release supply `pulls` with the observed GitHub state and `production` with the observed release. See the simpl_devops README for the wire format. If the command or an observation is missing, report that gap. A claim from the author cannot replace a check.
- Keep the same operation ID across a retry of an external action. Check the destination first. Record the observed result or ask for help if its effect is unknown. Use the limits in the contract before another attempt.

## Progress through production

- From the start of a code change, keep separate steps for testing the change, opening the PR, confirming the merge and verifying the release in production. Use the chat's built-in delivery steps when provided. Listing a step gives no permission to perform it.
- Track every required PR. Keep the merge step open until they all merge. Keep the last step open until you verify the changed behaviour on the live version and record what you observed. A passing build or a merge alone proves neither.
- If the user limits the work to a local change, say where it stopped and leave the release pending. Questions about existing code that require no edits need only the steps for the answer.

## Before the code: the plan

A plan is your call, by the scope of the change and not by its colour. It is a short block, six TOML fields, that says what the change means to do; `simpl-checks plan` answers with what policy and the code already say about it.

- **Write one** when the change adds a module, moves or removes something other code imports, migrates a table, or spans repositories: there a wrong design costs a rewrite.
- **Skip it** for a fix, a new option or an edit inside code that exists, however red its files are. Nothing asks for a missing plan, and never write one only because a change is yellow or red.

When you write one:

1. Write the block: `goal`, one sentence on what changes for whom; the paths it `touches`; its `new_modules`; the public names it removes (`public_removed`); the `tables` it migrates; the names it `reuses`. Each path or name starts with its repository's package (`simpl_core/services/example/`, `simpl_core.services.example.Name`), so one block can serve every pull request of a rollout.
2. On the change's branch, in the checkout where you will write the code (the block is kept for that branch there), run `simpl-checks plan --file -` with the block on stdin, in a quoted heredoc. It answers from policy and the code: where each new module sits in the layers, the import line for each name you reuse, who owns each table, who imports each name you remove, existing names that look like what you add, the tests the change selects, its colour and review, and the checks that will read it. It keeps the block for the branch.
3. Act on each plan card before you write code: move the migration to the table's owner, import from a lower layer, reuse the existing name, keep the old path of a removed one where `architecture-discipline` allows it (*No re-export shims*), or move the repositories that import it in the same rollout. Run it again. A card your person accepts stays, with the reason in the pull request.
4. Wrote code first? `simpl-checks plan --from-diff` drafts the block from the change. Write the goal and `reuses` yourself, check that the draft says what you meant, and pass the finished block to `simpl-checks plan --file -`: it replaces the draft.
5. Put the block in the pull request's description, whatever the change's colour (`simpl-checks plan --block` prints it): there lanes and whoever reviews or picks up the change read it.

The block is never given to the fresh reviewer: its brief stays the change alone.

## Before every push

- Run `simpl-checks ready` in the repository. It fetches the default branch and works on the working copy as it is, untracked files included: the checks CI runs that need no CI run, ruff on the lines you added (CI's `lint` job), the other open PRs when the diff adds a migration or changes `pyproject.toml`, and the tests the change selects.
- Run the tests through `simpl-checks tests` or `ready`, not pytest by hand: the hooks know only the runs it records. If its pytest cannot load the repository's packages, point it at the right one (`--pytest`, `SIMPL_CHECKS_PYTEST`).
- A run that ran nothing (no report, or none of the selected tests in it) makes `ready` answer `fix`: check the test command. The one exception is pytest's exit 5 when the repository's own pytest configuration deselects every selected test and none was expected: that is clean, with a note. CI fails a shard that expected tests but collected none.
- Push only when it answers `next: push` (exit 0). On `fix` (exit 1), fix what each card says and run it again. On `review` (exit 1), only the review below is missing. On exit 2 it could not run: say why, and push; the PR runs everything.
- Never push to find out what CI says about something `ready` can tell. A push costs a full CI run, a local check seconds.
- Tests that use the database fixture need Docker. Without it `ready` names them and leaves them to the PR. A failure with an open `main-broken` issue was there before your change: it does not hold your push, and *A broken main* below says who fixes it.
- Above 100 selected test files, or the whole suite, `ready` and `tests` run none and say so: the PR's CI runs them in parallel shards, faster than here (`--run-all` runs them here anyway). Push; the verdict tells you.
- As in CI, a test that fails is run once more. One that passes then is flaky: listed, never yours to fix, and it does not fail `ready` or the verdict.
- Go over the simpl_knowledge rules for the areas you touched and improve the change where it falls short. The comments and docstrings next to the code you changed are part of the change: update or delete each one.
- Draft PRs push freely: where CI skips drafts (simpl_core) they run no test, and the loop counts from the first push out of draft. Mark the PR ready (`gh pr ready`) once `ready` answers `push`.
- A change that needs a newer internal package (simpl-core, simpl-ia, simpl-orm, simpl-tracker, …) moves its pin first, `poetry update <package> --lock`, before the PR leaves draft: a lock change tests the whole suite, in CI, and moving it after the first run tests it twice. Locally `ready` and the hooks leave that run to CI and run only what the rest of the change selects. `ready`'s `pin-behind` card says when an import you added is missing at the locked commit, and a note says what each moved pin brings: its pull requests and the migrations to apply in production before the change deploys. Write those migrations in the PR body.
- `poetry.lock` conflicts with main because both sides moved a pin: merge main. Where the repository's `.gitattributes` names the `simpl-lock` driver (simpl_core), `ready` has registered it and the merge keeps the newer pin; at the merge, lanes does the same for a `simpl-merge` PR. A conflict it leaves (both sides changed `pyproject.toml`'s dependencies) is yours: `poetry lock`.
- Resolve a version conflict in `pyproject.toml` inside the conflict hunk, never with `git checkout --ours` or `--theirs` on the file: that also drops the other side's dependency changes, and the image build then stops on a `poetry.lock` that no longer matches. Before you commit the merge, check that `git diff origin/main -- pyproject.toml` shows only your own changes.
- Out of draft, CI may run only the tests your change reaches (simpl_core), the same selection `simpl-checks tests` runs; `main` runs everything after the merge.

## Review before the push

A change lanes' rules colour yellow or red (server code, logic, data, money, sends, access, configuration; `ready` shows the colour) is read by an agent that did not write it before it leaves your machine. `ready` answers `review` until a round is recorded. A green change (page look, copy, docs, tests, a version bump) needs none, nor does a change in a repository with no lane rules (`ready` shows it no colour). A file added after a round, or a branch name used again after its change merged, asks for a new round. Once a round is recorded, a change that only moves the version line of `package.json`, `package-lock.json` or a `.claude-plugin` manifest (`plugin.json`, `marketplace.json`) asks for none.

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

Where no fresh agent can run (a tool with no subagents), `simpl-checks review --skip "<why>"` records that, and the summary says so. Merging main into the branch keeps its rounds, except for a yellow or red file of the change that main changed too: that one asks for a new round.

While you work: `simpl-checks file PATH` after an edit, `simpl-checks diff` for the whole change, `simpl-checks tests --list` for what the change selects and why, `simpl-checks tests` to run them. Every command takes `--json`.

## After the push: the verdict

In SimpL Desk the host already reports GitHub events. Skip the watcher and background wait instructions below there. In the Claude app, **turn the PR watcher on yourself**, right after `gh pr create` or your first push to a PR you drive. Never ask your person to click it on:

1. Read the PR with the app's PR status tool (`get_status`). If it lists another PR, bind this one (`bind_pr` with its URL).
2. Turning Auto-fix on works only when the PR's repository is one of the session's folders. A session started in a workspace folder above the repositories, or in a worktree elsewhere, is not. Add the repository's checkout first: `request_directory` with its absolute path. Inside a workspace your person trusts, nobody is asked.
3. `set_monitor` with `auto_fix: true` and the PR's URL. It works only on a PR your person's `gh` account opened. `get_status` may still say the PR is not counted as this session's work, so Auto-fix can't be enabled; that is its cache from before step 2. Call `set_monitor` anyway.

**Then start the wait, before you end the turn.** Auto-fix stops watching a PR once it merged, and where lanes does not run (no lanes comment on the PR) nothing comes when the checks pass: nothing would wake you for the steps after the merge. So start the `simpl-checks wait` the post-push hook gives you, `simpl-checks wait <n> --path <a checkout of the repository> --session <this session>`, as a background command (Claude Code: Bash with `run_in_background: true`). It reads the PR every minute and ends when you have something to do: it merged (with the merge commit), closed, its verdict needs you, a conflict stayed, or, where lanes does not run, every check finished. Its end wakes you with what happened. One wait per PR and session, whichever worktree started it: a second ends at once and names the first, and the hook says after each push whether yours runs. When it ended and you pushed again, start it again. Where `simpl-checks wait` is unknown (installed before simpl_devops 0.1.38), run the install script once (*If `simpl-checks` is missing*, below).

Never ask your person to wake you, or to tell you when the checks finish or the PR merged: they are not your CI watcher. Say what you do once it settles (the merge, a relock, a deploy) and end your turn. Where you can run no background command (another tool), say what is left and do it the next time you are woken. When the wait ends, do what it says (it prints any next wait to start, with your session); when anything else wakes you, read `simpl-checks pr` first.

Lanes writes one verdict per head commit: the status `simpl/checks` and one comment on the PR. Read it with `simpl-checks pr [N] --json` (your own `gh` login), and do what `next` says:

| `next` | Do |
|---|---|
| `fix` | fix locally until `ready` answers `push`, then push. A flaky test (failed, then passed when run again) never makes it `fix`: don't push again for one. `pr` says it before the verdict when a checks job other than the tests already failed (lint, findings): fix it now, while the tests still run; the push replaces the running checks |
| `wait_for_checks` | end your turn; never poll in the foreground or with sleeps. Before you end it, check both wakers: Auto-fix (`get_status`; when off, turn it on as above) wakes you on a failed check, a merge conflict or a review comment, and the background `simpl-checks wait` (above; start it unless one runs) on everything else, the merge included. If the PR has no checks run at all, check `gh pr view --json mergeable`: on `CONFLICTING` GitHub starts none, so merge the base branch, resolve, run `ready`, push |
| `merge` | clean. On a PR you opened: add the label `simpl-merge` (`gh pr edit <n> --add-label simpl-merge`) to a green or yellow one, and to a red one once your person said yes; lanes merges it. With no label it may be held on purpose: read its description first, and leave a PR someone else opened to them (*Who says merge*, below). Only the background `simpl-checks wait` wakes you after the merge (Auto-fix stops watching a merged PR): start it unless one runs, name the steps that wait on the merge (a relock, a deploy), and do them when it ends with `merged`. Never ask your person to tell you it merged. In a repository without lanes, `gh pr merge --squash` when they asked you to merge (`--admin` only past the review). When the merge is theirs, tell them it is ready, and when steps wait on their merge, start the `simpl-checks wait … --merged` command the ended wait printed, in the background: it ends when they merge or close it (up to three days, then it prints how to go on) |
| `wait_for_approval` | stop: yellow, red or passed by an override, so a core member reviews and merges. When steps wait on that merge, start the `simpl-checks wait … --merged` command the ended wait printed, in the background: it ends when they merge or close it (up to three days, then it prints how to go on) |
| `mark_ready` | a draft with nothing failing: when the change is done and `ready` answers `push`, mark it ready (`gh pr ready`); its tests run then |
| `merged` | do now what waited on the merge (a relock, a deploy) and tell your person what you did; with nothing waiting, done |
| `hand_off` | stop: write in the PR what you tried and what is left, and tell your person. CI still runs on every push, and nothing blocks a merge: a person takes it from there |

## Who says merge

The colour does (`ready` shows it before the push, lanes' comment after it). This is for a developer's PR. A contributor's needs no label: green merges on its own, yellow and red wait for a core member.

- **Green or yellow: you do.** Open the PR with the label (`gh pr create … --label simpl-merge`) and lanes merges it once its checks pass. Do not ask first, and do not end your turn on "shall I merge?".
- **Red: your person does.** Red means the merge itself can do harm the next PR does not undo: customers' money, messages to leads or customers, who can log in or see what, data removed or rewritten, what gets built, tested and merged. Ask once, before you add the label: say in one sentence what happens to whom when it merges. Nothing else stops it: lanes merges any labelled PR whose checks pass, red ones too. So never label a red PR while you wait for the answer, and if a push will turn a labelled one red (`ready` shows the colour first), take the label off before you push (`gh pr edit <n> --remove-label simpl-merge`), then ask.
- **Hold the label back, whatever the colour,** while something must happen before the merge: a migration the code needs that production does not have yet (a merge to simpl_api or simpl_ops deploys the code at once), another PR that goes first, a question your person has not answered. Write what it waits for in the PR's description, so nobody else labels it, and add it when that is done.
- **Keep the PR a draft while its code reads a column production does not have yet.** A rollout order in the description does not stop a person from merging, and in simpl_api the merge deploys at once: every request that reads the column then fails. Hand over the migration first, see the column in production's `information_schema.columns`, then run `gh pr ready`.
- **Your person's word comes first.** They asked to see it, to keep it open, or for local work only: no label.
- **After the merge** the change is live wherever a merge deploys (simpl_api, simpl_ops, simpl_sales, simpl_dashboard). Watch the deploy, check the changed behaviour there, and tell your person what merged and what you saw. Nobody else is looking.
- **Before you blame a release for errors in Supabase's `postgres_logs`, group them by `parsed.user_name` and `parsed.application_name`.** The log mixes all clients of the database. `supabase_read_only_user` under `mgmt-api` is queries run by hand, `pg_cron` is scheduled jobs, `simpl-api-<revision>/…` is simpl_api. In one check after a release, 89 of 143 errors came from the read-only user.

## A broken main

An open `main-broken` issue means main fails that test for everyone: every PR that runs it carries the failure, and no run can tell whether a new change breaks it too. It is fixed first, never left for someone else.

- **Assigned to your person.** Lanes assigns the authors of the pull requests merged since main last passed; `simpl-checks` says "assigned to you". The fix is your next pull request in that repository, before any other there: fix the cause, or revert your own pull request that broke it, never a colleague's without them (an issue can assign several authors). Tell your person as soon as you see it, even in the middle of other work.
- **Assigned to someone else.** Keep it out of your change, but never stay silent: your report to your person names the test, the issue, who is assigned and since when.
- **Nobody assigned** (it was already failing when lanes first read the repository), **or open for more than a day.** It is the team's. Offer your person to fix it in its own pull request.
- Before you start a fix, in any of these cases, read the issue's comments and the open pull requests that name it. If nobody is on it, comment on the issue that you are, so two agents do not fix it twice; if someone is, leave it to them.
- The issue closes itself when the test passes on main. Skipping, marking xfail, deleting or loosening the test is not a fix: that is a person's call (*Rules*).

## A break in production

When what you fix, or find, already reached users, file it: an issue labelled `incident` in the repository whose change caused it. It is the only record of what the checks let through; `simpl-checks report` lists them, and a check that would have caught several is worth building.

- **What counts:** users, leads or customers met it (an error, a message not sent or sent wrong, a page that failed, a job that did nothing for days). A failing test, a bug nobody met yet or a slow query does not.
- **When:** as soon as you know it, before the cause is found; add the cause later. Do it yourself, without asking, and tell your person. Search every repository first (`gh search issues --owner simpl-techs --label incident --sort created`): one issue per break, wherever it shows.
- **Where, while the cause is unknown:** the repository that shows the break. Once you know the cause is another repository's change, move the issue there (`gh issue transfer <n> simpl-techs/<repo> -R simpl-techs/<where it is>`), never file a second one. A transfer drops the label without an error where the repository has none: create it there first (below).
- **What it says:** the title is what users saw. The body has the pull request that caused it, as its link (`Caused by <link>`; "cause not in our code" for a provider's outage), from when to when, how many, how it was found, and what fixed it. Give numbers you read, not guesses, and never a customer's or a lead's name, email or message: every collaborator reads issues. simpl_knowledge is public: never file one there about another repository.

  ```bash
  gh issue create -R simpl-techs/<repo> --label incident --title "<what users saw>" --body "Caused by <PR link>. <from when to when, how many, how it was found>."
  ```

  "label not found": create it, `gh label create incident -R simpl-techs/<repo> -c D93F0B -d "A production incident: what users saw, and the PR that caused it"`, and file again. Without the label no report counts it.
- **It closes when the fix is live, not at a merge that deploys nothing.** In simpl_api, simpl_ops, simpl_sales and simpl_dashboard, which deploy at the merge, write `Closes <owner>/<repo>#N` in the fix's pull request. Elsewhere write `Refs <owner>/<repo>#N`, and close it yourself once you saw the fix live, with a line saying what fixed it. The same without a pull request (a setting, a provider).
- A security hole or an exposed key is never an issue: tell your person, and stop there.

## Library alerts

GitHub lists the vulnerable libraries of each repository. Nobody works through that list, so the fixes travel with your work. `simpl-checks alerts` says which ones one command fixes here, which are worth one try, which range of ours holds the rest, and whether a pull request already takes them.

- **Your change moves `poetry.lock` or `package-lock.json` anyway:** take the fixes along. `ready` prints the command. The whole suite runs for that change in any case, so do it before the pull request leaves draft. The one exception is a change of `simpl-*` pins alone that a deploy waits for: the fixes make it yellow, so they go in their own pull request.
- **It does not:** once your pull request is open and its checks run, the hook says when critical or high alerts wait. Take them in a pull request of their own, from a branch `chore/library-alerts`, never mixed into a feature. Skip it when your person waits for something urgent, or when you work for a contributor. Once per session is enough.
- **Then as any change:** `simpl-checks ready`, the review, the push. A lock file that only moves libraries it already had is yellow, so you merge it once the checks pass (*Who says merge*). Run the command with the Poetry version `alerts` names. It also moves the `simpl-*` pins: `ready` says what they bring, migrations included.
- **A test fails on a moved library, or the command leaves one where it was:** leave that library out, say which and why in the pull request, and keep the rest. You are offered each library once a week at most.
- **A package the lock never had comes in with them:** a newer release can ask for one, and `ready` then shows the lock file red. Take that library, or the whole try, out again and keep the rest, so the other fixes do not wait for a yes. When it fixes a critical or high alert, put it in a pull request of its own and ask your person.
- **Worth one try:** somebody else's package pins the vulnerable one. Run the command `alerts` prints, which moves both, then `alerts` again. What is still listed did not move: leave it, and put the lock back as it was if nothing did.
- **Held by a range of ours:** `alerts` names the manifest or the `simpl-*` package and its range. Raising it is red: offer it to your person, do not start it alone.
- Open no issue about an alert: the list is already in GitHub. In simpl_knowledge, which is public, never write which library or repository has one.

## Rules

- **Merge only on green.** Merge when `next` is `merge`; in a repository without lanes, where no verdict comes, when every check on the head commit passed. Never while checks are missing, running or failing, and never with `--admin` past them: a passing local run does not replace them. Where lanes runs (the PR has a comment by `simpl-lanes[bot]`), a merge is the label `simpl-merge`, added at once even while the checks run (*Who says merge*): lanes squash-merges the PR when the verdict on its head says `merge`, and never with a check failing. It does not look at the colour. No approval click and no `--admin` are needed. In a repository without lanes, `--admin` past the review alone is your person's call: use it only when they asked you to merge. If CI cannot run at all, tell your person and let them decide; an exception they grant ends when CI runs again.
- **A job that failed in seconds with no log may never have started.** When the log request answers `BlobNotFound`, read ANNOTATIONS in `gh run view <id>` before you change code or push again. If it says "The job was not started because" of payments or the spending limit, the cause is not in your change: tell your person, who can get it cleared.
- **Rounds are capped.** A round is a push that answers a failure: the verdict before it said `fix` or `hand_off`, or a job of the running checks had already failed. Any other push costs nothing, whatever it carries (merging main, a version bump, new code): one after a clean verdict (`merge`, `wait_for_approval`), or while the checks still run with nothing failed. `max_pr_rounds` (3 unless the repository's policy says otherwise) counts the rounds; a failing verdict with none left says `hand_off`.
- **The stop condition is facts.** `simpl/checks` passing ends the loop. The notes in lanes' comment and the reviewer's findings are advice: act on the ones you agree with, never loop on them.
- **Plan changes are shown, not blocked.** `ready`, `diff` and the verdict list what the change does that its plan block does not name. A deviation means the design moved: change the code, or update the block with `simpl-checks plan --file -` and, once the pull request is open, in its description too (lanes reads it at the next push or label). Never loop on deviations: they are advice, like the notes.
- **Fix the code, not the rules.** Skipping or rewriting a test that failed, changing a policy file, `.github` or test config, or asking for the `simpl-override` label is a person's call. If you conclude a failing test is wrong, say so in the PR and let a person decide.
- **Picking up an existing PR.** Read `simpl-checks pr N --json` for the same facts the author's agent had. Follow `git-workflow` for the user's choice before reusing it for a new task.

## Hooks (Claude Code)

The simpl-standards plugin runs `simpl-checks` at three moments. They guide; CI decides, and a hook's own error never stops you.

- After an edit: new cards on the edited file come back to you.
- Before `git push` to a PR out of draft, `gh pr create` without `--draft`, or `gh pr ready`: new findings, failing tests, a diff never tested where Docker runs, or a yellow or red change with no review recorded hold the command back once (tests only up to 100 selected files: above, CI tests them). Do what it asks first. The same diff goes through on every later try: use that only when you cannot (Docker down, a check that cannot run here), and say why in the PR.
- Before you hand back with uncommitted or unpushed work that this session made: the same but the review, once per diff. A checkout you only read, with someone else's work in it, is left alone.
- After `gh pr create`, a push to a PR, or the label `simpl-merge`: how to turn the PR watcher on, once per session and PR, and, out of draft, the `simpl-checks wait` to start in the background, or that one already runs. Before `simpl-merge` goes on in a repository without lanes, it says the label merges nothing there.
- A change to `poetry.lock` or `pyproject.toml`'s dependencies is never held back for the whole suite: that run is CI's.

## Hooks in Cursor, Codex and Antigravity

`team-bootstrap.sh` registers the same checks there, through simpl_knowledge's `scripts/shared-hooks/simpl-checks.js`. Best effort, as above; what follows takes `simpl-checks` 0.1.60 or later, which `team-bootstrap.sh` installs.

- **Codex** (`~/.codex/hooks.json`, kept by every refresh): after `apply_patch` (one check for all the files of the patch), before a Bash command, after a push, and when you stop, as in Claude Code. Codex runs a new or changed hook only once your person trusts it in `/hooks`. With hooks also declared inline under `[hooks]` in `~/.codex/config.toml`, Codex warns at startup that one layer has both: move those hooks to `hooks.json`, or add ours to `config.toml` by hand.
- **Cursor** (`~/.cursor/hooks.json`): before a shell command, as in Claude Code; after a push (`postToolUse` on Shell), only if Cursor passes that hook's answer to you; when the agent loop ends, the cards come back as a follow-up message marked as simpl-checks output, only for a change made since the conversation started (a `sessionStart` hook records it; a conversation begun before the hooks were installed gets no check). It checks the first workspace folder only: the other folders of a multi-root workspace go unchecked, and with Cursor opened on a parent folder that is not a git repository it does not run. No hook after an edit: Cursor did not pass that hook's answer to the agent (up to 3.7), so run `simpl-checks file PATH` yourself. Its terminal agent reads other hook files and gets none of these.
- **Antigravity** (`~/.gemini/config/plugins/simpl-knowledge/hooks.json`, kept by every refresh): before `run_command` (`pre-push`, omitted on `agy < 1.5.30`), after file edits and pushes (`PostToolUse` stashes findings into the conversation's scratch folder and `PreInvocation` `flush-pending` injects them once via `injectSteps`, since Antigravity `PostToolUse` only supports `overwriteResult`), and on `Stop` (dated from `created_at` in `transcriptPath`). `pre-push`, `post-edit`, `flush-pending`, and `stop` work on `simpl-checks` 0.1.60+; `post-bash` sends `_harness: "antigravity"`, which returns the background-wait hint once `simpl_devops` registers `antigravity` in `HARNESSES` (until then `simpl-checks` prints its fallback hint). Antigravity has no Claude app PR watcher, but its background `run_command` tasks wake the agent when they finish, so start `simpl-checks wait` in the background yourself after a push; `invoke_subagent` gives a fresh agent for `simpl-checks review`.
- **After a push** in Cursor and Codex, the hint says what Claude Code's cannot apply there: no PR watcher and no background `simpl-checks wait` wakes their agent when the checks end. So tell your person what is left; when they come back, read `simpl-checks pr` first. Never poll.

## If `simpl-checks` is missing

The shared Knowledge refresh checks Lanes in the background in Desk and at session start in Claude Code, Codex, Cursor and Antigravity. It checks DevOps main again after 15 minutes, even when the rules did not change. It uses Python 3.12 or 3.13 and GitHub access to `simpl-techs/simpl_devops`. The venv is in `~/.simpl/simpl-checks`, linked into `~/.local/bin`. Check `~/.simpl/simpl-checks-install.log` if an update fails. To install it now, run `bash ~/.simpl_knowledge/cache/plugins/simpl-standards/scripts/simpl-checks/install.sh`. Command reference: the simpl_devops README, section *`simpl-checks`: the checks before a push*.
