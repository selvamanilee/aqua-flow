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

For a first installation one virtual machine is enough: Ubuntu 24.04 or Debian 13, 2 CPUs, 4 GB memory, 40 GB disk. Caddy takes care of TLS, systemd runs the API and the worker as containers. The **database stays managed**: a server that fails must not take the data with it.

Two scripts do the work:

| Script | Does |
| --- | --- |
| `infrastructure/deployment/setup-server.sh` | Installs Podman and Caddy, creates the settings with random secrets, installs the services. Can be repeated at any time and never changes your settings |
| `aquaflow-update` (installed by it) | Looks every minute for a new release and brings it into service |

### Install

1. Create a DNS record `api.example.com` that points to the server. Open ports 80, 443 and your SSH port in the firewall, nothing else.
2. On the server, as a user who may use `sudo`:

   ```bash
   git clone https://github.com/OWNER/aqua-flow.git
   ```

   ```bash
   sudo aqua-flow/infrastructure/deployment/setup-server.sh --domain api.example.com
   ```

3. Fill in the values it names. Each one is explained under [Environment variables](environment-variables.md):

   ```bash
   sudo nano /etc/aquaflow/api.env
   ```

4. Images in the GitHub registry are private at first. Create a GitHub token that may only read packages, and sign in:

   ```bash
   sudo podman login ghcr.io --authfile /etc/aquaflow/registry.json
   ```

5. Run the command of step 2 again. It checks the settings, signs in to the database, and starts the services. Before the first release there is no image; then the services start by themselves within a minute after it.
6. Before the first release, copy these values from `/etc/aquaflow/api.env`:

   | Value | To |
   | --- | --- |
   | `FIELD_ENCRYPTION_KEY` | A password manager. Without it, stored account numbers are lost |
   | `WEB_PROXY_KEY` | The five [Vercel projects](vercel.md) |
   | `JWT_SECRET`, `JWT_REFRESH_SECRET`, `FIELD_ENCRYPTION_KEY`, `DIRECT_DATABASE_URL` | The GitHub environment [`production-database`](ci-cd.md#settings-in-github) |

7. After the first release, create the first administrator:

   ```bash
   sudo aqua-flow/infrastructure/deployment/create-admin.sh
   ```

**To try the server without payment accounts**, set `APP_ENV=preview`, `ALLOW_SANDBOX_PROVIDERS=true`, `PAYMENT_PROVIDER=sandbox` and `PAYOUT_PROVIDER=sandbox`, and leave the four `RAZORPAY…` values empty. No money moves then, and the console says so. Use a separate database for this, never the one of real customers.

To fill a trial with demo businesses, orders and accounts, run this once after the first release. It asks for one password for all demo accounts and refuses to run with `APP_ENV=production`. The web apps are public, so choose a password that is written nowhere in this repository:

```bash
sudo aqua-flow/infrastructure/deployment/create-demo.sh
```

| App | Accounts, each `@aquaflow.example` |
| --- | --- |
| Shop | `customer`, `customer2`, `corporate` |
| Admin | `admin`, `operations`, `finance` |
| Sellers | `manufacturer`, `water`, `seller` |
| Service providers | `service`, `servicedesk`, `servicestore` |
| Distributors | `distributor`, `wholesaler`, `dispatch` |

### How a release arrives

1. The [Release workflow](ci-cd.md) moves the tag `:production` to the new image.
2. Within a minute, `aquaflow-update` fetches it and checks the settings against the rules of the new release.
3. It starts the new API **beside** the running one, without visitors, and waits until it is healthy: settings complete, database reachable, migrations applied.
4. Only then the API and the worker restart with it. Caddy holds requests during this time, so visitors wait for one to three seconds and see no error.
5. If the check fails, the running release stays in service and the refused one is not tried again. The workflow reports after ten minutes that the release did not arrive, and the server says why:

   ```bash
   journalctl -u aquaflow-update -n 30 --no-pager
   ```

A [rollback](rollback.md) takes the same way.

### Daily work

| Task | Command |
| --- | --- |
| Apply changed settings, or try a refused release again | `sudo aquaflow-update --now` |
| State | `systemctl status aquaflow-api aquaflow-worker` |
| Logs | `journalctl -u aquaflow-api -f` |
| Which release runs | `curl https://api.example.com/health/live` |
| New version of these scripts | `git pull` in the folder, then the command of step 2 |

Settings are checked before the running services are touched. A wrong value therefore stops nothing.

Not covered by the scripts: updates of the operating system (turn on `unattended-upgrades`), the firewall, access by SSH, and the [daily backup](backup-recovery.md).

**Tested** on an Ubuntu 24.04 system with systemd and a private registry: installation, wrong password, missing settings, first release, update, a release that ends at once, one that hangs, one without its migration, one whose worker is broken, rollback, and a restart of the server. Under constant requests no request failed; the longest took 3.3 seconds. Not tested: a certificate for a real domain, because that needs a real server.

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
