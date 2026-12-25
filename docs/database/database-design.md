# Database design

PostgreSQL 16 or newer. 156 tables and 81 enum types in ten schema files under `apps/api/prisma/schema`. Generated from the same source: [diagrams](er-diagram.md) and [data dictionary](data-dictionary.md).

## Principles

| Topic | Rule |
| --- | --- |
| Keys | UUID, created by the application. Documents for people carry a readable number such as `ORD-261225-7K2QXM4R`; tax invoices use gapless counters per business and financial year (`number_sequences`) |
| Owner | Every table with business data has `tenant_id`. Tables shared by two businesses have `supplier_tenant_id` and `buyer_tenant_id` |
| Money | `numeric(14,2)`. Calculations use whole paise, see [ADR-003](../architecture/adr/003-postgresql-prisma-and-money.md) |
| Time | `timestamptz` in UTC. Dates of deliveries and visits are `date`, meant in Indian time |
| Status | Enum types. Allowed changes are in the [status machines](../workflows/state-machines.md) |
| History | Orders and invoices copy names, prices, tax rates and addresses. A later change to a product never changes an old document |
| Deleting | Records with history are deactivated or marked with `deleted_at`. Foreign keys refuse to delete what others refer to |

## Domains

```mermaid
flowchart LR
  identity[Identity and tenancy] --> vendor[Registration and compliance]
  vendor --> catalogue[Catalogue]
  catalogue --> commerce[Orders, delivery, subscriptions]
  catalogue --> inventory[Inventory and jars]
  production[Production and quality] --> inventory
  inventory --> distribution[Distribution]
  commerce --> finance[Payments, ledgers, payouts]
  distribution --> finance
  services[Purifier service] --> finance
  governance[Jobs, audit, messages, files]
```

## Rules in the database

The migration `integrity` adds what must hold even if the code is wrong:

- Stock: `on_hand`, `reserved` and `damaged` never negative, `reserved` never above `on_hand`.
- Jars: `outstanding = issued - returned - lost_or_damaged`, never negative.
- Bulk orders: dispatched never above ordered, received plus damaged never above dispatched.
- Money: wallet never negative, refunds never above the payment, credit used never above the limit, invoice never paid beyond its total.
- **A payout cannot be `SUCCEEDED` without a provider reference and a completion time.**
- Four ledgers and the audit log are append-only. A trigger refuses changes; only the link to a statement may be set. The retention job may delete audit records older than `AUDIT_RETENTION_DAYS`, and nothing else can.
- One open delivery per order, one open assignment per job, one job per technician and time slot, one live payout per statement.

## Indexing

| Kind | Example | Serves |
| --- | --- | --- |
| Tenant first, then what is filtered or sorted | `(tenant_id, status, created_at)` | Every list in the consoles |
| Foreign keys | `order_items (vendor_order_id)` | Loading details, checks on delete |
| Partial | `background_jobs (priority desc, run_at) where status in (…)` | The queue stays fast however long its history is |
| Partial unique | `delivery_assignments (vendor_order_id) where status in (…)` | Business rules under concurrency |
| Full-text (GIN) | `products_search` | Product search |
| Unique business keys | `(tenant_id, sku)`, `(user_id, key)` | Duplicates, idempotency |

Check a slow query with `EXPLAIN (ANALYZE, BUFFERS)` on realistic data. Free-text search in console lists uses `ILIKE` within one tenant. When a tenant grows past some hundred thousand rows, add a trigram index for the columns concerned.

## Migrations

```bash
pnpm --filter @aquaflow/api db:migrate:dev --name add_something
```

1. Change the schema files, then create the migration with the command above.
2. Read the SQL. Prisma does not know about the hand-written constraints; keep them.
3. Run `pnpm check:migrations`. It rebuilds the test database from zero and compares it with the schema.
4. Never edit a migration that was released. CI compares with the main branch and refuses it.
5. **Expand first, contract later.** Release *n* only adds columns or tables, so version *n − 1* still runs. Remove old columns in a later release, once no running version reads them. This is what makes a [rollback](../deployment/rollback.md) possible.
6. On large tables, create indexes with `CREATE INDEX CONCURRENTLY` in a migration of their own.

Migrations run as a separate step before the new version starts ([CI/CD](../deployment/ci-cd.md)). The API reports *not ready* while migrations of its build are missing.

## Seed

| Data | When | Repeatable |
| --- | --- | --- |
| Roles, permissions, categories, services, compliance rules, feature flags | Every release | Yes. Adds what is missing and never overwrites changes by admins |
| First administrator | When `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` are set | Yes |
| Demo world | When `SEED_DEMO=true`; refused with `APP_ENV=production` | On an empty database. It is created through the public API, so it follows every rule |

## Retention

| Data | Kept |
| --- | --- |
| Orders, invoices, ledgers, payouts | Permanently. Check the statutory period with your accountant before you delete anything |
| Audit log | `AUDIT_RETENTION_DAYS`, 7 years by default, at least 1 year |
| Position history of deliveries | 30 days |
| Finished jobs and events | 14 days |
| Ended sessions | 30 days after expiry |
| One-time codes, idempotency keys | 1 day after expiry, or at expiry |
