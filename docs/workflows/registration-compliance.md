# Registration and compliance

Browser test: `tests/e2e/registration.spec.ts`.

## Registration

```mermaid
stateDiagram-v2
  [*] --> DRAFT: account, business type, owner
  DRAFT --> SUBMITTED: documents, GST, bank complete
  SUBMITTED --> UNDER_REVIEW
  UNDER_REVIEW --> CHANGES_REQUESTED: with a reason per item
  CHANGES_REQUESTED --> SUBMITTED
  UNDER_REVIEW --> REJECTED
  REJECTED --> SUBMITTED
  UNDER_REVIEW --> APPROVED: every item verified
  APPROVED --> ACTIVE: business opens its store
  ACTIVE --> SUSPENDED
  SUSPENDED --> ACTIVE
```

| Business type | As an individual | Works in |
| --- | --- | --- |
| Manufacturer, water company, distributor, wholesaler | No | distribution-web, vendor-web |
| Retailer | No | vendor-web |
| Small seller | Yes, with PAN and Aadhaar documents | vendor-web |
| RO service provider | No | service-operations-web |

1. The form creates business, legal entity, head office, warehouse and owner in one step.
2. The checklist shows what is missing. It depends on the business type and state. It must be complete before submitting.
3. A platform reviewer opens each document, then verifies or rejects it with a reason. **Approval is possible only when every item is verified.**
4. The applicant sees reasons next to each item, replaces what is wrong and submits again. All versions and decisions stay on record.
5. After approval, the owner activates the store.

**Bank account.** The number is encrypted, and screens show four digits. A changed account starts unverified again, and payouts stop until it is verified. Verification is a decision of a person today; a provider's test transfer can replace it.

**GSTIN, PAN and IFSC** are checked for their format only. AquaFlow does not query government systems; the reviewer compares them with the documents.

## Compliance rules

> Every rule is delivered with the status **pending legal review**. It is a starting point, not legal advice. Have a qualified person confirm for each state and business type which rules apply, then mark them as confirmed or switch them off.

A rule has a code, business type, country, state (`*` for all), *mandatory* or not, validity in months, days for reminders, legal basis and the state of the legal review. A rule for a state replaces the general rule with the same code.

| Delivered rule | For | Mandatory at start |
| --- | --- | --- |
| GST registration | All companies | Yes |
| FSSAI licence | Makers, distributors, wholesalers | Yes |
| FSSAI registration | Retailers, small sellers | No |
| BIS certification | Makers | No, the rules have changed over time |
| Legal Metrology | Makers | Yes |
| Water test report | Makers | Yes |
| Groundwater permission, pollution consent | Makers | No, depends on state and source |
| Trade licence | All | No |

Change them in the admin console under *Compliance → Requirements*. Changes apply to new reviews; existing approvals stay.

## Documents over time

- Reminders go out on the configured days before expiry, each once.
- An approved document stays valid until its replacement is approved, so a renewal causes no gap.
- After the date it is marked as expired, the business is told, and the compliance dashboard lists it. The platform decides about a suspension; it does not happen by itself, because a missing paper can have many reasons.

The history of each document shows who decided what and when.
