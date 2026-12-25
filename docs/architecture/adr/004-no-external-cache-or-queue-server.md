# 004 No external cache or queue server

**Status:** accepted, enforced by `pnpm check:policies` in CI

**Context.** The product must run without a separate in-memory data server, in any form: no installation, dependency, adapter or monitoring for one.

**Decision.**

| Need | Solution |
| --- | --- |
| Shared cache | Bounded LRU cache inside each API process, public data only ([Server cache](../../cache/server-cache.md)) |
| Personal cache | IndexedDB in the browser, encrypted SQLite on phones ([Client cache](../../cache/client-cache.md)) |
| Queue and schedules | `background_jobs` with `FOR UPDATE SKIP LOCKED` ([Background jobs](../background-jobs.md)) |
| Events | `outbox_events`, written in the same transaction as the change |
| Messages between processes | `LISTEN` and `NOTIFY` |
| WebSocket fan-out | Every API instance hears the same notification and serves its own clients |

**Consequences.** One system to run, back up and secure. A job exists exactly when its business change does. The queue shares the database's capacity: it is made for hundreds of jobs per second, not for tens of thousands. A notification can be lost while an instance reconnects; therefore the cache is cleared after a reconnect, entries expire by time as well, and workers poll in addition to listening.

`LISTEN` needs a session connection. Behind a transaction pooler, set `DIRECT_DATABASE_URL`.
