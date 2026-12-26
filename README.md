# AquaFlow

A marketplace and operations platform for drinking water in India: people order jars and book purifier services; makers, distributors, shops, service companies, riders and technicians do their work in the same system.

| App | For | Port |
| --- | --- | ---: |
| `customer-web` | Customers: shop, services, subscriptions, wallet. Installable, readable offline | 3000 |
| `admin-web` | Platform team: approvals, finance, support, operations | 3001 |
| `vendor-web` | Retailers and small sellers | 3002 |
| `service-operations-web` | Purifier service companies | 3003 |
| `distribution-web` | Makers, distributors, warehouses | 3004 |
| `delivery-mobile`, `technician-mobile` | Riders and technicians, work without a signal | Expo |
| `api` | NestJS API and background worker | 4000 |

Built with TypeScript, Next.js, React Native (Expo), NestJS, Prisma and PostgreSQL. Jobs, events and notices between servers use PostgreSQL; caches live in the memory of each server and on each person's own device. No other server is needed.

## Start

You need Node.js 22, pnpm 10 and Podman.

```bash
cp .env.example .env && podman compose up -d && pnpm install
```

```bash
pnpm exec turbo run build --filter=@aquaflow/api && pnpm db:migrate && pnpm db:seed
```

```bash
pnpm dev
```

Open http://localhost:3000 and sign in as `customer@aquaflow.example`. All demo accounts and the password: [Development with Podman](docs/deployment/podman-development.md).

## State

The code of all 23 phases is written and tested. **The five web apps are on Vercel (`https://aquaflow-customer-web.vercel.app` and the consoles), but they show no data: the API and the database are not deployed yet.** Also, real payments, payouts and messages need accounts with providers. The delivered compliance rules need a legal review, and the tax on commissions a tax adviser. Details: [Phase tracker](docs/sdd/phase-tracker.md).

## Read on

| Question | Document |
| --- | --- |
| Everything | [Documentation index](docs/README.md) |
| How is it built? | [System architecture](docs/architecture/system-architecture.md), [decisions](docs/architecture/adr/README.md) |
| How do I put it online? | [Vercel](docs/deployment/vercel.md), [backend](docs/deployment/backend.md), [release checklist](docs/deployment/release-checklist.md) |
| How is data kept apart and safe? | [Tenant isolation](docs/security/multi-tenancy.md), [security](docs/security/security.md) |
| How is it tested? | [Test strategy](docs/testing/test-strategy.md) |

## Commands

| Command | Does |
| --- | --- |
| `pnpm lint`, `pnpm typecheck`, `pnpm test:unit` | Quick checks |
| `pnpm test:integration`, `pnpm test:e2e` | API and browser tests |
| `pnpm docs:generate` | API reference, diagrams, dictionary, permission matrix |
| `pnpm check:policies`, `pnpm check:docs`, `pnpm check:migrations` | Rules of this repository |
