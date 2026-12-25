import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig } from 'prisma/config';

const local = join(__dirname, '../../.env');
if (existsSync(local)) process.loadEnvFile(local); // never replaces a value that is already set

// Migrations run over a direct connection; the application itself may use a pooled DATABASE_URL.
export default defineConfig({
  schema: 'prisma/schema',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: process.env.DIRECT_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgresql://aquaflow:aquaflow@localhost:5432/aquaflow' },
});
