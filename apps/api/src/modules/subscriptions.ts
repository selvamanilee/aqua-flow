import { Controller, Get, Injectable, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { addDays, assertTransition, isDeliveryDay, isoDate, todayIn, upcomingDeliveries } from '@aquaflow/shared';
import * as v from '@aquaflow/validation';
import { AuditService } from '../core/audit.service';
import { customerId } from '../core/auth.guard';
import { asSystem, ctx } from '../core/context';
import { crudController, day, optionalDay } from '../core/crud';
import { docNo } from '../core/crypto';
import { Db, inTx, lock, Prisma, Tx } from '../core/db';
import { badRequest, conflict, DomainError, found } from '../core/errors';
import { Filter, In, Input, Route } from '../core/http';
import { JobService } from '../core/jobs';
import { paginate } from '../core/list';
import { OrderService, PricingService } from './commerce';
import { NotificationService } from './notifications';

/** Orders are created the day before delivery, so vendors can plan and customers can still skip. */
const LEAD_DAYS = 1;
const FULL = { subscriptionItems: true, subscriptionSchedules: true } as const;
type Full = Prisma.SubscriptionGetPayload<{ include: typeof FULL }>;

@Injectable()
export class SubscriptionService {
  constructor(private readonly db: Db, private readonly orders: OrderService, private readonly pricing: PricingService, private readonly notify: NotificationService, private readonly audit: AuditService, jobs: JobService) {
    jobs.every(15, 'subscriptions.orders', () => this.generateDue());
    jobs.every(60, 'subscriptions.pauses', () => this.applyPauses());
  }
  async upcoming(tx: Tx | Db, s: Full, from: string, count: number): Promise<{ date: string; items: { variantId: string; quantity: number }[] }[]> {
    const holidays = s.skipHolidays ? new Set((await asSystem(async () => tx.holiday.findMany({ where: { tenantId: s.tenantId, date: { gte: day(from) } } }))).map((h) => isoDate(h.date))) : undefined;
    const skips = new Set(s.subscriptionSchedules.filter((x) => x.action === 'SKIP').map((x) => isoDate(x.date)));
    const dates = upcomingDeliveries({ frequency: s.frequency, startDate: isoDate(s.startDate), endDate: s.endDate && isoDate(s.endDate), weekdays: s.weekdays }, from, count, { holidays, skips, pausedFrom: s.pausedFrom && isoDate(s.pausedFrom), pausedUntil: s.pausedUntil && isoDate(s.pausedUntil) });
    return dates.map((date) => ({ date, items: this.itemsFor(s, date) }));
  }
  private itemsFor(s: Full, date: string) {
    const change = s.subscriptionSchedules.find((x) => x.action === 'QUANTITY' && isoDate(x.date) === date);
    return s.subscriptionItems.map((i) => ({ variantId: i.variantId, quantity: change?.quantity ?? i.quantity }));
  }
  /** The first date that can still be changed: anything earlier already has an order. */
  private async plan(tx: Tx, id: string): Promise<Full> {
    const s = await tx.subscription.findUniqueOrThrow({ where: { id }, include: { ...FULL, subscriptionOccurrences: { orderBy: { date: 'desc' }, take: 1 } } });
    const last = s.subscriptionOccurrences[0];
    const from = [addDays(todayIn(), LEAD_DAYS), last && addDays(isoDate(last.date), 1)].filter(Boolean).sort().pop()!;
    const [next] = await this.upcoming(tx, s, from, 1);
    return tx.subscription.update({ where: { id }, data: { nextDeliveryDate: next ? day(next.date) : null }, include: FULL });
  }
  private async check(tx: Tx, customer: string, items: { variantId: string; quantity: number }[], postalCode: string): Promise<{ vendorId: string; tenantId: string }> {
    const q = await this.pricing.quote(tx, { customerId: customer, lines: items, postalCode });
    const stop = q.issues.find((i) => !['OUT_OF_STOCK', 'BELOW_MINIMUM'].includes(i.code)); // today's stock does not matter for later deliveries
    if (stop) throw badRequest(stop.code, stop.message);
    const variants = await asSystem(async () => tx.productVariant.findMany({ where: { id: { in: items.map((i) => i.variantId) } }, select: { product: { select: { vendorId: true, tenantId: true } } } }));
    const vendors = new Map(variants.map((x) => [x.product.vendorId, x.product.tenantId]));
    if (vendors.size !== 1) throw badRequest('ONE_VENDOR', 'A subscription can contain products of one vendor. Create one subscription per vendor.');
    const [vendorId, tenant] = [...vendors][0];
    return { vendorId, tenantId: tenant };
  }
  private async address(tx: Tx, id: string) { const a = found(await tx.customerAddress.findFirst({ where: { id, deletedAt: null } }), 'Address'); const { id: _i, customerId: _c, createdAt: _a, updatedAt: _u, deletedAt: _d, isDefault: _f, ...address } = a; return { address: JSON.parse(JSON.stringify(address)) as Prisma.InputJsonObject, postalCode: a.postalCode }; }

  create(b: In<typeof v.subscription>) {
    return inTx(this.db, async (tx) => {
      const customer = customerId();
      if (b.startDate < addDays(todayIn(), LEAD_DAYS)) throw badRequest('DATE_NOT_AVAILABLE', 'The first delivery can be tomorrow at the earliest');
      const a = await this.address(tx, b.addressId);
      if (b.paymentMethod === 'CREDIT') { const c = await tx.customer.findUniqueOrThrow({ where: { id: customer }, include: { corporateAccount: true } }); if (!c.corporateAccount?.active) throw badRequest('NO_CREDIT', 'Credit is available to corporate customers only'); }
      const vendor = await this.check(tx, customer, b.items, a.postalCode);
      const { addressId: _a, items, startDate, endDate, ...data } = b;
      return asSystem(async () => {
        const row = await tx.subscription.create({ data: { ...data, ...a, ...vendor, customerId: customer, subscriptionNo: docNo('SUB'), startDate: day(startDate), endDate: optionalDay(endDate), subscriptionItems: { create: merge(items) } } });
        await this.audit.record(tx, 'Subscription.create', 'Subscription', row.id, { after: b, tenantId: vendor.tenantId });
        const planned = await this.plan(tx, row.id);
        if (!planned.nextDeliveryDate) throw badRequest('NO_DELIVERIES', 'This schedule has no delivery days. Change the dates.');
        await this.notify.notifyTenant(tx, vendor.tenantId, 'subscriptions.read', 'subscription.changed', { number: row.subscriptionNo, status: 'started' }, `/subscriptions/${row.id}`);
        return planned;
      });
    });
  }
  /** Locks the subscription, applies a change and recalculates the next delivery. */
  private change(id: string, action: string, fn: (tx: Tx, s: Full) => Promise<Prisma.SubscriptionUncheckedUpdateInput | void>) {
    return inTx(this.db, async (tx) => {
      await lock(tx, 'subscriptions', id);
      const s = found(await tx.subscription.findUnique({ where: { id }, include: FULL }), 'Subscription');
      if (['CANCELLED', 'COMPLETED'].includes(s.status)) throw conflict('SUBSCRIPTION_ENDED', 'This subscription has ended');
      const data = await fn(tx, s);
      return asSystem(async () => {
        if (data) await tx.subscription.update({ where: { id }, data });
        await this.audit.record(tx, `Subscription.${action}`, 'Subscription', id, { before: { status: s.status, frequency: s.frequency }, after: data ?? undefined, tenantId: s.tenantId });
        if (ctx().mode === 'customer') await this.notify.notifyTenant(tx, s.tenantId, 'subscriptions.read', 'subscription.changed', { number: s.subscriptionNo, status: action }, `/subscriptions/${id}`);
        else { const c = await tx.customer.findUniqueOrThrow({ where: { id: s.customerId } }); await this.notify.notify(tx, [c.userId], 'subscription.changed', { number: s.subscriptionNo, status: action }, { link: `/subscriptions/${id}` }); }
        return this.plan(tx, id);
      });
    });
  }
  update(id: string, b: In<typeof v.subscriptionUpdate>) {
    return this.change(id, 'updated', async (tx, s) => {
      const { items, addressId, endDate, ...data } = b;
      const a = addressId ? await this.address(tx, addressId) : {};
      if ((data.frequency ?? s.frequency) === 'CUSTOM' && !(data.weekdays ?? s.weekdays).length) throw badRequest('WEEKDAYS_REQUIRED', 'Choose at least one day');
      if (endDate && endDate < isoDate(s.startDate)) throw badRequest('END_BEFORE_START', 'The end date must be after the start date');
      if (items || addressId) { const x = await this.check(tx, s.customerId, items ?? s.subscriptionItems, (a as any).postalCode ?? s.postalCode); if (x.vendorId !== s.vendorId) throw badRequest('ONE_VENDOR', 'Choose products of the same vendor'); }
      if (items) { await tx.subscriptionItem.deleteMany({ where: { subscriptionId: id } }); await tx.subscriptionItem.createMany({ data: merge(items).map((i) => ({ ...i, subscriptionId: id })) }); }
      return { ...data, ...a, ...(endDate !== undefined && { endDate: endDate ? day(endDate) : null }) };
    });
  }
  pause(id: string, b: In<typeof v.subscriptionPause>) {
    return this.change(id, 'paused', async (_tx, s) => {
      if (b.from < todayIn()) throw badRequest('DATE_NOT_AVAILABLE', 'Pause from today or later');
      const now = b.from <= todayIn();
      if (now) assertTransition('subscription', s.status, 'PAUSED');
      return { pausedFrom: day(b.from), pausedUntil: optionalDay(b.until) ?? null, ...(now && { status: 'PAUSED' as const }) };
    });
  }
  resume(id: string) { return this.change(id, 'resumed', async (_tx, s) => { if (!s.pausedFrom) throw conflict('NOT_PAUSED', 'This subscription is not paused'); return { status: 'ACTIVE' as const, pausedFrom: null, pausedUntil: null }; }); }
  cancel(id: string, reason?: string | null) { return this.change(id, 'cancelled', async (_tx, s) => { assertTransition('subscription', s.status, 'CANCELLED'); return { status: 'CANCELLED' as const, cancelReason: reason, nextDeliveryDate: null, endDate: day(todayIn()) }; }); }
  exception(id: string, b: In<typeof v.subscriptionException>) {
    return this.change(id, b.action === 'SKIP' ? `skipping ${b.date}` : `changed for ${b.date}`, async (tx, s) => {
      if (b.date < addDays(todayIn(), LEAD_DAYS)) throw badRequest('TOO_LATE', 'Change a delivery at least one day ahead');
      if (await tx.subscriptionOccurrence.count({ where: { subscriptionId: id, date: day(b.date) } })) throw conflict('ALREADY_ORDERED', 'The order for this day already exists. Cancel the order instead.');
      if (!isDeliveryDay({ frequency: s.frequency, startDate: isoDate(s.startDate), endDate: s.endDate && isoDate(s.endDate), weekdays: s.weekdays }, b.date)) throw badRequest('NOT_A_DELIVERY_DAY', 'There is no delivery on this day');
      const key = { subscriptionId_date: { subscriptionId: id, date: day(b.date) } };
      if (b.action === 'CLEAR') await tx.subscriptionSchedule.deleteMany({ where: { subscriptionId: id, date: day(b.date) } });
      else await tx.subscriptionSchedule.upsert({ where: key, create: { subscriptionId: id, date: day(b.date), action: b.action, quantity: b.quantity }, update: { action: b.action, quantity: b.quantity ?? null } });
    });
  }

  /** Creates every order that is due. The unique occurrence per date makes this safe to run on many workers at once. */
  async generateDue(): Promise<{ generated: number; failed: number }> {
    const until = day(addDays(todayIn(), LEAD_DAYS));
    const due = await this.db.subscription.findMany({ where: { status: 'ACTIVE', nextDeliveryDate: { lte: until } }, select: { id: true }, orderBy: { nextDeliveryDate: 'asc' }, take: 1000 });
    const out = { generated: 0, failed: 0 };
    for (const { id } of due) { const r = await this.generate(id); if (r) out[r]++; }
    return out;
  }
  private async generate(id: string): Promise<'generated' | 'failed' | null> {
    try {
      return await inTx(this.db, async (tx) => {
        const d = await this.dueDate(tx, id);
        if (!d) return null;
        const { s, date, items } = d;
        const { order } = await this.orders.place(tx, { customerId: s.customerId, lines: items, address: s.address as Record<string, any>, paymentMethod: s.paymentMethod, deliverySlot: `${date} ${s.slot}`, source: 'SUBSCRIPTION', ignoreMinimum: true, notes: `Subscription ${s.subscriptionNo}` });
        await tx.subscriptionOccurrence.create({ data: { subscriptionId: id, date: day(date), status: 'GENERATED', orderId: order.id } });
        await this.plan(tx, id);
        return 'generated';
      });
    } catch (e) {
      if (!(e instanceof DomainError)) throw e; // technical problems are retried by the job queue
      return inTx(this.db, async (tx) => {
        const d = await this.dueDate(tx, id);
        if (!d) return null;
        await tx.subscriptionOccurrence.create({ data: { subscriptionId: id, date: day(d.date), status: 'FAILED', reason: e.message } });
        const c = await tx.customer.findUniqueOrThrow({ where: { id: d.s.customerId } });
        await this.notify.notify(tx, [c.userId], 'subscription.failed', { number: d.s.subscriptionNo, date: d.date, reason: e.message }, { link: `/subscriptions/${id}` });
        await this.notify.notifyTenant(tx, d.s.tenantId, 'subscriptions.read', 'subscription.failed', { number: d.s.subscriptionNo, date: d.date, reason: e.message }, `/subscriptions/${id}`);
        await this.plan(tx, id);
        return 'failed';
      });
    }
  }
  private async dueDate(tx: Tx, id: string) {
    await lock(tx, 'subscriptions', id);
    const s = await this.plan(tx, id); // recalculated under the lock: another worker may have been faster
    const date = s.nextDeliveryDate && isoDate(s.nextDeliveryDate);
    if (s.status !== 'ACTIVE' || !date || date > addDays(todayIn(), LEAD_DAYS)) { if (!date && s.status === 'ACTIVE' && s.endDate && isoDate(s.endDate) <= addDays(todayIn(), LEAD_DAYS)) await tx.subscription.update({ where: { id }, data: { status: 'COMPLETED' } }); return null; }
    return { s, date, items: this.itemsFor(s, date) };
  }
  private async applyPauses(): Promise<void> {
    const today = day(todayIn());
    await this.db.subscription.updateMany({ where: { status: 'ACTIVE', pausedFrom: { lte: today }, OR: [{ pausedUntil: null }, { pausedUntil: { gte: today } }] }, data: { status: 'PAUSED' } });
    // Resumed one day before the pause ends, because orders are created a day ahead. The planner still respects the window.
    const over = await this.db.subscription.findMany({ where: { status: { in: ['PAUSED', 'ACTIVE'] }, pausedUntil: { lte: today } }, select: { id: true } });
    for (const { id } of over) await inTx(this.db, async (tx) => { await lock(tx, 'subscriptions', id); await tx.subscription.update({ where: { id }, data: { status: 'ACTIVE' } }); await this.plan(tx, id); await tx.subscription.updateMany({ where: { id, pausedUntil: { lt: today } }, data: { pausedFrom: null, pausedUntil: null } }); });
    await this.db.subscription.updateMany({ where: { status: 'ACTIVE', endDate: { lt: today } }, data: { status: 'COMPLETED', nextDeliveryDate: null } });
  }
}
const merge = (items: { variantId: string; quantity: number }[]) => [...items.reduce((m, i) => m.set(i.variantId, (m.get(i.variantId) ?? 0) + i.quantity), new Map<string, number>())].map(([variantId, quantity]) => ({ variantId, quantity }));

@ApiTags('Subscriptions') @Controller('subscriptions')
export class SubscriptionsController {
  constructor(private readonly db: Db, private readonly subscriptions: SubscriptionService) {}
  private async names(rows: { subscriptionItems: { variantId: string }[] }[]) { const ids = [...new Set(rows.flatMap((r) => r.subscriptionItems.map((i) => i.variantId)))]; const list = await asSystem(async () => this.db.productVariant.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, product: { select: { name: true, slug: true } } } })); return new Map(list.map((x) => [x.id, `${x.product.name} - ${x.name}`])); }
  @Get() @Route({ summary: 'Subscriptions: mine, or of my business', can: ['subscriptions.own', 'subscriptions.read', 'subscriptions.manage'], paged: true, returns: 'Subscription' })
  async list(@Filter() q: v.ListQuery) { const page = await paginate(this.db.subscription, q, { search: ['subscriptionNo', 'customer.name'], filters: ['status', 'frequency'], sort: ['nextDeliveryDate'], include: { subscriptionItems: true, vendor: { select: { displayName: true } }, customer: { select: { name: true, phone: true } } } }); const names = await this.names(page.data); return { ...page, data: page.data.map((s) => ({ ...s, subscriptionItems: s.subscriptionItems.map((i: any) => ({ ...i, name: names.get(i.variantId) })) })) }; }
  @Get(':id') @Route({ summary: 'One subscription with upcoming and past deliveries', can: ['subscriptions.own', 'subscriptions.read', 'subscriptions.manage'], returns: 'Subscription' })
  async one(@Param('id', ParseUUIDPipe) id: string) {
    const s = found(await this.db.subscription.findUnique({ where: { id }, include: { ...FULL, vendor: { select: { displayName: true, slug: true } }, customer: { select: { name: true, phone: true } }, subscriptionOccurrences: { orderBy: { date: 'desc' }, take: 30 } } }), 'Subscription');
    const last = s.subscriptionOccurrences[0]; const from = [addDays(todayIn(), LEAD_DAYS), last && addDays(isoDate(last.date), 1)].filter(Boolean).sort().pop()!;
    const [upcoming, names] = await Promise.all([['ACTIVE', 'PAUSED'].includes(s.status) ? this.subscriptions.upcoming(this.db, s, from, 10) : [], this.names([s])]);
    return { ...s, upcoming, subscriptionItems: s.subscriptionItems.map((i) => ({ ...i, name: names.get(i.variantId) })) };
  }
  @Post() @Route({ summary: 'Start a subscription', can: ['subscriptions.own'], body: v.subscription, returns: 'Subscription' }) create(@Input() b: In<typeof v.subscription>) { return this.subscriptions.create(b); }
  @Patch(':id') @Route({ summary: 'Change products, frequency, address or end date', can: ['subscriptions.own'], body: v.subscriptionUpdate, returns: 'Subscription' }) update(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.subscriptionUpdate>) { return this.subscriptions.update(id, b); }
  @Post(':id/pause') @Route({ summary: 'Pause deliveries', can: ['subscriptions.own', 'subscriptions.manage'], body: v.subscriptionPause, returns: 'Subscription', status: 200 }) pause(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.subscriptionPause>) { return this.subscriptions.pause(id, b); }
  @Post(':id/resume') @Route({ summary: 'Resume deliveries', can: ['subscriptions.own', 'subscriptions.manage'], returns: 'Subscription', status: 200 }) resume(@Param('id', ParseUUIDPipe) id: string) { return this.subscriptions.resume(id); }
  @Post(':id/exceptions') @Route({ summary: 'Skip one delivery or change its quantity', can: ['subscriptions.own', 'subscriptions.manage'], body: v.subscriptionException, returns: 'Subscription', status: 200 }) exception(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.subscriptionException>) { return this.subscriptions.exception(id, b); }
  @Post(':id/cancel') @Route({ summary: 'End a subscription', can: ['subscriptions.own', 'subscriptions.manage'], body: v.optionalReason, returns: 'Subscription', status: 200 }) cancel(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.optionalReason>) { return this.subscriptions.cancel(id, b.reason); }
}
export const HolidaysController = crudController({ path: 'holidays', tag: 'Subscriptions', model: 'Holiday', label: 'holiday', read: ['subscriptions.read', 'subscriptions.manage'], write: ['subscriptions.manage'], schema: v.holiday, removable: true, list: { search: ['name'], sort: ['date'], orderBy: [{ date: 'asc' }] }, prepare: async (_tx, i) => ({ ...i, ...(i.date && { date: day(i.date) }) }) });
