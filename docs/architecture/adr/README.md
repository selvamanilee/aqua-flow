# Decision records

Each record states a decision, why it was made and what it costs. A new decision gets a new number; a replaced one stays and links to its successor.

| No. | Decision |
| --- | --- |
| [001](001-modular-monolith.md) | One modular monolith instead of services |
| [002](002-monorepo.md) | One repository with small packages |
| [003](003-postgresql-prisma-and-money.md) | PostgreSQL with Prisma, money without floating point |
| [004](004-no-external-cache-or-queue-server.md) | No external cache or queue server |
| [005](005-sessions-and-same-origin-api.md) | Rotating sessions and a same-origin API |
| [006](006-tenant-isolation.md) | Tenant isolation in the data layer, row level security for everyone else |
| [007](007-console-screens-by-configuration.md) | Console screens described by configuration |
| [008](008-offline-work.md) | Offline work through an allow-list and ids chosen on the phone |
| [009](009-provider-ports.md) | Ports and development adapters for outside services |
| [010](010-one-image-and-a-moving-tag.md) | One image; production runs what the `production` tag points to |
| [011](011-one-version-of-react-and-native-libraries.md) | One version of React and of the native libraries |
