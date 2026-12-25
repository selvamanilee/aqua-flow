# Tenant isolation

A *tenant* is one business account. A person can belong to several, with different roles in each.

## Layers

```mermaid
flowchart TD
  R[Request with token and X-Tenant-Id] --> G{Guard: active member of this business?}
  G -- no --> X[403]
  G -- yes --> P{Role has the permission?}
  P -- no --> X
  P -- yes --> S[Service]
  S --> D[Data layer adds the tenant to every query]
  D --> Q[(PostgreSQL)]
  B[Reporting tools] -- role aquaflow_tenant --> L[Row level security] --> Q
```

1. **Guard.** Membership, business status and roles come from the database on every request. The header alone grants nothing.
2. **Data layer.** An extension of the database client narrows every read, change and delete and checks every insert. It also applies to code that forgot about tenants. If no business is chosen, nothing matches.
3. **Database.** Row level security for every login other than the API ([ADR-006](../architecture/adr/006-tenant-isolation.md)).

## Kinds of data

| Kind | Example | Who sees it |
| --- | --- | --- |
| Owned by one business | Products, stock, ledgers, staff | That business, and the platform with permission |
| Shared by two | Bulk orders, dispatches, agreements | Supplier and buyer |
| Of a customer | Orders, wallet, bookings | The customer; the business sees its own part |
| Public | Active products of active sellers | Everyone |
| Of a person | Notifications, own uploads | That person |

A customer order with goods from three sellers has three suborders. Each seller sees only its own, with the delivery address and never the others.

## Working across businesses

Some steps must touch two businesses, such as receiving a bulk order. They run inside `asSystem(() => …)`. The rules for it:

- Check first that the caller is on the right side of the record.
- Keep the block small.
- The acting person stays in the context, so the audit log names them.

## Cache

The shared cache holds public data only. Keys never contain a user, customer or tenant, and the list of allowed tags is closed. Personal data is cached only on the person's device, under a namespace of user *and* business.

## Tests

`apps/api/test/security.int.spec.ts` attacks the borders with real requests:

- Reading and changing records of another business by id gives `404`, on each resource group.
- A tenant header for a foreign business gives `403`.
- Customers cannot see each other's orders, files or addresses.
- A query without a context returns nothing; the scope is lifted only inside `asSystem`.
- The role `aquaflow_tenant` sees rows of one tenant, none without a setting, and never bank details.
- Realtime events reach only the people they are for.

A unit test compares the list of scoped tables with the schema. A new table with a `tenant_id` that is not scoped fails the build. The browser test `access.spec.ts` repeats the main cases in the apps.
