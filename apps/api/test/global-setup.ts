import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { Client } from 'pg';
import { TEMPLATE_URL, workerUrl } from './database';

/** Every run starts from the real migrations, so a broken migration fails the suite. */
export default async function setup(config: { maxWorkers: number }): Promise<void> {
  const name = new URL(TEMPLATE_URL).pathname.slice(1);
  if (!/^\w+_test$/.test(name)) throw new Error('TEST_DATABASE_URL must point to a database whose name ends with _test');
  execFileSync('bash', [join(__dirname, '../scripts/reset-db.sh')], { env: { ...process.env, DATABASE_URL: TEMPLATE_URL }, stdio: 'pipe' });
  const admin = new URL(TEMPLATE_URL); admin.pathname = '/postgres';
  const client = new Client({ connectionString: admin.toString() });
  await client.connect();
  try {
    for (let i = 1; i <= Math.max(1, config.maxWorkers); i++) {
      const db = new URL(workerUrl(String(i))).pathname.slice(1);
      await client.query(`DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`);
      await client.query(`CREATE DATABASE "${db}" TEMPLATE "${name}"`);
    }
  } finally { await client.end(); }
}
