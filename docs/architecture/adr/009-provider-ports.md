# 009 Ports and development adapters for outside services

**Status:** accepted

| Port | Production adapter | Development adapter |
| --- | --- | --- |
| `PaymentGateway` | Razorpay | Sandbox: a page says that no money moves |
| `PayoutGateway` | RazorpayX | Sandbox: accounts that end in `0000` fail |
| `MessagingProvider` | HTTPS relay per channel (email, SMS, WhatsApp) | Records the message as `SIMULATED` |
| `StorageService` | Any S3-compatible storage | Local folder with signed links |

**Decision.** Business code only knows the port. Each payment and payout record stores the name of its provider. In production the API refuses to start with a sandbox or local adapter. A test installation with `NODE_ENV=production` can allow sandboxes with `ALLOW_SANDBOX_PROVIDERS=true`; every screen then says so.

Messages go to a relay by webhook because Indian SMS and WhatsApp providers differ by contract and template approval. The relay is a small function that the operator owns.

**Consequences.** The Razorpay adapters follow the public API and are covered by tests of signatures and mapping. They have **not** been run against a live account. Do that before going live; the [release checklist](../../deployment/release-checklist.md) has the steps.
