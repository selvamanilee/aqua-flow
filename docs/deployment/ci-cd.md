# CI/CD

GitHub Actions in `.github/workflows`.

| Workflow | When | What |
| --- | --- | --- |
| `ci.yml` | Pull request, push to `main`, by hand | Policies and documents, lint, types, unit tests, migrations, integration tests, browser tests, mobile bundles, container image with smoke test and vulnerability scan |
| `security.yml` | Pull request, push to `main`, weekly | Known vulnerabilities in dependencies, CodeQL |
| `preview.yml` | Pull request | Five web apps on Vercel preview addresses |
| `release.yml` | Tag `v*`, by hand | Checks, image, migrations, backend, web apps |
| `rollback.yml` | By hand | Previous image, optionally previous web deployments |

Every job installs from the lockfile, has a time limit and the smallest token rights. Pull requests from forks get no secrets.

## The release

```mermaid
flowchart LR
  T[Tag v1.2.3] --> C[All checks of ci.yml]
  C --> I[Build and push both images, list new migrations]
  I --> A1{{Approval: production-database}}
  A1 --> D[Migrations]
  D --> A2{{Approval: production}}
  A2 --> B[Tag :production moves, host is told, wait until the release answers]
  B --> W[Five web apps: build, deploy, check the site and its way to the API]
```

A failing step stops everything after it. Because migrations are always compatible with the previous release, the old API keeps working when the release stops halfway.

## Settings in GitHub

**1. Main branch.** `main` exists. Two settings are left:

- *Settings → General → Default branch*: `main`
- *Settings → Rules → Rulesets → New ruleset → Import a ruleset*: choose [`protect-main.json`](../../.github/rulesets/protect-main.json), then *Create*

The rules allow changes only by pull request, require all checks of CI and Security, and forbid force pushes and deletion. The required checks are listed by name: when a job in a workflow gets another name, change the ruleset too, or every pull request waits forever.

As soon as two people work on the code, also require one approval. GitHub does not let you approve your own pull request, so one person alone would be locked out. A second ruleset for tags `v*` should let only maintainers create them.

**2. Environments** under *Settings → Environments*:

| Environment | Protection |
| --- | --- |
| `preview` | None |
| `production-database` | Required reviewers, only tags `v*` |
| `production` | Required reviewers, only tags `v*` and `main` |

> Without required reviewers there is **no approval**: a tag would go straight to production. Set them before the first tag. The approval of environments is free for public repositories; private ones need a paid GitHub plan.

**3. Secrets and variables**

| Name | Kind | Environment |
| --- | --- | --- |
| `VERCEL_TOKEN` | Secret | `preview`, `production` |
| `DIRECT_DATABASE_URL`, `JWT_SECRET`, `JWT_REFRESH_SECRET`, `FIELD_ENCRYPTION_KEY` | Secret | `production-database` |
| `API_DEPLOY_HOOK`, `WORKER_DEPLOY_HOOK` | Secret, optional | `production` |
| `VERCEL_ORG_ID` | Variable | Repository |
| `VERCEL_PROJECT_CUSTOMER`, `_ADMIN`, `_VENDOR`, `_SERVICE`, `_DISTRIBUTION` | Variable | Repository |
| `API_URL`, `CUSTOMER_URL`, `ADMIN_URL`, `VENDOR_URL`, `SERVICE_URL`, `DISTRIBUTION_URL` | Variable | `production` |

`VERCEL_ORG_ID` and the project ids are in `.vercel/project.json` after `vercel link`, or in the settings of the team and of each project.

**4. Deploy hooks.** A hook is an address that makes your host fetch `ghcr.io/<owner>/aquaflow-api:production` again. Most platforms offer one. On your own server, [`aquaflow-update`](backend.md#how-a-release-arrives) looks for it every minute, and the secrets stay empty.

**5. Images** in the GitHub registry are private at first. Give the container host a token that may only read packages.

## Rules for migrations

`pnpm check:migrations` fails when the schema differs from the migrations, or a published migration was changed. What it cannot check, reviewers do:

1. **Add first, remove later.** New columns are optional or have a default. Remove a column one release after the code stopped using it.
2. Create indexes on large tables with `CREATE INDEX CONCURRENTLY` in a migration of its own.
3. Fill large tables in steps by a job, not in the migration.

## Before you push

```bash
pnpm lint && pnpm typecheck && pnpm test:unit && pnpm test:integration && pnpm check:policies && pnpm check:docs
```
