# Backend deployment

One image holds the API and the worker. It runs on any container host: a managed platform (Google Cloud Run, AWS ECS or App Runner, Azure Container Apps, Render, Railway, Fly.io) or your own server with Podman. Choose a region in India (Mumbai) for short ways and data at home.

## What the host must offer

| Need | Why |
| --- | --- |
| A process that runs all the time, at least one instance | WebSockets and `LISTEN` need a standing connection. Do not scale to zero |
| WebSocket support, idle timeout above 60 seconds | Realtime |
| Health check on `/health/ready` | Traffic only to instances that are ready |
| 30 seconds between SIGTERM and SIGKILL | Graceful stop |
| Secrets as environment variables | No secrets in the image |
| 1 GB memory, 1 CPU per API instance | 600 MB were used under load |

## The image

`infrastructure/podman/Containerfile`, target `runtime`: Node.js 22 slim, only production files, no package manager, user `node`, read-only file system possible with `/tmp` writable. A second target, `migrate`, holds the migration tool.

| Process | Command | Port | Health |
| --- | --- | --- | --- |
| API | default | 4000 | `/health/live`, `/health/ready` |
| Worker | `node --enable-source-maps dist/worker.js` | 4001 | `/` |
| Migrations | target `migrate`, runs once | – | Exit code |

```bash
podman build --format docker --build-arg RELEASE=$(git rev-parse HEAD) -f infrastructure/podman/Containerfile --target runtime -t aquaflow-api .
```

## Order of a deployment

1. Build and push both images.
2. Run migrations against the direct connection. **A person approves this step.**
3. Start the new API. The host sends traffic when `/health/ready` answers 200.
4. Start the new worker.
5. Deploy the web apps.

The [Release workflow](ci-cd.md) does this. Migrations never run by themselves when the API starts.

## Health

| Address | Answers 200 when | Use for |
| --- | --- | --- |
| `/health/live` | The process runs. Contains the release | Restart |
| `/health/ready` | The database answers and all migrations of this build are applied | Traffic |
| `/metrics` | With `Authorization: Bearer <METRICS_TOKEN>` | Prometheus |

## Stopping

On SIGTERM the API stops accepting connections, finishes running requests, closes sockets and the database pool, then exits with 0. The worker finishes its current jobs. A job that does not finish in time becomes free after its lock and runs again.

## On your own server

For a first installation one virtual machine is enough: Caddy for TLS, API and worker as systemd services through Quadlet. The **database stays managed**.

1. Install Podman 4.6 or newer and Caddy.
2. Copy `infrastructure/deployment/quadlet/*` to `/etc/containers/systemd/` and replace `OWNER` with the GitHub owner in lower case.
3. Create `/etc/aquaflow/api.env` with mode `0600`, owner root, with the [variables](environment-variables.md).
4. Sign in to the registry once if the image is private: `podman login ghcr.io`.
5. Copy `infrastructure/deployment/Caddyfile` to `/etc/caddy/` with your domain.
6. Start:

   ```bash
   systemctl daemon-reload && systemctl start aquaflow-api aquaflow-worker && systemctl reload caddy
   ```

7. Turn on updates: `systemctl enable --now podman-auto-update.timer`. For a fast release, change its schedule to every minute, or let the deploy hook run `podman auto-update`. If the new container does not become healthy, Podman goes back to the old image.

One server is one point of failure. Use two behind a load balancer when an outage of some minutes is not acceptable.

## Object storage

Any S3-compatible service: AWS S3, Cloudflare R2, Backblaze B2, DigitalOcean Spaces, and others.

- Private bucket, no public listing. All links are signed and end after minutes.
- A key that may only read, write and delete in this bucket.
- CORS is not needed: uploads go through the API.
- Turn on versioning, encryption and deletion of old versions after 90 days.

## Payment provider

1. Create live keys in the Razorpay dashboard and set the variables.
2. Add a webhook to `https://api.example.com/api/v1/payments/webhooks/razorpay` with the secret and the events `payment.captured`, `payment.failed`, `refund.processed`, `refund.failed`, `payout.processed`, `payout.failed`, `payout.reversed`.
3. Test with small real amounts: pay, refund, pay out. See the [release checklist](release-checklist.md#before-the-first-release).
