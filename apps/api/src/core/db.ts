import { Inject, Injectable, OnApplicationShutdown } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '../generated/prisma/client';
import { currentCtx } from './context';
import { env } from './env';
import { forbidden } from './errors';

export * from '../generated/prisma/client';
/** Injection token and type of the tenancy-enforcing client. */
export class Db extends PrismaClient {}
export type Tx = Prisma.TransactionClient;

const fieldsOf = (model: string): Record<string, string> => (Prisma as any)[`${model}ScalarFieldEnum`] ?? {};
const MODELS = Object.keys(Prisma.ModelName);
/** Owned by a user, shared, or infrastructure: access rules for these live in their service. */
const NOT_TENANT_SCOPED = new Set(['StoredFile', 'Notification', 'OutboxEvent', 'SupportTicket', 'Address']);
const TENANT_MODELS = new Set(MODELS.filter((m) => fieldsOf(m).tenantId && !NOT_TENANT_SCOPED.has(m)));
const TWO_PARTY_MODELS = new Set(MODELS.filter((m) => fieldsOf(m).supplierTenantId && fieldsOf(m).buyerTenantId));
const CUSTOMER_MODELS = new Set(['CustomerAddress', 'Cart', 'WishlistItem', 'Order', 'ServiceBooking', 'AmcContract', 'Warranty', 'JarAllocation', 'JarDeposit', 'Subscription', 'Wallet', 'Payment', 'Refund', 'Invoice', 'Dispute', 'CouponRedemption']);
const READS = new Set(['findUnique', 'findUniqueOrThrow', 'findFirst', 'findFirstOrThrow', 'findMany', 'count', 'aggregate', 'groupBy']);
export const isTenantScoped = (model: string): boolean => TENANT_MODELS.has(model) || TWO_PARTY_MODELS.has(model);

function scopeFor(model: string, operation: string): object | null {
  const c = currentCtx();
  if (!c || c.mode === 'system' || c.mode === 'platform' || c.mode === 'anonymous') return null;
  if (c.mode === 'customer') return CUSTOMER_MODELS.has(model) ? { customerId: c.customerId } : null;
  if (!c.tenantId) return isTenantScoped(model) ? { id: { in: [] } } : null; // fail closed
  if (model === 'Invoice' && READS.has(operation)) return { OR: [{ tenantId: c.tenantId }, { buyerTenantId: c.tenantId }] };
  if (TENANT_MODELS.has(model)) return { tenantId: c.tenantId };
  if (TWO_PARTY_MODELS.has(model)) return { OR: [{ supplierTenantId: c.tenantId }, { buyerTenantId: c.tenantId }] };
  return null;
}
function verifyCreate(model: string, data: any): void {
  const c = currentCtx();
  if (!c || (c.mode !== 'tenant' && c.mode !== 'customer')) return;
  for (const row of Array.isArray(data) ? data : [data]) {
    if (c.mode === 'tenant' && TENANT_MODELS.has(model) && row.tenantId !== c.tenantId) throw forbidden('This record belongs to another business');
    if (c.mode === 'tenant' && TWO_PARTY_MODELS.has(model) && ![row.supplierTenantId, row.buyerTenantId].includes(c.tenantId)) throw forbidden('This record belongs to another business');
    if (c.mode === 'customer' && CUSTOMER_MODELS.has(model) && row.customerId !== c.customerId) throw forbidden('This record belongs to another customer');
  }
}

/** Every query on an owned model is narrowed to the caller's tenant or customer, whatever the calling code asked for. */
export const tenancy = Prisma.defineExtension({
  name: 'tenancy',
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }) {
        const a: any = args ?? {};
        if (operation === 'create' || operation === 'createMany' || operation === 'createManyAndReturn') { verifyCreate(model, a.data); return query(a); }
        const scope = scopeFor(model, operation);
        if (operation === 'upsert') verifyCreate(model, a.create);
        if (!scope) return query(a);
        const and = a.where?.AND ? (Array.isArray(a.where.AND) ? a.where.AND : [a.where.AND]) : [];
        return query({ ...a, where: { ...a.where, AND: [...and, scope] } });
      },
    },
  },
});

export function createDb(url = env().DATABASE_URL, max = env().DATABASE_POOL_MAX): Db {
  const client = new PrismaClient({ adapter: new PrismaPg({ connectionString: url, max, connectionTimeoutMillis: 10_000, idleTimeoutMillis: env().SERVERLESS ? 5_000 : 30_000 }) });
  return client.$extends(tenancy) as unknown as Db;
}

/** Interactive transaction with bounded retries on deadlock or serialization failure. */
export async function inTx<T>(db: Db, fn: (tx: Tx) => Promise<T>, attempts = 4): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try { return await db.$transaction(fn, { timeout: 20_000, maxWait: 10_000 }); } catch (error: any) {
      const retryable = error?.code === 'P2034' || /40001|40P01|deadlock detected|could not serialize/.test(String(error?.message));
      if (!retryable || attempt >= attempts) throw error;
      await new Promise((r) => setTimeout(r, 20 * 2 ** attempt * (0.5 + Math.random())));
    }
  }
}
/** Row lock on one record. Table names are a closed set, never user input. */
export async function lock(tx: Tx, table: 'vendors' | 'seller_accounts' | 'technicians' | 'delivery_partners' | 'wallets' | 'orders' | 'vendor_orders' | 'payments' | 'payout_records' | 'service_bookings' | 'service_tickets' | 'service_work_orders' | 'amc_contracts' | 'subscriptions' | 'distribution_orders' | 'dispatches' | 'distributor_relationships' | 'corporate_accounts' | 'invoices' | 'coupons' | 'production_batches' | 'raw_materials' | 'delivery_assignments' | 'jar_allocations' | 'carts' | 'purchase_orders' | 'stock_transfers' | 'refunds' | 'disputes' | 'users', id: string): Promise<void> {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM ${Prisma.raw(`"${table}"`)} WHERE id = ${id}::uuid FOR UPDATE`);
}

@Injectable()
export class DbLifecycle implements OnApplicationShutdown {
  constructor(@Inject(Db) private readonly db: Db) {}
  async onApplicationShutdown(): Promise<void> { await this.db.$disconnect(); }
}
