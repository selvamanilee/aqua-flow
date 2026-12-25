# Backup and recovery

| Aim | Value | By |
| --- | --- | --- |
| Data that may be lost | 5 minutes | Point-in-time recovery of the provider |
| Time until service is back | 2 hours | Restore into a new instance, change two variables |

Agree on these values with the business; they decide what the database plan costs.

## What is saved

| Data | How | Keep |
| --- | --- | --- |
| Database | Provider: continuous log and daily snapshot | 7–30 days |
| Database, second copy | `infrastructure/postgres/backup.sh` daily, stored with **another** provider, encrypted | 30 days, one per month for a year |
| Files | Versioning in the bucket, copy to a second region | 90 days |
| `FIELD_ENCRYPTION_KEY` and other secrets | Vault | Always; old keys as long as backups with them exist |
| Code and configuration | Git, registry | – |

A backup without its encryption key cannot show bank account numbers. Store both, in different places.

## Make a backup

```bash
DIRECT_DATABASE_URL=postgresql://… infrastructure/postgres/backup.sh /secure/backups
```

It writes a compressed dump with a checksum and reads the file once to prove that it is complete. Schedule it daily on a machine that can reach the database, and send an alert when no new file appears.

## Prove that it works

```bash
DRILL_SERVER_URL=postgresql://…/postgres infrastructure/postgres/restore-drill.sh /secure/backups/aquaflow-….dump
```

It restores into a temporary database, compares all balances with their entries (`verify.sql`), reports the time and removes the database. Do it every quarter and after each PostgreSQL upgrade. **A backup that was never restored is a hope.**

This was tested during development with the demo database: the drill passes for a good backup, and it stops for a damaged file and for a changed wallet balance. It has not been run against a managed service yet.

## Recover

### Somebody deleted or changed the wrong data

1. Write down the time. Stop the worker, so that no messages or payouts leave.
2. Restore to a **new** instance, to the minute before.
3. Compare. Copy only the affected rows back. Money tables are never edited: correct them with new entries through the console.
4. Start the worker.

### The database is lost

1. Stop API and worker.
2. Restore the newest point in time into a new instance. If the provider itself is down, restore the newest dump elsewhere:

   ```bash
   pg_restore --dbname="$NEW_DATABASE_URL" --no-owner --no-privileges --exit-on-error --jobs=4 aquaflow-….dump
   ```

3. Check: `psql "$NEW_DATABASE_URL" -f infrastructure/postgres/verify.sql`
4. Apply missing migrations, if the backup is older than the release.
5. Set `DATABASE_URL` and `DIRECT_DATABASE_URL`. Start the API, then check, **then** the worker.
6. **Before the worker starts:** payments and payouts between the backup and the failure are missing here but not at the provider. Hold payouts, compare the provider's list for that period with ours, and add what is missing. Otherwise somebody could be paid twice.

### Files are lost

Restore the versions in the bucket. The database holds size and SHA-256 of each file for checking.

### A region is down

Restore database and files in another region, start the images from the registry there, point `api.example.com` to it. Lower the DNS time to live to 5 minutes beforehand.
