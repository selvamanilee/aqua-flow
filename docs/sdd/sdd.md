# System design

This page connects the [requirements](prd.md) to the code. For the running system see [System architecture](../architecture/system-architecture.md).

## Modules

Every module is one file in `apps/api/src/modules` with its services and controllers. The services hold the rules; controllers only declare route, permission and schema.

| Module | Responsible for | Main tables |
| --- | --- | --- |
| `auth` | Sign-in, codes, sessions, password reset | `users`, `user_sessions`, `otp_codes` |
| `tenancy` | Businesses, branches, members, roles | `tenants`, `memberships`, `user_roles`, `branches` |
| `vendors` | Registration, review, store settings, bank accounts | `vendors`, `vendor_approvals`, `vendor_bank_accounts` |
| `compliance` | Rules, documents, expiry | `vendor_compliance_requirements`, `vendor_compliance_documents` |
| `catalogue` | Categories, products, variants, prices, reviews | `products`, `product_variants`, `product_prices` |
| `commerce` | Pricing, cart, checkout, orders, coupons | `carts`, `orders`, `vendor_orders`, `coupons` |
| `payments` | Payments, wallet, refunds, webhooks | `payments`, `refunds`, `wallets` |
| `subscriptions` | Recurring deliveries | `subscriptions`, `subscription_occurrences` |
| `deliveries` | Partners, assignments, proof, fleet, cash | `delivery_assignments`, `delivery_proofs`, `fleet_vehicles` |
| `services` | Service catalogue, bookings, jobs, technicians | `service_bookings`, `service_tickets`, `service_work_orders` |
| `amc` | Maintenance contracts, warranties | `amc_contracts`, `amc_schedules`, `warranties` |
| `production` | Plants, batches, lab tests, recall | `production_batches`, `quality_inspections`, `raw_materials` |
| `stock`, `inventory` | Movements, warehouses, transfers, jars, purchasing | `inventory`, `inventory_transactions`, `jar_allocations` |
| `distribution` | Agreements, bulk orders, dispatch, receipt | `distribution_orders`, `dispatches` |
| `finance` | Invoices, credit, expenses | `invoices`, `credit_notes`, `expenses` |
| `settlements` | Ledgers, statements, payouts, reconciliation | `*_ledger`, `settlements`, `payout_records` |
| `support` | Tickets, disputes | `support_tickets`, `disputes` |
| `notifications` | Messages in the app and through relays | `notifications`, `notification_deliveries` |
| `files` | Uploads and signed links | `stored_files` |
| `reports` | Dashboards, reports, CSV | reads the others |
| `platform` | Health, metrics, jobs, cache, audit, flags | `background_jobs`, `outbox_events`, `audit_logs` |

Shared rules without a framework live in `packages/shared`: money, pricing, tax, status machines, schedules, water quality limits. Web, mobile and API use the same functions, so a price shown is the price charged.

## Design rules

1. **A business step is one transaction.** Order, stock, ledger, audit, job and message are committed together or not at all.
2. **Status changes go through a machine.** `assertTransition` refuses everything that is not in [the list](../workflows/state-machines.md).
3. **Lock, then read, then decide.** Money and stock lock the row with `SELECT … FOR UPDATE` first.
4. **A retry must be harmless.** Every changing request carries an idempotency key; every job has a unique key.
5. **The outside world comes after the commit.** Payment, payout and message providers are called by jobs, never inside a business transaction.
6. **Prices come from the server.** The client sends variants and quantities, plus the total it showed. If that differs, the order is refused with `PRICE_CHANGED`.
7. **Documents freeze what was agreed.** Orders and invoices copy names, prices, tax and address.

## From requirement to test

| Workflow | API test | Browser test |
| --- | --- | --- |
| Vendor registration | `marketplace.int.spec.ts` | `registration.spec.ts` |
| Water purchase | `marketplace.int.spec.ts` | `purchase.spec.ts` |
| Purifier installation and technician payout | `services.int.spec.ts` | `services.spec.ts`, `mobile.spec.ts` |
| Maintenance contract | `services.int.spec.ts` | `services.spec.ts` |
| Distribution | `distribution.int.spec.ts` | `distribution.spec.ts` |
| Seller payout | `payouts.int.spec.ts` | `payouts.spec.ts` |
| Subscription | `subscriptions.int.spec.ts` | – |
| Isolation and sessions | `security.int.spec.ts` | `access.spec.ts` |
| Offline | `cache.spec.ts`, `services.int.spec.ts` | `offline.spec.ts`, `mobile.spec.ts` |
