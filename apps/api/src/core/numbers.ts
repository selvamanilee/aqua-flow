import { randomUUID } from 'node:crypto';
import { Tx } from './db';

/** Gapless per-tenant, per-financial-year numbering, as tax invoices require. The row lock is held until commit. */
export async function nextTaxNumber(tx: Tx, tenantId: string, prefix: string, at = new Date()): Promise<string> {
  const year = at.getUTCMonth() >= 3 ? at.getUTCFullYear() : at.getUTCFullYear() - 1;
  const name = `${prefix}/${String(year).slice(2)}-${String(year + 1).slice(2)}`;
  const [row] = await tx.$queryRaw<{ value: number }[]>`
    INSERT INTO number_sequences (id, scope, name, value, created_at, updated_at) VALUES (${randomUUID()}::uuid, ${tenantId}, ${name}, 1, now(), now())
    ON CONFLICT (scope, name) DO UPDATE SET value = number_sequences.value + 1, updated_at = now() RETURNING value`;
  return `${name}/${String(row.value).padStart(5, '0')}`;
}
