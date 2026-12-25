# Server cache (level 1)

A bounded LRU cache in the memory of each API process, for data that everyone may see. Code: `packages/cache/src/lru.ts`, `apps/api/src/core/cache.service.ts`.

## What may be cached

| Tag | Content |
| --- | --- |
| `categories` | Product categories |
| `products` | Public product pages and search results |
| `vendors` | Public store pages |
| `services` | Public service catalogue |
| `roles` | Permissions per role. Who holds a role is never cached |
| `flags` | Feature flags |

**Never cached here:** anything about a customer, order, payment, bank account, token, stock quantity of a business or other confidential data of a tenant. The list of tags is closed in code, and keys must not contain an id of a user, customer or tenant. An integration test inspects the keys after a full run through the API and fails if one hints at a person, an order or a payment.

## Behaviour

| Property | How |
| --- | --- |
| Size | At most `CACHE_MAX_ENTRIES`; the least recently used entry leaves first |
| Age | `CACHE_TTL_SECONDS`, 5 minutes by default |
| Stampede | Concurrent readers of a missing entry share one load |
| Outage | If loading fails, an expired entry may be served for at most `CACHE_STALE_SECONDS`. It is never used for prices at checkout |
| Race | A value that was loaded before an invalidation is not written back afterwards |
| Start | Categories and first products are loaded when the process starts |

## Invalidation across instances

```mermaid
sequenceDiagram
  participant A as API 1
  participant DB as PostgreSQL
  participant B as API 2
  A->>DB: BEGIN, update product, NOTIFY cache "products"
  A->>A: drop tag
  A->>DB: COMMIT
  DB-->>A: products
  DB-->>B: products
  B->>B: drop tag
```

The notification is part of the transaction: nobody drops an entry for a change that was rolled back. An instance that lost its connection clears the whole cache when it reconnects. If everything else fails, the age limit ends an old entry. No instance relies on the memory of another.

Cached prices are for display. Cart, quote and order always read price and stock from the database.

## Operating

Admin console, *Status*: entries, hit rate, evictions of the instance that answers, and a button that clears the cache on all instances. Metrics: `aquaflow_cache_*`. A hit rate that stays low under load means that `CACHE_MAX_ENTRIES` is too small or that a tag is dropped too often.
