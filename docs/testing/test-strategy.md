# Test strategy

Tests prove business rules, not lines of code. Most of them run against a real PostgreSQL, because locks, constraints and row level security are part of the behaviour.

| Level | Tool | Tests | What it proves |
| --- | --- | ---: | --- |
| Types and lint | TypeScript, ESLint | – | Shared schemas fit API, web and phone |
| Unit | Jest | 65 | Money, status machines, schedules, caches, offline queue, configuration |
| Integration and API | Jest, Supertest, PostgreSQL | 50 | Every workflow through HTTP, with roles, locks and jobs |
| Browser | Playwright | 19 | Workflows across apps as people do them, offline, accessibility |
| Mobile | Playwright on the web preview, native bundles in CI | part of the 19 | The screens of both phone apps |
| Load | `scripts/load-test.mjs` | – | Throughput and answer times |
| Security | Tests above, CodeQL, `pnpm audit`, Trivy | – | Isolation, sessions, known vulnerabilities |
| Recovery | `restore-drill.sh` | – | A backup can be used |

## Workflows and their tests

| Workflow | API test | Browser test |
| --- | --- | --- |
| Business registration to first sale | `platform`, `security` | `registration.spec.ts` |
| Water purchase to review | `marketplace` | `purchase.spec.ts` |
| Purifier installation to warranty | `services` | `services.spec.ts` |
| Maintenance contract | `services` | `services.spec.ts` |
| Company distribution, production, quality | `distribution` | `distribution.spec.ts` |
| Seller payout | `payouts` | `payouts.spec.ts` |
| Technician and delivery partner payout | `payouts` | `services.spec.ts` for the earnings |
| Subscriptions | `subscriptions` | – |
| Offline work | – | `offline.spec.ts`, `mobile.spec.ts` |

## Special tests

- **Nobody gets a server error.** For each kind of user, the test calls every reading address of the API: as a list, with a search text, and for one record. New endpoints are included without extra work.
- **Foreign data.** The same record ids are requested by another business and by another customer. The answer must be 404, for reading and writing.
- **Races.** Buyers compete for the last item, and requests with the same key arrive at the same time.
- **Books add up.** After each integration suite, `verify.sql` compares ledgers and wallets with their entries, statements with their items, and jars with their history, and looks for impossible stock and refunds. It is the same check that proves a restored backup.
- **Accessibility.** Main screens are checked against WCAG 2.1 AA in the light and dark theme with axe. Automatic checks find only part of the problems; a test with a screen reader is still needed.

## Run

| What | Command | Needs |
| --- | --- | --- |
| Unit | `pnpm test:unit` | – |
| Integration | `pnpm test:integration` | PostgreSQL with a database `aquaflow_test`. The role must be allowed to create databases |
| Browser | `pnpm build`, `pnpm build:mobile-preview`, `pnpm test:e2e` | PostgreSQL with `aquaflow_e2e`; free ports 3000–3006, 4000, 4001 |
| One browser test | `pnpm --filter @aquaflow/e2e exec playwright test purchase` | As above |
| Load | `pnpm load-test` | A running API with a high `RATE_LIMIT_PER_MINUTE` |

Browser tests start the built apps and a fresh demo database by themselves. Each test creates its own people and products, so they can run at the same time.

## Rules

1. A bug gets a test that fails first.
2. Tests use the public API or the screen, not internals. Time is moved by changing dates in the test database, not by waiting.
3. A test that fails now and then is a bug. Repair it; do not repeat or skip it.
4. No test talks to a real provider.

## Not covered yet

- Physical phones ([list](../deployment/mobile.md#test-on-real-devices))
- Live payment, payout and message providers
- Penetration test by an outside party
- Load against a production-like system with several servers
- Browsers other than Chromium
