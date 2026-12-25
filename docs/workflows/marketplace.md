# Marketplace workflows

All status changes: [status machines](state-machines.md). Browser test: `tests/e2e/purchase.spec.ts`.

## Buying water

```mermaid
sequenceDiagram
  actor C as Customer
  participant W as customer-web
  participant A as API
  participant P as Payment provider
  actor V as Seller
  actor R as Rider
  C->>W: PIN code, products, basket
  W->>A: quote (current price, stock, area, coupon)
  C->>W: place order
  W->>A: checkout with expected total and key
  A->>A: price again, reserve stock, order + suborders + payment
  A->>P: open payment (after commit)
  C->>P: pays there
  P->>A: signed notification
  A->>P: really paid? how much?
  A->>V: new order
  V->>A: accept, pack, assign rider
  R->>A: start, hand over with the customer's code
  A->>A: stock, jars, invoice, ledgers, warranty, commission
  A-->>C: delivered; later a request for a review
```

### Rules

- **Price.** Retail prices contain GST. The API calculates; the browser only shows. If the total differs from the one the customer saw, the order is refused with the new total.
- **Several sellers.** One order, one payment, one suborder per seller. Each seller ships, invoices and is paid separately.
- **Stock** is reserved when the order is placed. Unpaid orders are cancelled after `PAYMENT_EXPIRY_MINUTES`, and their stock is free again. One warehouse ships the complete suborder.
- **Packing** fixes the batch of each item, first expiry first. A recall can therefore find the buyers.
- **Jars.** The deposit is charged only for jars beyond those the customer holds. Deposits carry no tax.
- **Coupons** of a seller reduce that seller's part. Coupons of the platform are refunded to the sellers.

### Payment methods

| Method | When it counts as paid |
| --- | --- |
| Online | When the provider confirms state and amount |
| Wallet | At once, within the balance |
| Cash on delivery | At handover. The rider confirms the exact amount and owes it to the seller until handed in |
| Corporate credit | At delivery the amount is invoiced, within the credit limit |

### Cancelling and returning

| Situation | What happens |
| --- | --- |
| Customer or seller cancels before dispatch | Stock is released, paid money is refunded, also for a single suborder |
| Seller rejects | The same, with a reason for the customer |
| Failed attempt | The rider records a reason. The seller plans a new attempt, or confirms the return and decides whether goods go back to stock; then the refund follows |
| Problem after delivery | The customer opens a dispute with photos. Support decides. A refund is charged to the seller, and the commission on it is returned |

A refund is complete only when the provider confirms it. Refunds into the wallet are immediate.

## Delivery

1. The dispatcher assigns a partner and a vehicle, orders the stops of a route and sees who has started.
2. The customer sees the code after the rider has started. The rider's app shows address, phone, goods, jars to collect and cash.
3. The code is checked by the server. After five wrong codes the handover is locked and the dispatcher is asked.
4. The position is shared only between start and handover, and deleted after 30 days.
5. The partner's fee goes to their ledger. Cash that was collected is tracked until it is handed in.

## Subscriptions

Daily, every other day, weekly, monthly or on chosen weekdays, from one seller per subscription.

- The order for a day is created one day ahead, with the prices of that moment, paid from the wallet, in cash or on corporate credit.
- The customer can pause, skip a day, change quantities or address until then. Holidays of the seller and of the platform are left out.
- If an order cannot be created (no balance, no stock), customer and seller are told, the day is recorded as failed, and the next day is tried as planned.
- One unique record per subscription and day prevents doubles, however many workers run.

## Selling

A seller creates a product with variants, prices per buyer group and quantity, images and a warranty. The platform approves it once. Only active sellers with approved products appear in the shop. Suspending a seller removes the store at once and keeps running orders visible.
