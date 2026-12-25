# Distribution workflows

Browser test: `tests/e2e/distribution.spec.ts`. API tests: `apps/api/test/distribution.int.spec.ts`.

## Production and quality

```mermaid
flowchart LR
  M[Raw material] --> B[Batch on a line]
  B --> Q{Laboratory: every mandatory parameter tested and inside its limits?}
  Q -- yes --> R[Released: certificate, stock on sale]
  Q -- no --> H[Quarantine or rejected]
  R -. problem found later .-> C[Recall]
```

- Starting a batch consumes raw material at its average cost.
- Finished goods stay **out of sellable stock** until quality releases them.
- Parameters such as TDS, pH, turbidity, coliforms or E. coli have limits and are mandatory or optional. The delivered limits are examples in the range of IS 10500 and IS 14543. Your quality manager must confirm them.
- Measured values decide. Nobody can release a batch that fails.
- A **recall** revokes the certificate, blocks what is still in stock and lists the deliveries that contain the batch, or, where goods were not picked by batch, deliveries of the product during its time on sale.

## Bulk orders

```mermaid
sequenceDiagram
  actor B as Buyer
  actor S as Supplier
  participant A as API
  S->>A: agreement: discount, credit limit, payment days
  B->>A: accept agreement
  B->>A: order from the supplier's price list
  S->>A: approve, choose warehouse
  A->>A: credit check, reserve stock
  S->>A: plan dispatch: vehicle, driver, route, batches
  S->>A: truck leaves, delivery challan
  A->>A: stock leaves the supplier
  B->>A: count: received, damaged, missing
  A->>A: good units into the buyer's stock, invoice for these only
  B->>S: payment
  A->>A: buyer's debt goes down
```

- **Chain.** Company to distributor, distributor to wholesaler or retailer: the same process on each level.
- **Credit.** Open invoices, approved orders and the new order together must stay within the limit.
- **Partial dispatches** are possible. The order closes when nothing is on its way and everything is received.
- **Shortage and damage** stay on record, are not invoiced and are reported to the supplier.
- **Tax.** Prices are before GST. Same state: CGST and SGST; different state: IGST.
- **Replenishment.** Items below their alert level are marked in the stock list and reported to the warehouse. Received goods become products of the buyer with their own prices.
- **Purchases** from suppliers outside AquaFlow use purchase orders with their own receipts.

## Stock and jars

| Term | Meaning |
| --- | --- |
| On hand | Physically there |
| Reserved | Promised to orders, part of *on hand* |
| Available | On hand minus reserved |
| Damaged | Set aside, not for sale |

Every change is a movement with type, quantity, reference and person. The balance can always be rebuilt from the movements. Transfers between warehouses move in two steps, sent and received, and differences are recorded. Changes lock the rows in a fixed order, so parallel orders neither oversell nor block each other.

**Returnable jars** are counted per customer: issued, returned, lost or damaged, outstanding. Deposits are held for outstanding jars and paid back when they return, never while they are still out. A lost or broken jar is charged against the deposit, never above it.

## Routes and fleet

Routes group postal codes. Dispatches get a route, vehicle and driver; stops have an order. Vehicles carry capacity and the date on which the insurance ends. The driver of a bulk dispatch works with the printed challan; the rider app shows deliveries to customers only.
