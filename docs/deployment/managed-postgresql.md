# Managed PostgreSQL

Use a managed service in the same region as the API: AWS RDS or Aurora, Google Cloud SQL, Azure Database, Neon, Supabase, Aiven or similar. The local container is for development only.

## Requirements

| Setting | Value |
| --- | --- |
| Version | 16 or newer |
| TLS | Required, `sslmode=verify-full` when the provider gives a certificate, at least `sslmode=require` |
| Network | Private, or limited to the addresses of API, worker and migration runner |
| Backups | Daily snapshots **and** point-in-time recovery, at least 7 days, better 30 |
| High availability | A standby in a second zone for production |
| Monitoring | CPU, storage, connections, slow queries (`pg_stat_statements`) |
| Storage | Growing by itself, alert at 80 % |
| Start size | 2 CPUs, 4 GB memory, 50 GB |

## Connections

`instances × DATABASE_POOL_MAX + workers × DATABASE_POOL_MAX + 1 per process for LISTEN + 10 for people` must stay below `max_connections`.

With a **transaction pooler** (PgBouncer, Neon, Supabase):

- `DATABASE_URL` is the pooled address.
- `DIRECT_DATABASE_URL` is the direct address. `LISTEN`, migrations and backups need it. Without it, realtime, cache invalidation and quick job starts do not work; polling and age limits keep the system correct but slower.

## Logins

| Login | Rights | Used by |
| --- | --- | --- |
| Owner | Owns the schema | API, worker, migrations |
| Reporting | Member of `aquaflow_tenant` | BI tools and people. Sees only the tenant set in `app.tenant_id`, read-only |

```sql
CREATE ROLE reporting LOGIN PASSWORD '…' IN ROLE aquaflow_tenant;
```

```sql
SET app.tenant_id = '00000000-0000-0000-0000-000000000000';
```

People should not use the owner login. If someone must, use a named login for that time and write it down.

## Create the database

1. Create an empty database `aquaflow` with UTF-8.
2. Set `DIRECT_DATABASE_URL` in the GitHub environment `production-database`.
3. Run the *Release* workflow. It applies all migrations, creates roles, permissions, categories and rules.
4. Create the first administrator once. On your own server, `create-admin.sh` [asks for the password](backend.md#install). Elsewhere:

   ```bash
   podman run --rm --env-file seed.env ghcr.io/OWNER/aquaflow-migrate:<commit>
   ```

   `seed.env` contains the variables of the migration step plus `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD`. Delete the file afterwards.
5. Run a [backup and a restore drill](backup-recovery.md) before the first customer.

## Upkeep

Autovacuum does the regular work. Look once a month at the largest tables, unused indexes and the slowest queries. Plan major version upgrades with a restored copy first.
