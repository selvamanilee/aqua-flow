# Worker

The worker runs background jobs: messages, refunds, payouts, subscriptions, reminders, settlement. How the queue works: [Background jobs](../architecture/background-jobs.md).

## Run

Same image and variables as the API, other command:

```bash
node --enable-source-maps dist/worker.js
```

It needs no public address. Port 4001 answers health checks of the host: 200 while the main loop works, 503 when it has not for a while.

| Rule | Reason |
| --- | --- |
| Keep at least one instance running all the time | Orders of subscriptions, refunds and payouts depend on it |
| Set `RUN_WORKER_IN_API=false` | A slow job must not slow down people |
| Same release as the API | Both read the same payloads |
| 30 seconds to stop | Running jobs finish |

## Scale

- `WORKER_CONCURRENCY` is the number of jobs at the same time in one process. 4 suits one CPU, because jobs mostly wait for others. Keep it below `DATABASE_POOL_MAX`.
- More instances are safe. They never take the same job, and schedules run once.
- Scale by `aquaflow_jobs_oldest_due_seconds`: more than a minute for a longer time means too little capacity, or a provider that is down.

If the host allows only one process, set `RUN_WORKER_IN_API=true` and accept that heavy jobs share the CPU with requests.

## After an outage

Nothing is lost: jobs wait in the database. After the start the worker catches up by priority. Subscription orders for days that have passed are recorded as failed or created for the next possible day; look at *Subscriptions* with failed deliveries.
