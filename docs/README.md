# Documentation

| Read this | To find out |
| --- | --- |
| **Product** | |
| [Product requirements](sdd/prd.md) | Who AquaFlow is for, what it does and what is left out on purpose |
| [System design](sdd/sdd.md) | How requirements map to modules, tables, endpoints and tests |
| [Phase tracker](sdd/phase-tracker.md) | What is finished in each of the 23 phases, and what is blocked |
| **Architecture** | |
| [System architecture](architecture/system-architecture.md) | Parts, request flow, transactions, realtime |
| [Monorepo](architecture/monorepo.md) | Folders, packages, dependency rules, commands |
| [Background jobs](architecture/background-jobs.md) | Queue, outbox, schedules, failed jobs |
| [Decision records](architecture/adr/README.md) | Why things are the way they are |
| **Data and API** | |
| [Database design](database/database-design.md) | Principles, money, constraints, indexes, migrations |
| [Entity relationship diagrams](database/er-diagram.md) | Tables per domain (generated) |
| [Data dictionary](database/data-dictionary.md) | Every column (generated) |
| [API specification](api/README.md) | Conventions, errors, paging, idempotency, webhooks |
| [Endpoint reference](api/endpoints.md) | Every operation with its permission (generated) |
| **Security** | |
| [Security overview](security/security.md) | Controls and known limits |
| [Tenant isolation](security/multi-tenancy.md) | How one business is kept out of another's data |
| [Roles and permissions](security/rbac.md) | How access works; [full matrix](security/rbac-matrix.md) (generated) |
| **Workflows** | |
| [Marketplace](workflows/marketplace.md) | Cart to review, returns, subscriptions |
| [Purifier service](workflows/ro-service.md) | Booking to warranty, maintenance contracts |
| [Registration and compliance](workflows/registration-compliance.md) | Onboarding, documents, expiry |
| [Distribution](workflows/distribution.md) | Production, quality, bulk orders, stock, jars |
| [Settlements and payouts](workflows/settlements-payouts.md) | Ledgers, commission, approval, reconciliation |
| [Status machines](workflows/state-machines.md) | Every allowed status change (generated) |
| **Cache** | |
| [Server cache](cache/server-cache.md) | What may be shared, invalidation, stampedes |
| [Client cache](cache/client-cache.md) | What stays on a device, and when it goes |
| [Offline work](cache/offline-sync.md) | Queue, order, conflicts, what is never offline |
| **Running it** | |
| [Development with Podman](deployment/podman-development.md) | Local setup in minutes |
| [Environment variables](deployment/environment-variables.md) | Every setting |
| [Vercel](deployment/vercel.md) | The five web apps in one repository |
| [Demo on Vercel](deployment/vercel-demo.md) | Web apps, API and database without a server of your own |
| [Backend](deployment/backend.md) | API container, health, shutdown |
| [Worker](deployment/worker.md) | Running and scaling background work |
| [Managed PostgreSQL](deployment/managed-postgresql.md) | Requirements, pooling, roles |
| [Domains and DNS](deployment/domains-dns.md) | Names, certificates, cookies |
| [Mobile releases](deployment/mobile.md) | Expo builds and store preparation |
| [CI/CD](deployment/ci-cd.md) | Workflows, secrets, approval gates |
| [Release checklist](deployment/release-checklist.md) | Before, during and after a release |
| [Rollback](deployment/rollback.md) | Going back safely |
| [Production operations](deployment/production-operations.md) | Monitoring and what to do for each alert |
| [Backup and recovery](deployment/backup-recovery.md) | Backups, drills, disaster steps |
| **Quality** | |
| [Photo credits](photo-credits.md) | Where the photographs come from and their licences |
| [Test strategy](testing/test-strategy.md) | Levels, coverage of workflows, how to run |
