# Rollback

| What is broken | Do |
| --- | --- |
| One web app | Vercel: project → *Deployments* → previous one → *Instant Rollback*. Or `vercel rollback` |
| API or worker | Workflow *Rollback* with the commit of the previous release |
| Both | Workflow *Rollback* with *web* switched on |
| A migration failed halfway | See below |
| Data was damaged | [Backup and recovery](backup-recovery.md) |

## API and worker

*Actions → Rollback → Run workflow*. The full commit is in the previous run of *Release*, or:

```bash
git rev-list -n 1 v1.2.2
```

The workflow moves the tag `:production` back to the old image, tells the host and waits until the old release answers. The image is already built, so this takes as long as a restart.

The database stays as it is. This works because every migration is compatible with the previous release. For more than one step back, read the migrations in between first.

After a web rollback, Vercel does not assign the next production deployment by itself in all cases. Check the domain after the next release, or press *Undo Rollback*.

## A migration failed

PostgreSQL runs each migration file in a transaction where possible, so usually nothing has changed. The release stops, and the old API keeps running.

1. Read the error in the job *database*.
2. Look at the state:

   ```bash
   DATABASE_URL="$DIRECT_DATABASE_URL" pnpm --filter @aquaflow/api exec prisma migrate status
   ```

3. Correct the cause in a **new** commit. A migration that was applied anywhere is never edited; one that failed everywhere may be.
4. Mark the failed attempt: `prisma migrate resolve --rolled-back <name>`, only after checking that nothing of it is left in the database.
5. Release again.

There are no automatic "down" migrations: they would delete data that arrived since. Going back in the schema is a new migration forward.

## Afterwards

Write down when it began, who noticed it, what happened, and which check would have caught it. Add that check.
