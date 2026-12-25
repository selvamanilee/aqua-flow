# System architecture

## Overview

```mermaid
flowchart LR
  subgraph Clients
    C[customer-web]; A[admin-web]; V[vendor-web]; S[service-operations-web]; D[distribution-web]
    R[delivery-mobile]; T[technician-mobile]
  end
  subgraph Vercel
    N[Next.js, /api/v1 rewrite]
  end
  subgraph Containers
    API[API: NestJS]
    W[Worker: same image]
  end
  PG[(PostgreSQL)]
  OS[(S3-compatible storage)]
  P[Payment and payout provider]
  M[Message relay]
  C & A & V & S & D --> N --> API
  R & T --> API
  Clients -. WebSocket hints .-> API
  API --> PG
  W --> PG
  API --> OS
  W --> P
  W --> M
  P -- signed webhook --> API
```

AquaFlow is a **modular monolith**: one codebase and one image, started as API or as worker. PostgreSQL holds business data, the job queue, the event outbox and carries notifications between processes ([ADR-001](adr/001-modular-monolith.md), [ADR-004](adr/004-no-external-cache-or-queue-server.md)).

## A request, step by step

1. The browser calls `/api/v1/...` on its own site. Next.js forwards it to the API, so cookies stay first-party.
2. `contextMiddleware` opens a context (request id, address) that follows the request through every async call.
3. Rate limits count per address of the visitor, with a tighter limit on sign-in routes. The web apps pass this address on and prove who they are with a shared key.
4. `AuthGuard` verifies the token, reads the session, membership and roles **from the database**, and sets tenant or customer in the context. A route without an access rule is refused, so forgetting one cannot open a hole.
5. Zod validates path, query and body. Unknown fields are dropped.
6. For changing requests, the idempotency layer returns the earlier answer when the key was used before.
7. The service runs the business step in one transaction. The database client adds the tenant condition to every query.
8. The answer leaves through one serializer: money as text with two decimals, secret columns never.

## Layers

| Layer | Contains | May use |
| --- | --- | --- |
| `packages/shared`, `packages/validation` | Pure rules and schemas | Nothing from the app |
| Service classes | Business steps | Shared rules, `core`, other services through their public methods |
| Controllers | Route, permission, schema, documentation | Their service, simple reads |
| `core` | Context, database, jobs, cache, storage, realtime | Libraries |
| Provider ports | `PaymentGateway`, `PayoutGateway`, `MessagingProvider`, `StorageService` | The outside world |

Modules talk to each other in two ways: a direct method call inside the same transaction when both must succeed together (delivery → stock → ledger), or an [outbox event](background-jobs.md#events) when the second step may follow later (delivery → request for a review).

## Consistency

- Transactions run at *read committed* with explicit row locks. Deadlocks are retried up to four times.
- Checks in the database catch what code could miss: stock never negative, reserved never above on hand, refunds never above the payment, a payout never successful without a provider reference, ledgers and audit log append-only. See [Database design](../database/database-design.md#rules-in-the-database).

## Realtime

Socket.IO runs under `/ws`. A client joins its own room and the rooms of its businesses. Messages say only *what* changed; the client then asks the API again, so permissions are checked on every read. `pg_notify` carries messages between processes, and only after the transaction commits. A socket ends with its access token.

If the connection is down, nothing breaks: screens reload when they get focus and when the connection returns.

## Web

Next.js renders the storefront on the server for speed and search engines. The four consoles are client-rendered behind a sign-in. Their lists, details and forms are described by configuration in `packages/ui/src/screens` ([ADR-007](adr/007-console-screens-by-configuration.md)).

## Mobile

Two Expo apps share `packages/mobile`. They read from an encrypted database on the phone first and put field work into a queue ([Offline work](../cache/offline-sync.md)).

## Scaling

| Part | How it grows | First limit |
| --- | --- | --- |
| API | More instances; no sticky sessions needed for HTTP. For Socket.IO use the WebSocket transport, which the clients do | Database connections: instances × `DATABASE_POOL_MAX` |
| Worker | More instances or `WORKER_CONCURRENCY`; `SKIP LOCKED` keeps them apart | Provider limits |
| PostgreSQL | Larger instance, then a read replica for reports | Write volume of orders and ledgers |
| Storage | Provider | – |

Measured on a 4-CPU machine with API, worker and database in containers: about 900 public searches per second (95 % under 75 ms) and 180 signed-in lists per second (95 % under 241 ms), without server errors. These numbers show the shape, not a promise for your hosting; run `pnpm load-test` there.

Rate limit counters are kept per instance. With several instances, a client can use up to the limit on each of them. Put a limit at the load balancer or firewall for hard protection.
