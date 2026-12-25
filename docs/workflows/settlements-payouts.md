# Settlements and payouts

Browser test: `tests/e2e/payouts.spec.ts`. API tests: `apps/api/test/payouts.int.spec.ts`.

## Ledgers

Vendors, small sellers, technicians and delivery partners each have a ledger. Entries are added, never changed or deleted; a database trigger enforces it. A mistake is corrected by a new entry with a reason. The balance shown is stored for speed, and a test proves that it equals the sum of all entries.

### Example: an order of ₹1,180 with 18 % GST, paid online

| Entry in the seller's ledger | Credit | Debit |
| --- | ---: | ---: |
| Sale, including ₹180 GST that the seller owes the state | 1,180.00 | |
| Delivery charge | 40.00 | |
| Commission, 10 % of ₹1,000 before GST | | 100.00 |
| Delivery partner's fee | | 30.00 |
| **Payable** | **1,090.00** | |

With cash on delivery one more debit appears for the cash that the seller already has. The balance can then be negative: the seller owes the commission, and the next sales cover it.

Refunds after delivery debit the seller and return the commission share. Discounts paid by the platform are credited.

**Commission** is the rate times the value before GST. A rate agreed with one vendor comes first, then the rule for its business type, then the general rule, then `DEFAULT_COMMISSION_RATE`. The rate that applied is stored with the order.

> GST on the commission, and the tax collected or deducted at source by marketplaces (TCS, TDS), are **not calculated**. A tax adviser must define them before the first real settlement.

## From earnings to the bank

```mermaid
flowchart TD
  E[Entry in the ledger] --> H[Hold period, SETTLEMENT_HOLD_DAYS after delivery]
  H --> S[Statement: all entries that are ready]
  S -- below the minimum --> E
  S -- hold or bank account not verified --> O[On hold, with reason]
  S --> A[Waiting for approval]
  A -- a second person approves --> P[Approved]
  P -- a person with execute permission --> T[Processing: transfer is sent once]
  T --> C{What does the provider say?}
  C -- processed, same amount --> D[Succeeded, debit in the ledger]
  C -- failed --> F[Failed, can be tried again]
```

| Who | Schedule | Minimum |
| --- | --- | --- |
| Small seller | Daily, weekly, every two weeks or monthly, own choice | Own threshold |
| Vendor, technician, delivery partner | Weekly, on Monday | None |

Finance can also create statements at any time.

### What protects the money

1. **Two people.** The person who creates a statement cannot approve it. For automatic statements, any authorised person can.
2. **The approved account.** The account is stored with the approval. If it changes before the transfer, the transfer stops and a new approval is needed.
3. **Once only.** Each attempt has one key that the provider sees with every repetition.
4. **Only the provider confirms.** `SUCCEEDED` is set after asking the provider for state *and* amount. The database refuses it without a provider reference. A webhook only triggers this question.
5. **Holds.** Finance can stop payouts of a beneficiary with a reason.

## Reconciliation

A run compares each payout of a period with the provider:

| Result | Meaning | What to do |
| --- | --- | --- |
| Matched | Same state and amount | Nothing |
| Provider pending | The bank is still working | Wait; it is checked every 10 minutes |
| Mismatched | State or amount differ | Compare statement and bank, then correct with a ledger entry |
| Not found | The provider does not know it | Do not send again before the provider has confirmed in writing |

Differences are reported, never corrected silently. Payments of customers and refunds are confirmed one by one when they happen.

## Statements

Every beneficiary sees balance, amounts still in the hold period, statements and payouts, and downloads each statement as CSV. The report *Payouts* covers a period.

## Development

The sandbox provider moves no money and says so on every screen. Accounts ending in `0000` fail, to try that path.
