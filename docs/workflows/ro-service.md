# Purifier service workflows

Browser tests: `tests/e2e/services.spec.ts`, `tests/e2e/mobile.spec.ts`.

## From booking to warranty

```mermaid
flowchart TD
  B[Customer books a service, day and slot] --> C[Provider confirms, ticket opens]
  C --> A[Dispatcher assigns a technician]
  A --> V[Technician starts the visit]
  V --> D[Diagnosis: readings, findings]
  D -- price as booked --> W[Work order]
  D -- more is needed --> Q[Quotation]
  Q -- customer approves --> W
  Q -- customer declines --> X[Only the visit charge is billed]
  W --> P[Parts from stock, photos]
  P --> O[Customer's code: job complete]
  O --> I[Invoice, payment, warranty, technician's share]
  I --> F[Feedback, or confirmed automatically after 48 hours]
```

### Rules

- **Booking** is possible up to 90 days ahead and only where the provider works.
- **Assignment.** The list shows for each technician why they fit or not: verified, skill, area, leave, already booked. The database allows one job per technician and slot.
- **Quotation.** Prices of parts come from the provider's catalogue before GST. Work beyond the booked price needs the customer's approval in their own app; the technician cannot approve it. Quotations end on their date.
- **Parts.** With a quotation, only approved parts and quantities can be used. Each use leaves the stock.
- **Completion** needs a photo of the finished work and the customer's code. After five wrong codes the job is locked.
- **Payment.** Cash is recorded by the technician, otherwise the customer pays online from the invoice.
- **Warranty.** On the service for the days set in the catalogue, on each part for its months, with its serial number.
- **Without a signal** the technician records diagnosis, work order, parts, photos and completion. Quotations need a connection ([Offline work](../cache/offline-sync.md)).

## Technician

1. The provider adds the technician with skills, areas and documents. The person gets access to technician-mobile.
2. The platform verifies identity and bank account. Without this no job can be assigned and nothing is paid.
3. For each finished job, the technician's share of the labour goes to their ledger, whether the customer pays now, later or through a contract.
4. Payout: [Settlements and payouts](settlements-payouts.md).

## Maintenance contracts (AMC)

```mermaid
stateDiagram-v2
  [*] --> PENDING_PAYMENT
  PENDING_PAYMENT --> ACTIVE: paid
  PENDING_PAYMENT --> CANCELLED
  ACTIVE --> EXPIRED: end date
  ACTIVE --> RENEWED: new contract follows
  EXPIRED --> RENEWED
  ACTIVE --> CANCELLED: provider ends it, unused visits are refunded
```

- The purifier is registered with brand, model and serial number.
- Visits are spread over the term. The customer is reminded a week before; the visit is booked three days before in their preferred slot.
- If booking fails, the visit is marked as missed and the provider is told.
- Visits under a contract cost nothing; parts as the plan says.
- A renewal continues on the day after the old contract ends.

## Service history

Customer, provider and technician see all earlier visits of a purifier with readings, parts and photos, each within their own access.
