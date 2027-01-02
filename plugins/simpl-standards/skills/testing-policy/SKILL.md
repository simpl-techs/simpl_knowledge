---
name: testing-policy
description: Our testing philosophy, coverage targets, and conventions for writing tests. Use whenever adding, modifying, or reviewing tests; when generating tests from a spec; or when the user asks "how do we test X here". ALWAYS consult before writing tests, even simple unit tests, so test names, structure, and assertions match our patterns.
---

# Testing Policy

## Pyramid

- **Unit** (60% of tests): pure logic, no I/O, fast (<50ms each). Prefer these.
- **Integration** (30%): exercises one subsystem (DB, HTTP, etc.) in isolation.
- **End-to-end** (10%): only for critical user flows (auth, payment). Expensive.

## Naming

- Python: `test_<unit_under_test>_<condition>_<expected_outcome>`, e.g. `test_batch_events_when_queue_full_flushes_immediately`. Never `test_1` or `test_batching`.
- TypeScript: describe/it, e.g. `describe("batchEvents", () => { it("flushes immediately when queue is full", ...) })`.

## Structure: Arrange-Act-Assert

Every test has three visible sections, separated by blank lines.

```python
def test_batch_events_flushes_at_limit():
    # Arrange
    tracker = Tracker(batch_size=3)

    # Act
    for i in range(3):
        tracker.track("click", {"i": i})

    # Assert
    assert tracker.flushed_count == 1
```

## Fixtures and coverage

- Shared fixtures go in `conftest.py` (Python) or `__tests__/setup.ts` (TS). A fixture used by only one test file stays in that file.
- No global state between tests, ever: use fixtures with proper teardown.
- Coverage target: 80% line coverage on new code, 100% on security-sensitive modules (`auth/`, `crypto/`, `billing/`). Coverage is not a goal in itself: meaningful assertions matter more than line count.

## Mocking (all levels)

- Mock the outside world, not the inside: external APIs (LLMs, third-party HTTP, payment providers), faked at their port, plus time (`freezegun`), randomness and the filesystem.
- Never mock your own domain logic or services, the database, the ORM, Pydantic models or simple data classes.
- Use a real database, not a mocked session: an ephemeral Postgres (test container or equivalent) with the real schema, real migrations and real RLS, triggers and views applied.
- When mocking is genuinely needed, patch the seam the consumer actually uses (a provider property, a port), not a deep private function.
- Needing 5+ mocks to test one function means the function is doing too much.
- A test that asserts the value it told a mock to return tests nothing: tautological assertions are pure cost.

## Deterministic tests

- Control time with the `clock` fixture where available or `simpl_core.testing.FakeClock`. Advance it to test deadlines.
- Run the tests of a rule that reads opening hours or weekdays at several moments of a week, a night and a weekend included. Move Python's clock and Postgres `now()` together, or the two disagree. A test written by day can fail every evening: one in simpl_core passed at 14:23 and failed at 20:23 with the same code.
- Wait for a specific event or use `simpl_core.testing.wait_until` with an async check. A timeout bounds the wait. Avoid fixed sleeps and elapsed-time assertions.
- When order is unspecified, compare sorted results or use a multiset to preserve duplicates. Parallel reads can finish in either order.
- Rows made under a frozen clock, or in one transaction (`now()`), share the same time, and Postgres returns tied rows in any order. Never rely on time alone for their order: give each row its own time, or compare them sorted. When production needs the order, add a tie-breaker to the query. simpl_core's pytest setting `tied_rows_reversed` (off by default) makes most such tests fail every time, but it misses some queries, such as SQL written as text or a UNION, so a passing test is no proof.
- Assert query results. Reserve Postgres plan assertions for dedicated tests with controlled data and statistics.
- Restore shared rows, schema and roles in fixture teardown. Run migration tests on a disposable database copy.
- When a time limit cuts off a local run started through a wrapper script, look for the process it left before you reuse its database: `ps -eo pid,ppid,etime,command | grep <script>`. The limit kills the wrapper only; its Python child lives on with parent 1 and writes into the recreated database, so the next run's results are false. Kill it, then recreate the database.
- Use fixed IDs in text assertions and seed random input generators so failures reproduce.

## Test discipline (unit, integration and end-to-end)

- A test that does not turn red on a business-logic change defends nothing. If it only fails when its own scaffolding changes, delete it.
- End-to-end paths are the default integration shape: drive the system through its real seams (HTTP handler → service → repository → DB) and assert observable state.
- Assert on state, not on call counts: prefer "row X is now in state Y" over "method Z was called twice". Call-count assertions break under harmless refactors.
- Test commands and queries separately. Query tests assert returned shape and filtering; command tests assert state transitions, idempotency under retry and concurrent-claim safety. The command/query model is in `architecture-discipline`, the retry and claim semantics in `state-and-persistence`.
- Tests import as code does (`architecture-discipline` → *Imports across components*): a test may import its own component's modules, and reaches other components through their public names. When code moves, update the tests' imports; never add a shim to keep them green.
- Delete tests pointing at removed modules: a failing import is signal, not noise.
- A test lives in its component's folder, integration tests too, and moves when the code moves. In simpl_core that is `tests/<component>/` (`tests/services/outreach/`, `tests/models/`) of the highest-layer component it imports. `simpl_core.testing` and `simpl_core.__main__` are tools and place no test (`helpers` in simpl_devops `policy/simpl_core.toml`). A flow across several components of that layer goes in `tests/flows/` or in the folder of one of them. Elsewhere `tests/` mirrors `src/`. The `test-placement` check flags a new or moved test in the wrong folder.

## Fixture data

Also in `data-flow-discipline` → *Test and fixture data discipline*.

- Real production data is confined to replay tests whose explicit purpose is to reproduce a historical production trace. Real names, identifiers, contact details and UUIDs never appear in prompts, unit tests or shared fixtures.
- Generic example data is obviously fake: use values that cannot be mistaken for real ones (e.g. `example.com` domains, zero-padded numbers, all-zero UUIDs). Anonymized-real values are worse than obviously-fake ones because they pass eyeballing and hide PII leaks.

## What CI runs

- Every push to `main` runs the whole suite: the backstop.
- A PR runs the whole suite, or, where the repo's `checks.yml` says `tests: selected` (simpl_core), only the test files its change reaches: through imports, tables, data files, conftests, a lock file (everything). A draft there runs no test until it is marked ready.
- A test the selection wrongly leaves out shows when `main`'s full run fails after the merge, as a `main-broken` issue. When a test depends on something its imports cannot show, declare it as a selection override in the repo's simpl_devops policy (`[[selection.overrides]]`).
- A test the run was given that is not in its report did not pass: lanes lists each one (card `tests-not-run`): an import that failed without a report, a `-k` or `--ignore` left in, a worker that crashed. Tests marked `live` never run in a PR, and tests the repository's own pytest `-m` deselects are not expected.
- A shard that expected tests but collected none fails. pytest's exit 5 passes only when the repository's pytest configuration deselects every test of the shard's files. Locally, `ready` answers `fix` for a run that ran nothing (`change-loop`).
- Locally, run `simpl-checks tests`: the same selection, each file with its reason (`change-loop`). A failure with an open `main-broken` issue was there before your change; who fixes it, and when: `change-loop` (*A broken main*).

## For agents

- Before writing a new test, read 2-3 existing tests in the same repo and match their style.
- Never delete or `@pytest.mark.skip` a failing test without asking the human: it may be catching a real regression. Exception: tests of removed modules, which you delete (see above).
- When the human asks "write a test for X", write ONE focused test first, show it, then offer to add more.
