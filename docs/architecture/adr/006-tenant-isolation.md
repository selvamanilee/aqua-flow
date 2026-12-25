# 006 Tenant isolation in the data layer, row level security for everyone else

**Status:** accepted

**Context.** All businesses share tables. A forgotten condition in one query must not expose another business. PostgreSQL row level security (RLS) was evaluated for the API itself.

**Decision.** A Prisma extension adds the tenant or customer condition to **every** query on an owned table, based on the request context. Writes are checked as well. Without a chosen business the condition matches nothing. Work that rightly spans businesses runs inside `asSystem`, which is easy to search for and review.

RLS policies exist for every table with a tenant and apply to the role `aquaflow_tenant`: read-only and limited to the tenant in `app.tenant_id`. Reporting tools, support consoles and ad-hoc SQL must use it. Encrypted bank details are closed to it completely.

**Why the API does not rely on RLS.** It would need `SET LOCAL` in every transaction, also for single reads. That excludes simple pooled queries, and a missing setting would show up as missing data in the platform's own cross-tenant work. The extension gives the same guarantee where the code runs, and the tests attack it.

**Consequences.** The API's login owns the tables and bypasses RLS. Raw SQL is not covered by the extension: it exists in few places, each with its own condition. A unit test fails when a new table with a tenant is not scoped.
