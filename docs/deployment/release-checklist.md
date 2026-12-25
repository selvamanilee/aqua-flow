# Release checklist

## Before the first release

**Accounts and rights**

- [ ] `main` is protected, environments have reviewers ([CI/CD](ci-cd.md#settings-in-github))
- [ ] Vercel plan allows commercial use
- [ ] Two people have administrator access to every provider, with a second factor

**Infrastructure**

- [ ] Managed PostgreSQL 16 with point-in-time recovery ([guide](managed-postgresql.md))
- [ ] Private object storage bucket with versioning
- [ ] Container host for API and worker ([guide](backend.md), [own server](backend.md#on-your-own-server))
- [ ] Domains and certificates ([guide](domains-dns.md))
- [ ] All [variables](environment-variables.md); `FIELD_ENCRYPTION_KEY` also in a vault
- [ ] Prometheus reads `/metrics`, alerts reach a person
- [ ] A backup was made and restored ([guide](backup-recovery.md))

**Providers**

- [ ] Razorpay live keys and webhook; RazorpayX account with funds
- [ ] One real payment, one refund and one payout of ₹1–10, checked in both systems
- [ ] Message relay for SMS and email; templates registered (DLT)

**Legal and business** – these need qualified people, software cannot decide them

- [ ] Compliance rules confirmed or switched off per state and business type
- [ ] Tax adviser: GST on commission, TCS, TDS, invoice texts and numbers
- [ ] Rules for marketplaces and for holding customers' money (wallet, deposits, settlements)
- [ ] Terms, privacy notice, consent and retention under the DPDP Act, and the process for access and deletion requests, which is manual today
- [ ] Quality parameters and limits confirmed
- [ ] Commission rates, hold period, cancellation terms

**Security**

- [ ] Penetration test by an outside party
- [ ] Demo accounts do not exist: `SEED_DEMO` was never used there
- [ ] First administrator has signed in; if seed variables were used, they are removed
- [ ] The own address, not one of Vercel, appears in the audit log after signing in to a console

**Phones**

- [ ] Rider and technician apps tested on real devices ([guide](mobile.md))

## Every release

- [ ] CI is green on the commit
- [ ] New migrations are compatible with the running release
- [ ] New variables exist in production *before* the release
- [ ] Changes that people notice are announced to support
- [ ] Not on Friday evening, during a payout run, or when nobody can watch
- [ ] Tag: `git tag v1.2.3 && git push origin v1.2.3`
- [ ] Approve *production-database* after reading the list of migrations
- [ ] Approve *production*

## Smoke test after each release

| Check | Expected |
| --- | --- |
| `https://api…/health/live` | The commit of the release |
| `https://api…/health/ready` | 200 |
| Shop: PIN code, search, product | Products with prices |
| Sign in to each console | Dashboard with numbers |
| Admin → *Platform status* | Everything works, no failed jobs, no notice about development providers |
| Realtime | The bell connects, status 101 |
| Internal test customer: order with cash on delivery, then cancel | Order appears at the test seller, stock comes back |
| Error rate and memory for 30 minutes | As before |

If something is wrong: [Rollback](rollback.md). First restore the service, then look for the cause.
