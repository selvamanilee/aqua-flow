# Production operations

## What to watch

`infrastructure/monitoring` has a Prometheus configuration and alert rules.

| Metric | Meaning |
| --- | --- |
| `aquaflow_http_requests_total`, `aquaflow_http_server_errors_total` | Traffic and failures |
| `aquaflow_jobs_oldest_due_seconds`, `aquaflow_jobs{status}` | Is the worker keeping up? |
| `aquaflow_outbox_pending` | Events not passed on |
| `aquaflow_process_resident_memory_bytes` | Memory per instance |

Logs are one JSON object per line with a request id. The same id is in the header `X-Request-Id`. When the server fails, the person sees the first eight characters as a reference, so support can hand it over. Send the logs of API and worker to one place and keep them 30 days. They contain no passwords, codes, tokens or account numbers.

## Regular work

| When | What | Who |
| --- | --- | --- |
| Daily | Jobs that gave up, payouts that failed, reconciliation, new registrations | Operations, finance |
| Weekly | Settlement approvals, open disputes, expiring documents | Finance, support, compliance |
| Weekly | Dependency report of `security.yml` | Development |
| Monthly | Slow queries, storage growth, users with too many rights | Development |
| Quarterly | Restore drill, access review, rotation of provider keys | Development |

## When an alert comes

First ask: does it affect customers now, and did a release go out within the last hour? If both, [roll back](rollback.md) first.

### The API does not answer

1. `/health/live` fails: the process is down. Look at the host's events: memory limit, crash, failed start. A failed start names every wrong variable in its log.
2. `/health/live` works, `/health/ready` fails: the database does not answer, or migrations are missing. Look at the provider's status and the number of connections.
3. Both work from the host but not from outside: certificate, DNS or load balancer.

### Many requests fail

1. Search the logs for `"level":"error"` and group by route.
2. One route: probably the last release.
3. All routes: database. Look for locks:

   ```sql
   SELECT pid, now() - query_start AS runs, state, wait_event_type, left(query, 100) FROM pg_stat_activity WHERE state <> 'idle' ORDER BY runs DESC LIMIT 20;
   ```

4. Only payments: status page of the provider. Customers can still use the wallet and cash.

### Background jobs are late

1. Is the worker running? Its port 4001 answers, and the log shows activity.
2. Admin → *Platform status → Jobs* shows which type waits.
3. One type with many retries: its provider is down. Jobs repeat by themselves with growing pauses.
4. All types: too little capacity. Start another worker.

### Jobs gave up

Admin → *Platform status → Jobs*, filter on failed jobs, shows the last error. Correct the cause, then press *Run again*. Running again is safe for payments, refunds and payouts, because they use the same key and ask the provider first. Read a payout's reconciliation before you do it anyway.

### Memory keeps growing

600 MB under load is normal. Beyond 900 MB, restart one instance after the other; none loses work. If it returns within a day, take a heap snapshot (`node --heapsnapshot-signal=SIGUSR2`) and compare. Caches cannot be the reason alone: they hold at most `CACHE_MAX_ENTRIES`.

## Common tasks

**Suspend a business.** Admin → *Businesses* → *Suspend selling*, with a reason. The store disappears at once. Running orders stay; decide about them separately. Hold its payouts under *Payouts* if money is in question.

**Lock a person.** Admin → *People* → *Suspend*. All sessions end.

**A customer asks for their data or deletion.** There is no self-service for this yet. Customers see and change their profile, addresses, orders, invoices and wallet in the app; everything beyond that is a manual task for support and development. Orders, invoices and ledger entries must stay for the period that tax law requires; contact details can be replaced. Decide on the process with your legal adviser before the start, and record each request in the audit log.

**Rotate secrets**

| Secret | Effect |
| --- | --- |
| `JWT_SECRET`, `JWT_REFRESH_SECRET` | Everybody signs in again |
| `METRICS_TOKEN`, provider keys, storage keys | Create the new one, set it, restart, delete the old one |
| Database password | Set for API, worker and migrations together |
| `FIELD_ENCRYPTION_KEY` | **Not by exchanging the value**: stored account numbers would be unreadable. It needs a job that reads with the old and writes with the new key; it does not exist yet |

**A key may have leaked.** Rotate it at once, then look in the audit log and at the provider for use you do not know. For personal data, inform the person responsible for data protection the same day: legal deadlines may run.

**Maintenance.** API and web can be updated without a pause. For a pause of the database, announce it, let the worker finish, and stop it. The web apps then show that the service cannot be reached; the phone apps keep working offline.

## Capacity

Measured on 4 CPUs with API and database on the same machine: about 900 searches per second at 75 ms (95th percentile) from the cache, and about 180 lists of signed-in people per second at 240 ms. Measure again on your own servers before a campaign:

```bash
pnpm load-test --url http://localhost:4000 --users 40 --seconds 20
```
