# Development with Podman

## You need

- Node.js 22 and pnpm 10 (`corepack enable`)
- Podman 4.9 or newer with `podman compose` or `podman-compose`. On macOS and Windows: `podman machine init && podman machine start`

## Start

```bash
cp .env.example .env
```

```bash
podman compose up -d
```

```bash
pnpm install
```

```bash
pnpm exec turbo run build --filter=@aquaflow/api && pnpm db:migrate && pnpm db:seed
```

```bash
pnpm dev
```

| Address | What |
| --- | --- |
| http://localhost:3000 – 3004 | Customer, admin, vendor, service, distribution |
| http://localhost:4000/api/docs | API documentation |
| http://localhost:8333 | Object storage, S3 protocol |

The seed creates a demo world: bottlers, distributors, shops, service companies, customers, orders of the last weeks. All accounts use the password in `SEED_DEMO_PASSWORD`. The main lists of every app have at least 50 records; set `SEED_DEMO_SIZE=small` for a quicker start with a few of each.

| Sign in as | Where |
| --- | --- |
| `customer@aquaflow.example`, `corporate@aquaflow.example` | Customer |
| `admin@`, `operations@`, `finance@`, `compliance@`, `support@aquaflow.example` | Admin |
| `retailer@`, `seller@aquaflow.example` | Vendor |
| `service@aquaflow.example` | Service |
| `manufacturer@`, `water@`, `distributor@`, `warehouse@aquaflow.example` | Distribution |
| `9000040001` | Rider app |
| `9000050001` | Technician app |

By default the API runs the jobs itself (`RUN_WORKER_IN_API=true`) and writes files to `.storage`. Codes that would go out by SMS appear in the API's answer and on the screen (`EXPOSE_DEV_CODES=true`).

## Phone apps

```bash
pnpm --filter @aquaflow/delivery-mobile dev
```

Set `EXPO_PUBLIC_API_URL` to the address of your computer in the network. The apps contain native modules (encryption, camera), so they need a development build: see [Mobile releases](mobile.md).

## The whole backend in containers

This runs the production image with migrations, API, worker and object storage:

```bash
podman compose --profile app up -d --build
```

The API answers *503 not ready* until the migrations are complete, then recovers by itself. To fill this database with the demo world, run the seed from your computer as above.

## Useful

| Task | Command |
| --- | --- |
| Stop, keep data | `podman compose down` |
| Stop, delete data | `podman compose down -v` |
| Database shell | `podman compose exec postgres psql -U aquaflow` |
| New demo world | `podman compose down -v`, then start again from step 2 |

**If something fails**

- *Port 5432 is in use*: another PostgreSQL runs on your computer. Stop it or change the port in `podman-compose.yml` and `DATABASE_URL`.
- *Permission denied on a mounted file* with SELinux: the `:Z` in the compose file sets the label; keep it.
- *Build runs out of memory* on macOS: `podman machine set --memory 6144`.

The containers here are for development. **Production uses a managed PostgreSQL**, never this one.
