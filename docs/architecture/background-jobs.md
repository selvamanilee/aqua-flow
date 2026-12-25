# Background jobs

Everything that may fail, take time or happen later runs in the worker. The queue is a PostgreSQL table, so a job is created in the same transaction as the change that needs it ([ADR-004](adr/004-no-external-cache-or-queue-server.md)).

## Life of a job

```mermaid
stateDiagram-v2
  [*] --> PENDING: enqueue in the business transaction
  PENDING --> RUNNING: claimed with SKIP LOCKED
  RUNNING --> SUCCEEDED
  RUNNING --> PENDING: failed, waits longer each time
  RUNNING --> PENDING: worker died, lock expired
  RUNNING --> DEAD: last attempt failed
  DEAD --> PENDING: an operator runs it again
  SUCCEEDED --> [*]
```

- **Claim.** One statement picks the due job with the highest priority, skips rows that others hold, and sets a lock until timeout plus 30 seconds. A job of a crashed worker becomes free again by itself.
- **Exactly-once effect.** Jobs can run twice; their effect must not. Keys are unique: `payout:<id>:<attempt>`, `notify:<id>:<channel>`, `cron:<type>:<time slot>`. Handlers check the state before they act.
- **Retry.** The waiting time doubles up to a ceiling. After `max_attempts` the job is `DEAD`, an alert fires, and it waits for a person.
- **Timeout.** Each job has a limit; the handler receives an abort signal.
- **History.** `job_execution_logs` keeps every attempt with duration, worker and error.
- **Wake-up.** An insert sends a notification, so jobs start within milliseconds. Polling (`WORKER_POLL_MS`) covers lost notifications.

## Events

A business step can write an event to `outbox_events`. The relay turns it into one job per subscriber in one transaction. A failing subscriber does not repeat the others.

| Event | Subscriber | Effect |
| --- | --- | --- |
| `order.delivered` | `review-request` | Asks the customer for a review, once per order |

Add a subscriber with `jobs.on('order.delivered', 'my-name', handler)`. Steps that must succeed together with the change, such as ledger entries, belong in its transaction and not here.

## Jobs

| Type | When | What |
| --- | --- | --- |
| `notification.deliver` | With each message | Sends email, SMS or WhatsApp through the relay |
| `order.expire` | After `PAYMENT_EXPIRY_MINUTES` | Cancels an unpaid order and frees its stock |
| `refund.process` | After approval | Sends the refund and checks its state |
| `payout.send` | After approval and execution | Sends the transfer and waits for the bank |
| `payouts.poll` | Every 10 minutes | Asks the provider about open transfers |
| `settlements.scheduled` | Daily | Creates the statements that are due |
| `subscriptions.orders` | Every 15 minutes | Creates upcoming subscription orders, invoice included |
| `subscriptions.pauses` | Hourly | Starts and ends pauses |
| `amc.visits`, `amc.expiry` | Every 12 hours | Books contract visits, reminds and ends contracts |
| `compliance.expiry` | Every 12 hours | Reminds before expiry, then marks documents expired |
| `invoices.overdue` | Daily | Reminds of open invoices |
| `services.quotations.expire` | Hourly | Ends quotations nobody answered |
| `services.autoverify` | Every 6 hours | Confirms finished jobs when the customer stays silent |
| `platform.cleanup` | Daily | Deletes used codes, old sessions, finished jobs, expired audit records |

Schedules need no leader: every worker tries to add the job of the current time slot, and the unique key lets one succeed.

Reports are calculated on request and paged, so they need no job.

## Operating

Admin console, *Background jobs*: list, reason of failure, attempts, *Run again*. Metrics and alerts are described in [Production operations](../deployment/production-operations.md#background-jobs-are-late), running the process in [Worker](../deployment/worker.md).
