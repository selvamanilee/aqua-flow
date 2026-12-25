# Product requirements

## Purpose

AquaFlow brings the Indian drinking water trade onto one platform: households and offices buy water and purifiers, purifier owners book service, and bottlers, distributors and shops trade with each other. The same platform settles the money between them.

## People

| Group | Who | Main goal | App |
| --- | --- | --- | --- |
| Customers | Households, corporate customers | Water arrives when promised; a purifier is repaired once and stays repaired | customer-web |
| Sellers | Small sellers, retailers, wholesalers | List products, fulfil orders, be paid correctly | vendor-web |
| Makers | Manufacturers, water companies | Prove quality, plan production, supply distributors | distribution-web, vendor-web |
| Distributors | Distributors, warehouse and fleet managers | Order in bulk, move stock, keep track of jars | distribution-web |
| Service providers | Service companies and their managers | Plan technicians, quote, keep contracts | service-operations-web |
| Field staff | Technicians, delivery partners, drivers | See the next step, also without a signal | technician-mobile, delivery-mobile |
| Platform team | Operations, finance, compliance, support, service, distribution | Approve, watch, resolve, pay | admin-web |

The 22 roles are listed in [Roles and permissions](../security/rbac.md).

## Requirements

Each area names where it is built and tested. "E2E" means that a browser test walks through it with real API calls.

| # | Area | What it does | Evidence |
| --- | --- | --- | --- |
| 3.1 | Marketplace | Catalogue with retail, wholesale and distributor prices, search and filters, cart across several vendors, coupons, GST, delivery slots and areas, online payment, cash on delivery, corporate credit, reviews, returns through disputes | [Marketplace](../workflows/marketplace.md), E2E `purchase` |
| 3.2 | Purifier service | Installation, repair, filter change, water tests, quotations, parts, warranties, feedback, yearly contracts | [Purifier service](../workflows/ro-service.md), E2E `services`, `mobile` |
| 3.3 | Registration | Company, KYC, GST, bank, documents, review with corrections, suspension | [Registration](../workflows/registration-compliance.md), E2E `registration` |
| 3.4 | Compliance | Rules per business type and state, validity, reminders, expiry; every rule starts as *pending legal review* | [Compliance](../workflows/registration-compliance.md#compliance-rules) |
| 3.5 | Distribution | Agreements with credit limits, bulk orders, partial dispatch, receiving with shortage and damage, invoices | [Distribution](../workflows/distribution.md), E2E `distribution` |
| 3.6 | Small sellers | Own ledger, schedule and threshold, statements, payouts, holds | [Settlements](../workflows/settlements-payouts.md), E2E `payouts` |
| 3.7 | Production and quality | Plants, raw material, batches, lab tests with limits, release, recall | [Distribution](../workflows/distribution.md#production-and-quality) |
| 3.8 | Inventory and jars | Stock per warehouse and batch, reservations, transfers, damage, jar balance and deposits per customer | [Distribution](../workflows/distribution.md#stock-and-jars) |
| 3.9 | Subscriptions | Daily, alternate, weekly, monthly or chosen days, pause, skip, holidays, wallet or cash | [Marketplace](../workflows/marketplace.md#subscriptions) |
| 3.10 | Delivery | Partners, vehicles, zones, routes, handover code, photo, live position, failed attempts, cash handover | [Marketplace](../workflows/marketplace.md#delivery) |
| 3.11 | Finance | Invoices, tax, credit notes, expenses, receivables, commission, reports | [Settlements](../workflows/settlements-payouts.md) |

## Qualities

- **Correct money.** Amounts never pass through floating point. A payout counts as paid only after the provider confirms it.
- **Isolation.** No business and no customer can read another's data. Automated tests try it on every endpoint group.
- **Works in the field.** Riders and technicians keep working without a signal, and nothing counts as done before the server accepts it.
- **Accessible.** WCAG 2.1 AA in light and dark, tested automatically on web and mobile screens.
- **Plain operation.** One database, one container image, no separate cache or queue server.

## Left out on purpose

These are open decisions, not oversights. Talk to a tax or legal adviser where noted.

| Topic | Today | What is needed |
| --- | --- | --- |
| GST on commission, TCS and TDS | Not calculated | Rules from a tax adviser, then ledger entry types |
| E-invoicing and e-way bills | Not connected | A provider account |
| Compliance rules | Seeded as *pending legal review* | A legal review per state |
| KYC, GST and bank checks | A person verifies documents | A verification provider if wanted |
| Push notifications on phones | Not built; phones refresh while open, SMS and WhatsApp go out through a relay | Expo or Firebase credentials |
| Route optimisation | Stops are ordered by hand | A maps provider |
| Languages | English | Translations; texts for messages can already be changed in the admin console |
