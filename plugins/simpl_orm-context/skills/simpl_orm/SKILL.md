---
name: simpl_orm
description: |
  Use this skill whenever the user asks about PostgreSQL/Supabase database access, SQLModel models, async repositories, database sessions, pagination, RLS context, or code that imports `simpl_orm`. ALWAYS consult before writing new database access patterns in simpl Python repos.
---

# simpl_orm integration guide

> **Maintained by**: the `simpl_orm` repo, auto-synced to simpl_knowledge.
> **Source of truth**: `simpl-techs/simpl_orm/.agent/SKILL.md`

## What this library is

`simpl_orm` is the shared async ORM layer for simpl PostgreSQL/Supabase projects. It combines SQLModel, SQLAlchemy 2.0 asyncio, asyncpg, repository factories, pagination, and RLS user context helpers.

## Installation

```bash
poetry add "simpl-orm @ git+https://github.com/simpl-techs/simpl_orm.git@main"
```

## Basic usage

```python
from sqlmodel import Field
from simpl_orm import BaseModel, DatabaseManager

class User(BaseModel, table=True):
    __tablename__ = "users"
    __table_args__ = {"schema": "public"}
    email: str = Field(unique=True)
    name: str

async def main() -> None:
    db = DatabaseManager()
    await db.initialize()
    factory = db.setup_factory(require_schema=True, allow_public_schema=True)
    factory.register(User)
    async with db.session_scope() as session:
        users = db.repository(User, session)
        await users.create({"email": "test@example.com", "name": "Test"})
    await db.shutdown()
```

## Choosing a driver

`DatabaseManager` talks to Postgres through two independent drivers, and they cannot share connections. In direct mode the default therefore opens two pools — an asyncpg one and a SQLAlchemy one.

Set `driver` when your process only uses one of them, and the other pool is never opened:

```python
from simpl_orm.config.settings import DatabaseSettings
from simpl_orm import DatabaseManager

# ORM-only service: session_scope()/repositories, no raw queries.
db = DatabaseManager(settings=DatabaseSettings(driver="sqlalchemy"))
```

| `driver` | What you can call |
| --- | --- |
| `both` (default) | everything |
| `sqlalchemy` | `session_scope()`, `get_session()`, repositories, `create_tables()`/`drop_tables()` |
| `asyncpg` | `acquire()`, `transaction()`, `execute()`, `fetch()`/`fetchrow()`/`fetchval()`, `executemany()` |

Calling a surface your driver does not provide raises `DriverNotEnabledError` (a subclass of `simpl_orm.exceptions.ConnectionError`) with a message naming the setting to change. `driver` is independent of `connection_mode`: pooler modes still never open a local pool, whichever driver you pick.

## Sizing the pool

Direct mode is the only mode that pools locally; the pooler modes hand a
connection per scope to Supavisor and ignore every dial below.

| Setting | Default | Applies to |
| --- | --- | --- |
| `pool_min_size` | 10 | asyncpg only — connections kept warm |
| `pool_max_size` | 20 | both — the ceiling, and what SQLAlchemy retains unless `sqlalchemy_pool_size` is set |
| `sqlalchemy_pool_size` | unset | SQLAlchemy only — its own ceiling; unset means `pool_max_size` |
| `pool_timeout` | 30.0 | both — seconds a checkout waits for a free connection |
| `pool_max_inactive_time` | 60.0 | both — seconds a connection may go unused before it closes; `0` never closes one |
| `pool_hold_warning_time` | 60.0 | both, every mode — seconds a connection may stay lent before a WARNING names its holder; unset turns it off |
| `connection_label` | unset | both, every mode — this manager's name in `application_name` (below) |

`pool_min_size` reaches asyncpg alone, because a SQLAlchemy `QueuePool` has no
floor to set: it opens connections lazily. The engine is sized from
`pool_max_size` with no overflow, so it never re-opens a connection it could
have kept.

Since 0.2.9 both pools give back what they stop using. Each lends the
connection returned last first, so a process that needed 20 connections in a
burst and needs 2 now keeps using the same 2, and the other 18 close after
`pool_max_inactive_time`. asyncpg always did this, down to `pool_min_size`;
the engine kept every connection it had opened until the process exited, which
on 2026-12-15 left about 300 of the database's 377 slots open with no query
running (ENG-1528). The engine keeps no floor: a process idle for longer than
`pool_max_inactive_time` pays one connect on its next query.

Since 0.2.11 that is 60 s (it was 300 s). A connection unused for a minute is
one its process no longer needs, and every one kept costs the database a
backend with its own memory and its own page table for `shared_buffers`. A
process that sets `pool_max_inactive_time` or `POOL_MAX_INACTIVE_TIME` itself
keeps its own value.

A process that uses one surface far more than the other can still set
`sqlalchemy_pool_size` below `pool_max_size` to cap the engine's burst.
simpl-ops runs `pool_max_size=32` with `sqlalchemy_pool_size=8` (ENG-1148).

Lower `pool_timeout` when the caller has a deadline of its own — a lease to
renew, a request to answer. A checkout that waits past that deadline has
already lost the work it was waiting for, and queueing longer only deepens the
contention it is queued behind. On the SQLAlchemy side it raises
`sqlalchemy.exc.TimeoutError`, which `session_scope()` re-raises wrapped in
`TransactionError` (reachable through `__cause__`); on the asyncpg side
`acquire()` raises `simpl_orm.exceptions.PoolTimeoutError`, with asyncpg's
`TimeoutError` as its `__cause__`. Before 0.2.3 an asyncpg checkout waited
with no limit. Treat it as backpressure and shed the work: it is a statement
about concurrency, not a transient fault, so retrying it in place adds load to
a pool that is already full.

## Finding who holds a connection

A direct-mode connection says whose it is in `pg_stat_activity.application_name`:
`<runtime>/<pool>`, or `<runtime>/<connection_label>/<pool>`. `<pool>` is `orm`
for the engine and `raw` for `acquire()`. `<runtime>` is read from the
environment: `prefect:<flow run id>` in a Prefect flow run, the revision
(`K_REVISION`, `CLOUD_RUN_REVISION`) in a Cloud Run service or worker pool,
`<execution>#<task index>` in a Cloud Run job, else `<host>:<program>`.
Postgres keeps 63 bytes, so a long runtime name is cut, never the label or pool.
Set `connection_label` when one process runs two managers, such as a worker's
work pool and its heartbeat pool.

Only direct mode shows the name. Supabase's pooler (Supavisor) drops
`application_name` in session and transaction mode, so a pooler-mode
connection reaches `pg_stat_activity` without it. The manager still sends
it, and the hold warning below still names its holder in the service's log.

```sql
select application_name, state, count(*),
       max(now() - state_change) as longest_in_state
from pg_stat_activity
where backend_type = 'client backend'
group by 1, 2 order by 3 desc;
```

A connection lent out longer than `pool_hold_warning_time` logs one WARNING:

```
Connection simpl-api-01680-abc/orm (backend pid 41234) lent 75s ago and not given back:
task Task-812 at simpl_api/services/brief.py:120 in draft < simpl_api/api/v1/brief.py:44 in post
```

The pid joins `pg_stat_activity.pid`; the lines are the holding task's own
code, innermost first, where it is waiting now. A transaction held open across
a model or HTTP call shows up here as the line of that call.

## Query timeouts

| Setting | Default | Applies to |
| --- | --- | --- |
| `command_timeout` | 60.0 | asyncpg only — `acquire()`, `execute()`, `fetch*()` |
| `sqlalchemy_command_timeout` | unset | SQLAlchemy only — every `session_scope()` and repository query |

SQLAlchemy sessions have no client-side query timeout unless you set
`sqlalchemy_command_timeout`. The server's `statement_timeout` ends a slow
query, but not a reply lost on the way back, and asyncpg turns on no keepalive
for its own socket, so such an await never ends. Set it in long-running workers
that must not hang (queue loops, schedulers), above the role's
`statement_timeout`, so a merely slow query still ends with the server's error
and its SQLSTATE. It raises the builtin `TimeoutError`, which SQLAlchemy does
not translate, so `session_scope()` re-raises it untouched after the rollback
rather than as `TransactionError`.

## Rules and conventions

- Use async sessions and repositories. Do not introduce sync SQLAlchemy patterns in async services.
- Set `driver` to the single API surface your process uses; leave it at `both` only when you genuinely call both.
- Define explicit schemas with `__table_args__` unless the model is intentionally public schema.
- Use `set_rls_user_context` when queries must run under a Supabase/RLS user context.
- Use `paginate`/`Page` for reusable pagination contracts.

## Common pitfalls

- Do not create one `DatabaseManager` per request. Initialize once and reuse per process.
- A failed `initialize()` raises `ConnectionError`, closes what it opened and leaves the manager uninitialized (since 0.2.10), so retrying it on the same manager builds everything again, the pool watch included. Before 0.2.10 a start whose health check failed stayed marked initialized: the retry returned at once and the process ran with no pool watch.
- Do not bypass repository/session boundaries with ad hoc connection handling in consumers.
- Do not change base model behavior without checking all repos that define SQLModel entities.

## Testing

```bash
conda activate simpl_orm
poetry install
poetry run pytest
poetry run ruff check .
```

## What this library does NOT do

- Does not define simpl business services. Use `simpl_core`.
- Does not expose FastAPI routes. Use `simpl_api`.
- Does not run workflow jobs. Use `simpl_flow`.

## Where to go next

- Source: `https://github.com/simpl-techs/simpl_orm`
- Usage docs: `USAGE.md` and `examples/basic_usage.py` when present
- Internal conventions: `.agent/INTERNAL.md`
