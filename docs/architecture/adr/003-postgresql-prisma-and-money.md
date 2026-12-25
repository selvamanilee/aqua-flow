# 003 PostgreSQL with Prisma, money without floating point

**Status:** accepted

**Decision.**

- PostgreSQL is the only source of truth. Prisma describes the schema; a second, hand-written migration adds what Prisma cannot express: checks, partial unique indexes, triggers, full-text search.
- Money is `numeric(14,2)` in the database, whole paise (integers) in calculations and text with two decimals in the API. Binary floating point never holds an amount.
- Rates are `numeric(5,2)`. Rounding is half up per line, and shares of a discount are distributed so that the lines add up to the total exactly.
- Row locks (`FOR UPDATE`) protect stock, wallets, ledgers and payouts.

**Consequences.** Raw SQL appears in few, named places. `pnpm check:migrations` proves that schema and migrations agree.

**Known noise.** `pg` prints a deprecation warning about parallel queries on one client. It comes from Prisma's own adapter when it loads relations inside a transaction. It is harmless with `pg` 8, which the lockfile pins. Do not move to `pg` 9 before Prisma supports it.
