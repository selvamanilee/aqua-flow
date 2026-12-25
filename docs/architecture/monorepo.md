# Monorepo

pnpm workspaces manage the packages, Turborepo runs tasks in the right order and skips what has not changed.

```text
apps/
  api/                      NestJS: API, worker, migrations, seed
  customer-web/      :3000  Storefront and customer account
  admin-web/         :3001  Platform team
  vendor-web/        :3002  Sellers
  service-operations-web/ :3003  Service providers
  distribution-web/  :3004  Makers, distributors, warehouses
  delivery-mobile/          Riders (Expo)
  technician-mobile/        Technicians (Expo)
packages/
  types/         Roles, permissions, status lists
  validation/    Zod schemas for every request
  shared/        Money, pricing, tax, status machines, schedules
  cache/         LRU cache, device cache, offline queue
  api-client/    Typed fetch: tokens, refresh, idempotency
  auth/          Session provider for React and React Native
  ui/            Design system and console screens (web)
  mobile/        Theme, encrypted storage, offline work, screens (native)
  config/        TypeScript, ESLint, Next.js, Tailwind settings
infrastructure/  podman, postgres, storage, monitoring, deployment
tests/e2e/       Playwright tests against the whole system
docs/  scripts/  .github/
```

## Differences from the requested layout

| Change | Reason |
| --- | --- |
| `packages/mobile` added | Both field apps share theme, encrypted storage and offline work. It cannot live in `packages/ui`, which needs the browser ([ADR-002](adr/002-monorepo.md)) |
| `tests/e2e` added | Browser tests cross all apps and belong to none |

## Dependency rules

```mermaid
flowchart TD
  types --> validation --> shared
  types --> shared
  cache --> clientlib[api-client] --> auth
  shared --> ui & mobile
  auth --> ui & mobile
  ui --> web[5 web apps]
  mobile --> phones[2 mobile apps]
  shared & validation & cache --> api
```

Arrows point to the user of a package. Apps never import each other. `types`, `validation`, `shared`, `cache`, `api-client` and `auth` compile to `dist`; `ui` and `mobile` are compiled by the app that uses them.

## Versions

One version of React and of the native libraries is allowed in the whole repository. `overrides` in `pnpm-workspace.yaml` enforce it, because two copies of React break hooks and a native library must match the one compiled into the app ([ADR-011](adr/011-one-version-of-react-and-native-libraries.md)). Metro looks for packages in the workspace root as well as in the app; `metro.config.js` in both mobile apps sets this up.

`pnpm-lock.yaml` is committed, and CI installs with `--frozen-lockfile`.

## Commands

| Command | Does |
| --- | --- |
| `pnpm dev` | Everything in watch mode |
| `pnpm --filter @aquaflow/api dev` | One app |
| `pnpm build` | Builds packages, API and web apps |
| `pnpm lint`, `pnpm typecheck` | Static checks |
| `pnpm test`, `pnpm test:integration`, `pnpm test:e2e` | See [Test strategy](../testing/test-strategy.md) |
| `pnpm db:migrate`, `pnpm db:seed` | Database |
| `pnpm docs:generate` | Refreshes generated documents after an API or schema change |
| `pnpm check:policies` | No cache server, no credentials in the repository |
| `pnpm check:docs` | Links in documents lead somewhere |
| `pnpm check:migrations` | Schema and migrations match |
