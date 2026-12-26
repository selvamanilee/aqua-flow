# Environment variables

The template is [`.env.example`](../../.env.example). The API checks all values when it starts and names every problem at once.

| Environment | `NODE_ENV` | `APP_ENV` | Database | Providers |
| --- | --- | --- | --- | --- |
| Development | `development` | `development` | Local | Sandbox |
| Preview | `production` | `preview` | Its own, without real customers | Test keys, or sandbox with `ALLOW_SANDBOX_PROVIDERS=true` |
| Production | `production` | `production` | Managed | Live keys |

Never share a database, storage bucket or secret between environments.

## API and worker

Both processes get the same values.

| Variable | Production | Meaning |
| --- | --- | --- |
| `DATABASE_URL` | **required**, secret | Connection for queries; may go through a pooler |
| `DIRECT_DATABASE_URL` | with a transaction pooler, secret | Direct connection for `LISTEN` and migrations |
| `DATABASE_POOL_MAX` | 10 | Connections per process |
| `JWT_SECRET`, `JWT_REFRESH_SECRET` | **required**, secret | At least 32 characters, different: `openssl rand -hex 32` |
| `FIELD_ENCRYPTION_KEY` | **required**, secret | 64 hex characters: `openssl rand -hex 32`. Keep a copy in a vault: without it, stored account numbers are lost |
| `ACCESS_TOKEN_TTL_SECONDS`, `REFRESH_TOKEN_TTL_DAYS` | 900, 30 | Length of sessions |
| `CORS_ORIGINS` | **required** | Addresses of the five web apps, separated by commas. Needed for realtime |
| `COOKIE_DOMAIN`, `COOKIE_SAMESITE` | empty, `lax` | Leave as they are with the same-origin forwarding |
| `PUBLIC_API_URL` | **required** | `https://api.example.com`. Used in links to files |
| `WEB_CUSTOMER_URL` | **required** | `https://www.example.com`. Used in links in messages |
| `TRUST_PROXY_HOPS` | 1 | Number of proxies of your own in front of the API, usually Caddy or one load balancer. Do not count Vercel. Too high lets clients fake their address |
| `WEB_PROXY_KEY` | **required**, secret | At least 32 characters: `openssl rand -hex 32`. The same value in the API and in all web apps, which use it to [pass on the address of their visitors](vercel.md#how-a-request-reaches-the-api). To change it: set `new,old` in the API, then the new one in the web apps, then only the new one in the API |
| `RATE_LIMIT_PER_MINUTE`, `AUTH_RATE_LIMIT_PER_MINUTE` | 300, 30 | Per address of the visitor, and per instance |
| `CACHE_MAX_ENTRIES`, `CACHE_TTL_SECONDS`, `CACHE_STALE_SECONDS` | 5000, 300, 600 | [Server cache](../cache/server-cache.md) |
| `STORAGE_DRIVER` | `s3`, **required** | `local` and `database` are refused in production |
| `OBJECT_STORAGE_ENDPOINT`, `_REGION`, `_BUCKET` | **required** | From the provider |
| `OBJECT_STORAGE_ACCESS_KEY`, `_SECRET_KEY` | **required**, secret | Read and write for this bucket only |
| `OBJECT_STORAGE_PUBLIC_ENDPOINT` | if different | Address for browsers |
| `PAYMENT_PROVIDER`, `PAYOUT_PROVIDER` | `razorpay`, `razorpayx` | |
| `RAZORPAY_KEY_ID`, `_KEY_SECRET`, `_WEBHOOK_SECRET` | **required**, secret | From the Razorpay dashboard |
| `RAZORPAYX_ACCOUNT_NUMBER` | **required** for payouts | Account from which AquaFlow pays |
| `EMAIL_WEBHOOK_URL`, `SMS_WEBHOOK_URL`, `WHATSAPP_WEBHOOK_URL`, `MESSAGING_WEBHOOK_TOKEN` | needed for sign-up codes | [Messages](#message-relay) |
| `EXPOSE_DEV_CODES` | `false` | Refused in production |
| `ALLOW_SANDBOX_PROVIDERS` | `false` | `true` only for previews |
| `SETTLEMENT_HOLD_DAYS`, `DEFAULT_COMMISSION_RATE`, `PAYMENT_EXPIRY_MINUTES` | 2, 10, 30 | Business defaults |
| `WORKER_CONCURRENCY`, `WORKER_POLL_MS`, `WORKER_HEALTH_PORT` | 4, 5000, 4001 | [Worker](worker.md) |
| `RUN_WORKER_IN_API` | `false` | `true` runs jobs inside the API |
| `SERVERLESS` | `false` | `true` for a [demo on Vercel](vercel-demo.md). Refused in production |
| `METRICS_TOKEN` | recommended, secret | At least 16 characters. Without it `/metrics` is closed |
| `EXPOSE_API_DOCS` | `false` | `/api/docs` |
| `AUDIT_RETENTION_DAYS` | 2555 | At least 365 |
| `LOG_LEVEL` | `info` | |
| `RELEASE` | set by the image | Commit of the build |

## Web apps (Vercel)

| Variable | Apps | Secret | Meaning |
| --- | --- | --- | --- |
| `API_ORIGIN` | all | no, but server only | Where `/api/v1` is forwarded to. A production build stops without it |
| `WEB_PROXY_KEY` | all | **yes** | The same value as in the API. Without it, a production site answers 503 for everything that needs the API |
| `NEXT_PUBLIC_REALTIME_URL` | all | no | `https://api.example.com`. `off` when the host has no standing connections: pages then look again every 45 seconds |
| `NEXT_PUBLIC_FILES_ORIGIN` | all | no | Origin of the object storage, allowed for images |
| `NEXT_PUBLIC_SITE_URL` | customer | no | Own address, for search engines |
| `NEXT_PUBLIC_VENDOR_URL`, `NEXT_PUBLIC_SERVICE_URL`, `NEXT_PUBLIC_DISTRIBUTION_URL` | customer | no | Links for businesses |

> `NEXT_PUBLIC_` and `EXPO_PUBLIC_` values are built into the program that everybody downloads. Never put a secret there. A changed value takes effect with the next build.

## Mobile apps

`EXPO_PUBLIC_API_URL` per profile in `eas.json`.

## Message relay

The API sends a `POST` with `Authorization: Bearer <MESSAGING_WEBHOOK_TOKEN>`:

```json
{ "channel": "SMS", "to": "+919000000000", "subject": "Your AquaFlow code", "body": "123456 is your AquaFlow code. …" }
```

Any answer in the 200 range counts as accepted; everything else is tried again. The relay turns this into a call to your provider. In India, SMS needs registered templates (DLT) and WhatsApp needs approved ones; the subject line identifies the template. Without a relay, people cannot receive codes, so **no new customer can register in production**.

## Seed

`SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` (at least 12 characters) create the first administrator. Set them for one run, then remove them. `SEED_DEMO` is refused with `APP_ENV=production`. It creates the full demo world with at least 50 records in the main lists of every app; `SEED_DEMO_SIZE=small` creates the short version that the browser tests use.
