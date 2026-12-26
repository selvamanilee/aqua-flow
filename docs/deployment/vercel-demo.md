# Demo on Vercel

The whole platform on Vercel, without a server of your own: to show it and to try it. **Not for real customers.** `APP_ENV=production` refuses these settings.

| Part | Where |
| --- | --- |
| Five web apps | Their [own projects](vercel.md) |
| API | Project `aquaflow-api`, one function in Singapore (`sin1`), <https://aquaflow-api.vercel.app> |
| Database | `aquaflow-db`, Neon from the Vercel Marketplace, free plan, Singapore |
| Payments and payouts | Sandbox. No money moves |

## What differs from a real installation

| Topic | On a server | In this demo |
| --- | --- | --- |
| Background jobs | A worker that always runs | Run after requests, and once a day |
| Live updates | Pushed at once | Pages look again every 45 seconds |
| Uploaded files | Object storage | In the database (`STORAGE_DRIVER=database`), at most about 4 MB per file |
| Server cache | Cleared everywhere at once | Up to 15 seconds old in other instances |
| Rate limits | Per address and instance | The same, but instances come and go, so they are weaker |
| Messages | Email, SMS, WhatsApp | Not sent. New visitors get no sign-up code and use the [demo accounts](backend.md) |

## Settings of the project `aquaflow-api`

`SERVERLESS=true`, `NODE_ENV=production`, `APP_ENV=preview`, `STORAGE_DRIVER=database`, `ALLOW_SANDBOX_PROVIDERS=true`, both providers `sandbox`, `DATABASE_POOL_MAX=5`, `CACHE_TTL_SECONDS=15`, `CACHE_STALE_SECONDS=15`, `PUBLIC_API_URL`, `WEB_CUSTOMER_URL`, `CORS_ORIGINS`, and the secrets of [every API](environment-variables.md#api-and-worker). The database adds `DATABASE_URL` by itself.

The web apps need `API_ORIGIN` and `NEXT_PUBLIC_FILES_ORIGIN` with the address of the API, `NEXT_PUBLIC_REALTIME_URL=off`, and the same `WEB_PROXY_KEY` as the API.

## Deploy a new version of the API

```bash
infrastructure/vercel/build-api.sh
```

```bash
vercel deploy --prebuilt --prod
```

A version with new migrations needs them first: run `pnpm --filter @aquaflow/api db:migrate` with `DIRECT_DATABASE_URL` set to the direct address of the database. Until then `/health/ready` answers `migrating`.

## Limits

- The free database plan has 1 GB of storage and 100 hours of computing a month. It sleeps when nobody visits; the first request after that takes a few seconds.
- Vercel's Hobby plan is for personal, non-commercial use.
