# Offline work

## What works without a connection

| App | Reading | Recording |
| --- | --- | --- |
| Customer | Orders, bookings, subscriptions, addresses seen before | Cart, wishlist, addresses, profile |
| Rider | Today's stops with address and phone | Accept, start, hand over, failed attempt, position |
| Technician | Jobs of the coming days | Accept, start, diagnosis, work order without a quotation, parts, photos, completion |
| Consoles | The dashboard as last seen | Nothing |

**Never offline:** placing an order, paying, booking, approving a quotation, payouts, refunds, changing access. These need an answer from the server. The queue refuses them in code (`OFFLINE_ALLOWED` in `packages/cache/src/sync-queue.ts`).

## Life of an action

```mermaid
stateDiagram-v2
  [*] --> Waiting: recorded with an idempotency key
  Waiting --> Sending: connection is back
  Sending --> [*]: server accepted it
  Sending --> Waiting: no network, busy or server error
  Sending --> Conflict: server refused it
  Waiting --> Failed: 8 answers with an error
  Conflict --> [*]: person discards it
  Failed --> Waiting: person tries again
```

- **Order.** Actions are sent one after the other, in the order in which they were recorded. The next one waits until the one before has an answer.
- **Safe repeats.** The key is created when the action is recorded and stays the same. If the answer got lost, the second attempt changes nothing.
- **No signal is not an error.** Only answers of the server count as attempts, so a day without a signal loses nothing.
- **Conflict.** If something changed meanwhile, for example a cancelled order, the server refuses. The app shows the reason and what was recorded, and the person decides.
- **Honest display.** A handover without a connection is shown as *Waiting to be sent*. It becomes *Delivered* only after the server has checked the code. The customer sees nothing before that.

## Steps that build on each other

A technician records a visit, a work order and parts in a cellar. The phone chooses the ids, so parts can refer to a work order that the server does not know yet ([ADR-008](../architecture/adr/008-offline-work.md)). The server checks that the ids are new and that the job belongs to this technician.

Photos wait in the app's private folder and are uploaded before the step that needs them.

A repeated step that already took effect returns the current state instead of an error, for example starting a delivery twice.

## Tests

`packages/cache/src/cache.spec.ts` covers order, keys, back-off, conflicts, sign-out and the refusal of money. `apps/api/test/services.int.spec.ts` replays a visit recorded offline. `offline.spec.ts` and `mobile.spec.ts` switch the network off in a real browser.
