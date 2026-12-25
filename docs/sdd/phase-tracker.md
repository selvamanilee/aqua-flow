# Phase tracker

State of the 23 phases. *Done* means: built, connected from screen to database, and covered by passing tests in this repository.

Related phases were built together, so commits and the three migrations span several phases. The last column of the overview names what only the owner of the project can provide.

| # | Phase | State | Waiting for |
| ---: | --- | --- | --- |
| 1 | [Requirements and Architecture](#phase-1) | Done | Tax and legal advice |
| 2 | [Monorepo and Infrastructure](#phase-2) | Done | None |
| 3 | [Database and Multi-Tenancy](#phase-3) | Done | None |
| 4 | [Authentication and Authorization](#phase-4) | Done | Message relay for codes |
| 5 | [Shared UI Design System](#phase-5) | Done | None |
| 6 | [Company and Vendor Registration](#phase-6) | Done | Verification provider, if wanted |
| 7 | [Compliance Management](#phase-7) | Done | Legal review per state |
| 8 | [Marketplace and Catalogue](#phase-8) | Done | None |
| 9 | [Customer Application](#phase-9) | Done | None |
| 10 | [Cart, Checkout and Orders](#phase-10) | Done | None |
| 11 | [Payments, Commission and Settlements](#phase-11) | Done, live provider pending | Razorpay and RazorpayX accounts, tax adviser |
| 12 | [RO Installation and Services](#phase-12) | Done | None |
| 13 | [AMC and Warranty](#phase-13) | Done | None |
| 14 | [Technician Management and Payouts](#phase-14) | Done | Payout provider |
| 15 | [Production and Quality](#phase-15) | Done | Quality manager |
| 16 | [Inventory and Jar Management](#phase-16) | Done | None |
| 17 | [Distribution and Supply Chain](#phase-17) | Done | E-way bill provider |
| 18 | [Subscription Management](#phase-18) | Done | Provider mandate for card or UPI autopay, if wanted |
| 19 | [Delivery and Logistics](#phase-19) | Done | Maps provider, if route optimisation is wanted |
| 20 | [Notifications, Background Jobs and Cache](#phase-20) | Done, live provider pending | Message relay and provider, DLT templates |
| 21 | [Analytics and Reports](#phase-21) | Done | None |
| 22 | [Security and QA](#phase-22) | Done, phones and outside test pending | Devices, outside penetration test |
| 23 | [Deployment and Production](#phase-23) | Prepared, blocked | The own server, managed PostgreSQL, object storage, domains, provider accounts, approval for the first production deployment |

## Build and test results

| Check | Result |
| --- | --- |
| Build of API, five web apps, both mobile bundles | Passes |
| Types and lint, all packages | Pass, no warnings |
| Unit tests | 65 pass |
| API integration tests on PostgreSQL | 50 pass |
| Browser tests | 19 pass |
| Migrations equal the schema | Yes |
| Container image: vulnerabilities rated high or critical with a fix | None |
| `vercel build` for the five projects | Passes |
| Backup and restore drill | Passes, and detects damage |
| GitHub Actions | `ci.yml` passes with all nine jobs ([run](https://github.com/selvamanilee/aqua-flow/actions/runs/51820583032)), `security.yml` passes; its code scanning findings are listed under *Security* in GitHub. `preview.yml`, `release.yml` and `rollback.yml` have never run, because they need the accounts of phase 23 |

## Technical risks

| Risk | Likelihood | Damage | What is done | What remains |
| --- | --- | --- | --- | --- |
| A business sees data of another | Low | Very high | Three layers and tests with every role | Outside penetration test |
| Money is paid twice or to the wrong account | Low | Very high | One key per attempt, second person, account check, provider confirms | Test with real accounts and small amounts |
| The provider behaves differently from its documentation | Medium | High | Adapters behind ports, state is always asked for | First contact with the live system |
| A stolen staff password | Medium | High | Lockout, short sessions, audit log, two people for payouts | Second factor |
| Tax or compliance rules are wrong | High until reviewed | High | Configurable, marked as unreviewed | Lawyer and tax adviser |
| One database for everything | Medium | High | Jobs and reports are limited, indexes, pool limits | Standby, recovery, replica for reports |
| The job queue falls behind | Low | Medium | Priorities, metrics, alert, more workers | Capacity test with real load |
| Different caches on several servers | Low | Low | Notice to all servers, age limits, never private data | None |
| Phones behave differently from the browser | Medium | Medium | Same screens tested, native bundles built | Tests on devices |
| Very recent framework versions | Medium | Medium | Locked versions, weekly scan | Regular updates |

## Reports

### Phase 1

**Requirements and Architecture** – Done

| | |
| --- | --- |
| Completed | Product requirements, system design, architecture, module boundaries, diagrams, eleven decision records, risk assessment below |
| Files | `docs/sdd`, `docs/architecture` |
| Database | None |
| API | None |
| Tests | `check-docs`: links and required documents |
| Build | Passes |
| Known issues | Business rules marked as open in the product requirements |
| Pending | Tax and legal advice |
| Next | Monorepo and Infrastructure |

### Phase 2

**Monorepo and Infrastructure** – Done

| | |
| --- | --- |
| Completed | pnpm and Turborepo workspace, five Next.js apps, NestJS API, two Expo apps, shared packages, Podman Compose with PostgreSQL and object storage, checked environment |
| Files | Root, `packages/config`, `podman-compose.yml`, `infrastructure/podman`, `.env.example` |
| Database | PostgreSQL 16 |
| API | Health and metrics |
| Tests | `check-policies` (no external cache or queue server, no secrets), start of the containers |
| Build | Passes |
| Known issues | None known |
| Pending | None |
| Next | Database and Multi-Tenancy |

### Phase 3

**Database and Multi-Tenancy** – Done

| | |
| --- | --- |
| Completed | 156 tables, constraints for money and status, two layers of tenant isolation plus row level security, indexes, seeds, generated diagrams and dictionary |
| Files | `apps/api/prisma`, `apps/api/src/core/db.ts`, `apps/api/src/seed` |
| Database | Migrations `init`, `integrity`, `row_level_security` |
| API | None |
| Tests | Schema equals migrations; `security.int.spec.ts`: foreign records, foreign tenant header, row level security |
| Build | Passes |
| Known issues | None known |
| Pending | None |
| Next | Authentication and Authorization |

### Phase 4

**Authentication and Authorization** – Done

| | |
| --- | --- |
| Completed | Sign-up with code, sign-in, short access tokens, rotating refresh tokens with replay detection, lockout, password reset, 22 roles, permissions per tenant |
| Files | `apps/api/src/modules/auth.ts`, `tenancy.ts`, `packages/auth` |
| Database | users, sessions, one-time codes, roles, permissions, memberships |
| API | `/auth`, `/users`, `/roles`, `/tenants` |
| Tests | Integration tests for sessions, lockout, escalation; browser test for access |
| Build | Passes |
| Known issues | No second factor for staff |
| Pending | Message relay for codes |
| Next | Shared UI Design System |

### Phase 5

**Shared UI Design System** – Done

| | |
| --- | --- |
| Completed | Tokens, light and dark theme, tables with filters, search and export, forms from the validation schemas, dialogs, empty, loading and error states, notification centre, dashboards per role |
| Files | `packages/ui` |
| Database | None |
| API | None |
| Tests | WCAG 2.1 AA scan of storefront and consoles in both themes; unit tests |
| Build | Passes |
| Known issues | English only |
| Pending | None |
| Next | Company and Vendor Registration |

### Phase 6

**Company and Vendor Registration** – Done

| | |
| --- | --- |
| Completed | Registration for all business types and individuals, business data, documents, bank account, review per item, changes, rejection, approval, branches, activation |
| Files | `apps/api/src/modules/vendors.ts`, `packages/ui/src/screens/business.tsx`, `platform.tsx` |
| Database | vendors, organizations, branches, vendor documents, bank accounts |
| API | `/vendor-registration`, `/vendors`, `/branches` |
| Tests | `registration.spec.ts` from sign-up to first product |
| Build | Passes |
| Known issues | Documents and bank accounts are verified by people |
| Pending | Verification provider, if wanted |
| Next | Compliance Management |

### Phase 7

**Compliance Management** – Done

| | |
| --- | --- |
| Completed | Rules per business type and state, submission, review, versions, expiry job, reminders, dashboard, history |
| Files | `apps/api/src/modules/compliance.ts` |
| Database | requirements, documents, renewals |
| API | `/compliance` |
| Tests | Part of the registration test; integration tests of the platform |
| Build | Passes |
| Known issues | Delivered rules are unconfirmed |
| Pending | Legal review per state |
| Next | Marketplace and Catalogue |

### Phase 8

**Marketplace and Catalogue** – Done

| | |
| --- | --- |
| Completed | Categories, products, variants, SKU and barcode, prices per buyer group and quantity, coupons, full-text search, filters, availability by PIN code, moderation, reviews |
| Files | `apps/api/src/modules/catalogue.ts`, `packages/ui/src/screens/sales.tsx` |
| Database | categories, products, variants, prices, images, reviews, coupons, service areas |
| API | `/products`, `/categories`, `/search`, `/vendors`, `/coupons`, `/reviews` |
| Tests | `marketplace.int.spec.ts` |
| Build | Passes |
| Known issues | None known |
| Pending | None |
| Next | Customer Application |

### Phase 9

**Customer Application** – Done

| | |
| --- | --- |
| Completed | Storefront as an installable web app: registration, profile, addresses, shopping, services, orders, invoices, wallet, jars, subscriptions, contracts, warranties, support, saved and recently seen products |
| Files | `apps/customer-web` |
| Database | customers, addresses, favourites, preferences |
| API | `/customers`, `/users` |
| Tests | `purchase`, `offline`, `accessibility` specs |
| Build | Passes |
| Known issues | No self-service for data export and account deletion |
| Pending | None |
| Next | Cart, Checkout and Orders |

### Phase 10

**Cart, Checkout and Orders** – Done

| | |
| --- | --- |
| Completed | Cart with several sellers, server prices, reservation, suborders, four payment methods, cancellation, partial refunds, disputes |
| Files | `apps/api/src/modules/commerce.ts`, `payments.ts` |
| Database | carts, orders, vendor orders, items, reservations, histories |
| API | `/cart`, `/checkout`, `/orders`, `/vendor-orders` |
| Tests | `marketplace.int.spec.ts` with parallel buyers of the last item; `purchase.spec.ts` |
| Build | Passes |
| Known issues | One suborder ships from one warehouse |
| Pending | None |
| Next | Payments, Commission and Settlements |

### Phase 11

**Payments, Commission and Settlements** – Done, live provider pending

| | |
| --- | --- |
| Completed | Payment and payout ports with Razorpay and a development provider, commission, ledgers, invoices, credit notes, tax records, expenses, settlement, approval by a second person, verification, reconciliation |
| Files | `apps/api/src/modules/payments.ts`, `finance.ts`, `settlements.ts`, `packages/ui/src/screens/finance.tsx` |
| Database | payments, refunds, wallets, ledgers, invoices, settlements, payouts, reconciliation |
| API | `/payments`, `/refunds`, `/finance`, `/settlements`, `/seller-settlements`, `/payout-approvals`, `/payout-reconciliation` |
| Tests | `payouts.int.spec.ts`, `payouts.spec.ts` |
| Build | Passes |
| Known issues | The Razorpay adapters have never talked to a real account. GST on commission, TCS and TDS are not calculated |
| Pending | Razorpay and RazorpayX accounts, tax adviser |
| Next | RO Installation and Services |

### Phase 12

**RO Installation and Services** – Done

| | |
| --- | --- |
| Completed | Service catalogue, booking, tickets, assignment with reasons, visits, diagnosis, quotations with approval, work orders, parts, photos, completion with code, billing, feedback |
| Files | `apps/api/src/modules/services.ts`, `packages/ui/src/screens/service.tsx` |
| Database | service products, bookings, tickets, visits, diagnoses, quotations, work orders, parts, photos |
| API | `/service-bookings`, `/service-tickets`, `/service-quotations`, `/work-orders` |
| Tests | `services.int.spec.ts`, `services.spec.ts` |
| Build | Passes |
| Known issues | None known |
| Pending | None |
| Next | AMC and Warranty |

### Phase 13

**AMC and Warranty** – Done

| | |
| --- | --- |
| Completed | Plans, contracts, registered purifiers, visit schedule, reminders, automatic booking, renewal, refund of unused visits, service and part warranties |
| Files | `apps/api/src/modules/amc.ts` |
| Database | plans, contracts, assets, schedules, warranties |
| API | `/amc-plans`, `/amc-contracts`, `/warranties` |
| Tests | `services.int.spec.ts`, second test of `services.spec.ts` |
| Build | Passes |
| Known issues | None known |
| Pending | None |
| Next | Technician Management and Payouts |

### Phase 14

**Technician Management and Payouts** – Done

| | |
| --- | --- |
| Completed | Registration, verification, skills, areas, availability, jobs, share per job, ledger, statements; technician app with offline work |
| Files | `apps/api/src/modules/services.ts`, `settlements.ts`, `apps/technician-mobile` |
| Database | technicians, skills, availability, ledger |
| API | `/technicians`, `/technician-payouts` |
| Tests | `payouts.int.spec.ts`, `mobile.spec.ts` |
| Build | Passes |
| Known issues | See phase 11 for real transfers; phase 22 for phones |
| Pending | Payout provider |
| Next | Production and Quality |

### Phase 15

**Production and Quality** – Done

| | |
| --- | --- |
| Completed | Plants, lines, raw material, batches, laboratory results against limits, release, quarantine, rejection, certificates, recall, traceability in both directions |
| Files | `apps/api/src/modules/production.ts`, `packages/ui/src/screens/supply.tsx` |
| Database | units, lines, materials, batches, tests, parameters, certificates |
| API | `/production`, `/quality` |
| Tests | `distribution.int.spec.ts` |
| Build | Passes |
| Known issues | Limits are examples until a quality manager confirms them |
| Pending | Quality manager |
| Next | Inventory and Jar Management |

### Phase 16

**Inventory and Jar Management** – Done

| | |
| --- | --- |
| Completed | Warehouses, movements, reservations, transfers with differences, adjustments, alerts, jar register, deposits, returns, losses, refunds of deposits |
| Files | `apps/api/src/modules/inventory.ts`, `stock.ts` |
| Database | warehouses, inventory, transactions, transfers, jars, allocations, deposits |
| API | `/inventory`, `/warehouses`, `/jars` |
| Tests | `marketplace` and `distribution` integration tests; invariant check after all tests |
| Build | Passes |
| Known issues | None known |
| Pending | None |
| Next | Distribution and Supply Chain |

### Phase 17

**Distribution and Supply Chain** – Done

| | |
| --- | --- |
| Completed | Agreements with credit limits, price lists, bulk orders, approval with reservation, dispatch with route, vehicle and driver, challans, receipts with shortage and damage, invoices, balances, purchase orders |
| Files | `apps/api/src/modules/distribution.ts` |
| Database | relationships, orders, dispatches, receipts, routes, purchase orders |
| API | `/distribution`, `/distribution-orders`, `/dispatches`, `/goods-receipts` |
| Tests | `distribution.int.spec.ts`, `distribution.spec.ts` |
| Build | Passes |
| Known issues | Damaged goods are recorded and not invoiced; sending them back to the supplier has no transport document of its own. Replenishment warns, it does not order by itself |
| Pending | E-way bill provider |
| Next | Subscription Management |

### Phase 18

**Subscription Management** – Done

| | |
| --- | --- |
| Completed | Daily, every other day, weekly, monthly, chosen weekdays; pause, skip, change, holidays; automatic orders and payment; messages |
| Files | `apps/api/src/modules/subscriptions.ts` |
| Database | subscriptions, items, exceptions, occurrences, holidays |
| API | `/subscriptions` |
| Tests | `subscriptions.int.spec.ts` |
| Build | Passes |
| Known issues | The customer sets the rhythm freely; there are no predefined plans. No automatic card debit: wallet, cash or corporate credit |
| Pending | Provider mandate for card or UPI autopay, if wanted |
| Next | Delivery and Logistics |

### Phase 19

**Delivery and Logistics** – Done

| | |
| --- | --- |
| Completed | Partners, drivers, vehicles, assignment, routes, live position, handover code, photos, cash control, failures, returns, fees; rider app with offline work |
| Files | `apps/api/src/modules/deliveries.ts`, `apps/delivery-mobile` |
| Database | partners, vehicles, assignments, stops, proofs, returns, locations, fees |
| API | `/deliveries`, `/delivery-partners`, `/vehicles` |
| Tests | `marketplace.int.spec.ts`, `mobile.spec.ts` |
| Build | Passes |
| Known issues | Stops are ordered by hand |
| Pending | Maps provider, if route optimisation is wanted |
| Next | Notifications, Background Jobs and Cache |

### Phase 20

**Notifications, Background Jobs and Cache** – Done, live provider pending

| | |
| --- | --- |
| Completed | In-app messages, email, SMS and WhatsApp through one relay, editable texts, realtime, job queue and outbox in PostgreSQL, shared memory cache, private device cache, offline queue |
| Files | `apps/api/src/core`, `apps/api/src/modules/notifications.ts`, `packages/cache` |
| Database | notifications, jobs, outbox, schedules, preferences |
| API | `/notifications`, `/notification-templates`, `/platform`, WebSocket at */ws* |
| Tests | 21 cache tests, `platform.int.spec.ts`, `offline.spec.ts` |
| Build | Passes |
| Known issues | Messages leave the system only when a relay is connected. No push notifications on phones |
| Pending | Message relay and provider, DLT templates |
| Next | Analytics and Reports |

### Phase 21

**Analytics and Reports** – Done

| | |
| --- | --- |
| Completed | Eleven reports with period, grouping, chart, table and CSV; a dashboard for every role |
| Files | `apps/api/src/modules/reports.ts`, `packages/ui/src/reports.tsx` |
| Database | Reads only |
| API | `/reports`, `/dashboard` |
| Tests | Every report is run and exported; every role gets a dashboard |
| Build | Passes |
| Known issues | Reports read the main database; use a replica when they become slow |
| Pending | None |
| Next | Security and QA |

### Phase 22

**Security and QA** – Done, phones and outside test pending

| | |
| --- | --- |
| Completed | 65 unit, 50 integration, 19 browser tests; probes with every role; accessibility; load test; image and dependency scans; restore drill |
| Files | `apps/api/test`, `tests/e2e`, `scripts` |
| Database | Test databases |
| API | None |
| Tests | All pass, see [Test strategy](../testing/test-strategy.md) |
| Build | Passes |
| Known issues | Mobile screens are tested in a browser, not on phones |
| Pending | Devices, outside penetration test |
| Next | Deployment and Production |

### Phase 23

**Deployment and Production** – Prepared, blocked

| | |
| --- | --- |
| Completed | Container image, release and rollback workflows with approval gates, setup script and updater for an own server, five Vercel projects, monitoring rules, backup and restore scripts, guides |
| Files | `.github`, `infrastructure`, `apps/*/vercel.json`, `docs/deployment` |
| Database | None |
| API | None |
| Tests | All five apps build with the Vercel tool; image starts, migrates and stops cleanly; restore drill passes; server setup, updates, five kinds of bad release, rollback and reboot on an Ubuntu 24.04 test system |
| Build | Passes |
| Known issues | **Nothing is deployed.** Production smoke tests, domains and live recovery have not been possible |
| Pending | The own server, managed PostgreSQL, object storage, domains, provider accounts, approval for the first production deployment |
| Next | Operation and improvement |
