import { Controller, Get, Injectable, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { addDays, addMonths, amcVisitDates, assertTransition, fromMinor, isoDate, priceExclusive, todayIn, toMinor } from '@aquaflow/shared';
import * as v from '@aquaflow/validation';
import { AuditService } from '../core/audit.service';
import { customerId } from '../core/auth.guard';
import { CacheService } from '../core/cache.service';
import { asSystem, ctx } from '../core/context';
import { day, optionalDay } from '../core/crud';
import { docNo } from '../core/crypto';
import { AmcContract, AmcPlan, Db, inTx, lock, Payment, Prisma, Refund, Tx } from '../core/db';
import { badRequest, conflict, DomainError, found } from '../core/errors';
import { Filter, In, Input, Route } from '../core/http';
import { JobService } from '../core/jobs';
import { paginate } from '../core/list';
import { InvoiceService, LedgerService } from './finance';
import { NotificationService } from './notifications';
import { PaymentService } from './payments';
import { ServiceJobService } from './services';
import { VendorService } from './vendors';

const PLAN = { vendor: { select: { id: true, displayName: true, slug: true } }, serviceProduct: { select: { id: true, name: true } } } as const;

@Injectable()
export class AmcService {
  constructor(private readonly db: Db, private readonly payments: PaymentService, private readonly invoices: InvoiceService, private readonly ledger: LedgerService, private readonly services: ServiceJobService, private readonly notify: NotificationService, private readonly audit: AuditService, jobs: JobService) {
    payments.captured('AMC', (tx, p) => this.activate(tx, p));
    payments.onRefunded((tx, r, p) => this.onRefunded(tx, r, p));
    jobs.every(720, 'amc.visits', () => this.visits());
    jobs.every(720, 'amc.expiry', () => this.expiry());
  }
  private async open(tx: Tx, plan: AmcPlan, c: { customerId: string; address: Record<string, any>; startDate: string; preferredSlot: string; assets: { brand: string; model: string; serialNo?: string | null; installedAt?: Date | null; location?: string | null }[]; renewedFromId?: string }): Promise<{ contract: AmcContract; paymentId: string }> {
    const p = priceExclusive([{ quantity: 1, unitPrice: plan.price, gstRate: plan.gstRate }]);
    const endDate = addDays(addMonths(c.startDate, plan.durationMonths), -1);
    const contract = await tx.amcContract.create({ data: { tenantId: plan.tenantId, vendorId: plan.vendorId, customerId: c.customerId, planId: plan.id, contractNo: docNo('AMC'), startDate: day(c.startDate), endDate: day(endDate), price: p.subtotal, taxAmount: p.tax, total: p.total, address: c.address as Prisma.InputJsonValue, postalCode: c.address.postalCode, preferredSlot: c.preferredSlot, renewedFromId: c.renewedFromId, amcAssets: { create: c.assets.map((a) => ({ ...a, tenantId: plan.tenantId })) } } });
    const payment = await this.payments.create(tx, { customerId: c.customerId, purpose: 'AMC', referenceId: contract.id, method: 'ONLINE', amount: p.total, allocations: [{ tenantId: plan.tenantId, amount: p.total }] });
    await this.audit.record(tx, 'AmcContract.create', 'AmcContract', contract.id, { after: { plan: plan.name, total: p.total }, tenantId: plan.tenantId });
    return { contract, paymentId: payment.id };
  }
  buy(b: In<typeof v.amcContract>) {
    return inTx(this.db, async (tx) => {
      const a = found(await tx.customerAddress.findFirst({ where: { id: b.addressId, deletedAt: null } }), 'Address');
      if (b.startDate < todayIn() || b.startDate > addDays(todayIn(), 60)) throw badRequest('DATE_NOT_AVAILABLE', 'Start the contract within the next 60 days');
      const customer = customerId();
      return asSystem(async () => {
        const plan = found(await tx.amcPlan.findFirst({ where: { id: b.planId, active: true, vendor: { status: 'ACTIVE' } }, include: { vendor: { include: { vendorServiceAreas: { where: { kind: 'RO_SERVICE', active: true, postalCode: a.postalCode } } } } } }), 'Plan');
        if (!plan.vendor.vendorServiceAreas.length) throw badRequest('NOT_SERVICEABLE', `${plan.vendor.displayName} does not serve ${a.postalCode}`);
        const { id: _i, customerId: _c, createdAt: _a, updatedAt: _u, deletedAt: _d, isDefault: _f, ...address } = a;
        return this.open(tx, plan, { customerId: customer, address: JSON.parse(JSON.stringify(address)), startDate: b.startDate, preferredSlot: b.preferredSlot, assets: b.assets.map((x) => ({ ...x, installedAt: optionalDay(x.installedAt) })) });
      });
    });
  }
  renew(id: string, planId?: string) {
    return inTx(this.db, async (tx) => {
      await lock(tx, 'amc_contracts', id);
      const old = found(await tx.amcContract.findUnique({ where: { id }, include: { amcAssets: true } }), 'Contract');
      if (!['ACTIVE', 'EXPIRED'].includes(old.status)) throw conflict('NOT_RENEWABLE', 'Only an active or expired contract can be renewed');
      return asSystem(async () => {
        const pending = await tx.amcContract.findUnique({ where: { renewedFromId: id } });
        if (pending?.status === 'PENDING_PAYMENT') { const p = await tx.payment.findFirst({ where: { purpose: 'AMC', referenceId: pending.id, status: { in: ['PENDING', 'FAILED'] } } }); if (p) return { contract: pending, paymentId: p.id }; }
        if (pending && pending.status !== 'CANCELLED') throw conflict('ALREADY_RENEWED', 'This contract is already renewed');
        if (pending) await tx.amcContract.update({ where: { id: pending.id }, data: { renewedFromId: null } });
        const plan = found(await tx.amcPlan.findFirst({ where: { id: planId ?? old.planId, tenantId: old.tenantId, active: true } }), 'Plan');
        const next = addDays(isoDate(old.endDate), 1);
        return this.open(tx, plan, { customerId: old.customerId, address: old.address as Record<string, any>, startDate: next > todayIn() ? next : todayIn(), preferredSlot: old.preferredSlot, assets: old.amcAssets.map(({ brand, model, serialNo, installedAt, location }) => ({ brand, model, serialNo, installedAt, location })), renewedFromId: id });
      });
    });
  }
  /** Paid: the contract starts, its visits are planned and the income is recognised. */
  private async activate(tx: Tx, p: Payment): Promise<void> {
    await lock(tx, 'amc_contracts', p.referenceId);
    const c = await tx.amcContract.findUniqueOrThrow({ where: { id: p.referenceId }, include: { plan: true } });
    if (c.status !== 'PENDING_PAYMENT') { await this.payments.requestRefund(tx, p, { amount: p.amount.toFixed(2), reason: `Contract ${c.contractNo} was no longer open`, auto: true }); return; }
    await tx.amcContract.update({ where: { id: c.id }, data: { status: 'ACTIVE' } });
    await tx.amcSchedule.createMany({ data: amcVisitDates(isoDate(c.startDate), isoDate(c.endDate), c.plan.visits).map((d, i) => ({ tenantId: c.tenantId, contractId: c.id, sequence: i + 1, dueDate: day(d) })) });
    const { lines } = InvoiceService.lines([{ description: `${c.plan.name} (${isoDate(c.startDate)} to ${isoDate(c.endDate)})`, quantity: 1, unitPrice: c.price, gstRate: c.plan.gstRate }]);
    await this.invoices.issue(tx, { tenantId: c.tenantId, type: 'AMC', referenceId: c.id, customerId: c.customerId, billTo: c.address as Record<string, unknown>, lines, paid: p.amount });
    await this.ledger.income(tx, { vendorId: c.vendorId, entryType: 'AMC_INCOME', referenceType: 'AmcContract', referenceId: c.id, total: p.amount.toFixed(2), taxable: c.price.toFixed(2), label: `Contract ${c.contractNo}` });
    if (c.renewedFromId) await tx.amcContract.updateMany({ where: { id: c.renewedFromId, status: 'EXPIRED' }, data: { status: 'RENEWED' } }); // an active one keeps its visits until it ends
    await this.notify.notifyTenant(tx, c.tenantId, 'amc.manage', 'service.booked', { number: c.contractNo, service: c.plan.name, date: isoDate(c.startDate), slot: c.preferredSlot }, `/amc/${c.id}`);
    await this.audit.record(tx, 'AmcContract.activate', 'AmcContract', c.id, { after: { visits: c.plan.visits }, tenantId: c.tenantId });
  }
  /** Before payment anyone involved may cancel. Afterwards the provider ends the contract and unused visits are refunded pro rata. */
  cancel(id: string, reason: string) {
    return inTx(this.db, async (tx) => {
      await lock(tx, 'amc_contracts', id);
      const c = found(await tx.amcContract.findUnique({ where: { id }, include: { plan: true } }), 'Contract');
      if (ctx().mode === 'customer' && c.status !== 'PENDING_PAYMENT') throw conflict('CONTACT_PROVIDER', 'Contact support to end an active contract. Unused visits are refunded.');
      assertTransition('amc', c.status, 'CANCELLED');
      return asSystem(async () => {
        const payment = await tx.payment.findFirst({ where: { purpose: 'AMC', referenceId: id }, orderBy: { createdAt: 'desc' } });
        if (c.status === 'PENDING_PAYMENT') { if (payment) await tx.payment.updateMany({ where: { id: payment.id, status: { in: ['PENDING', 'FAILED'] } }, data: { status: 'CANCELLED' } }); }
        else {
          const booked = await tx.amcSchedule.count({ where: { contractId: id, status: 'BOOKED' } });
          if (booked) throw conflict('VISIT_BOOKED', 'Cancel or finish the booked visit first');
          await tx.amcSchedule.updateMany({ where: { contractId: id, status: { in: ['SCHEDULED', 'REMINDED', 'MISSED'] } }, data: { status: 'SKIPPED' } });
          const refund = fromMinor(Math.floor((toMinor(c.total) * Math.max(0, c.plan.visits - c.visitsUsed)) / c.plan.visits));
          if (payment && toMinor(refund) > 0) await this.payments.requestRefund(tx, payment, { amount: refund, reason: `Contract ${c.contractNo} ended: ${reason}` });
        }
        const after = await tx.amcContract.update({ where: { id }, data: { status: 'CANCELLED' } });
        await this.audit.record(tx, 'AmcContract.cancel', 'AmcContract', id, { before: { status: c.status }, after: { status: 'CANCELLED', reason }, tenantId: c.tenantId });
        return after;
      });
    });
  }
  /** Refunds of services and contracts come out of the provider's balance, with the commission on them returned. */
  private async onRefunded(tx: Tx, r: Refund, p: Payment): Promise<void> {
    if (p.purpose !== 'SERVICE' && p.purpose !== 'AMC') return;
    const inv = await tx.invoice.findUnique({ where: { type_referenceId: { type: p.purpose, referenceId: p.referenceId } } });
    if (!inv) return;
    const vendor = await tx.vendor.findUniqueOrThrow({ where: { tenantId: inv.tenantId } });
    const account = await this.ledger.vendorAccount(tx, vendor.id);
    const ref = { ...account, referenceType: 'Refund', referenceId: r.id };
    await this.ledger.post(tx, { ...ref, entryType: 'REFUND', direction: 'DEBIT', amount: r.amount, description: `Refund ${inv.invoiceNo}: ${r.reason}` });
    const c = await tx.commission.findUnique({ where: { referenceType_referenceId: { referenceType: p.purpose === 'AMC' ? 'AmcContract' : 'ServiceBooking', referenceId: p.referenceId } } });
    if (c) await this.ledger.post(tx, { ...ref, entryType: 'ADJUSTMENT', direction: 'CREDIT', amount: fromMinor(Math.round((toMinor(c.amount) * toMinor(r.amount)) / toMinor(p.amount))), description: `Commission returned ${inv.invoiceNo}` });
    await this.invoices.creditTx(tx, inv.id, r.amount, r.reason, true);
  }
  /** Reminds a week ahead and books the visit three days ahead in the customer's preferred slot. */
  private async visits(): Promise<void> {
    const today = todayIn();
    const due = await this.db.amcSchedule.findMany({ where: { status: { in: ['SCHEDULED', 'REMINDED'] }, dueDate: { lte: day(addDays(today, 7)) }, contract: { status: 'ACTIVE' } }, include: { contract: { include: { plan: true, customer: true } } }, take: 500 });
    for (const s of due) {
      const date = isoDate(s.dueDate);
      if (date <= addDays(today, 3)) {
        try { await inTx(this.db, (tx) => this.bookVisit(tx, s.id, date > today ? date : addDays(today, 1))); }
        catch (e) {
          if (!(e instanceof DomainError)) throw e;
          await inTx(this.db, async (tx) => { await tx.amcSchedule.updateMany({ where: { id: s.id, status: { in: ['SCHEDULED', 'REMINDED'] } }, data: { status: 'MISSED' } }); await this.notify.notifyTenant(tx, s.tenantId, 'amc.manage', 'service.status', { number: s.contract.contractNo, status: `visit ${s.sequence} could not be booked`, remarks: e.message }, `/amc/${s.contractId}`); });
        }
      } else if (s.status === 'SCHEDULED') await inTx(this.db, async (tx) => {
        const { count } = await tx.amcSchedule.updateMany({ where: { id: s.id, status: 'SCHEDULED' }, data: { status: 'REMINDED', remindedAt: new Date() } });
        if (count) await this.notify.notify(tx, [s.contract.customer.userId], 'amc.reminder', { number: s.contract.contractNo, plan: s.contract.plan.name, date }, { link: `/amc/${s.contractId}` });
      });
    }
  }
  private async bookVisit(tx: Tx, scheduleId: string, date: string, slot?: string) {
    const { count } = await tx.amcSchedule.updateMany({ where: { id: scheduleId, status: { in: ['SCHEDULED', 'REMINDED', 'MISSED'] } }, data: { status: 'BOOKED' } });
    if (!count) throw conflict('VISIT_NOT_OPEN', 'This visit is already booked or finished');
    const s = await tx.amcSchedule.findUniqueOrThrow({ where: { id: scheduleId }, include: { contract: { include: { plan: true } } } });
    if (s.contract.status !== 'ACTIVE') throw conflict('CONTRACT_NOT_ACTIVE', 'This contract is not active');
    return this.services.create(tx, { serviceProductId: s.contract.plan.serviceProductId, customerId: s.contract.customerId, address: s.contract.address as Record<string, any>, scheduledDate: date, slot: slot ?? s.contract.preferredSlot, amcScheduleId: s.id, notes: `Contract ${s.contract.contractNo}, visit ${s.sequence}` });
  }
  book(contractId: string, scheduleId: string, b: In<typeof v.reschedule>) {
    return inTx(this.db, async (tx) => { found(await tx.amcContract.findUnique({ where: { id: contractId } }), 'Contract'); return asSystem(async () => { found(await tx.amcSchedule.findFirst({ where: { id: scheduleId, contractId } }), 'Visit'); return this.bookVisit(tx, scheduleId, b.scheduledDate, b.slot); }); });
  }
  private async expiry(): Promise<void> {
    const today = todayIn();
    for (const c of await this.db.amcContract.findMany({ where: { status: 'ACTIVE', endDate: { in: [30, 7, 1].map((n) => day(addDays(today, n))) }, renewal: null }, include: { customer: true, plan: true } })) await inTx(this.db, (tx) => this.notify.notify(tx, [c.customer.userId], 'amc.expiring', { number: c.contractNo, plan: c.plan.name, date: isoDate(c.endDate) }, { link: `/amc/${c.id}` }));
    for (const c of await this.db.amcContract.findMany({ where: { status: 'ACTIVE', endDate: { lt: day(today) } }, include: { renewal: true }, take: 500 })) await inTx(this.db, async (tx) => {
      const { count } = await tx.amcContract.updateMany({ where: { id: c.id, status: 'ACTIVE' }, data: { status: c.renewal?.status === 'ACTIVE' ? 'RENEWED' : 'EXPIRED' } });
      if (count) { await tx.amcSchedule.updateMany({ where: { contractId: c.id, status: { in: ['SCHEDULED', 'REMINDED'] } }, data: { status: 'MISSED' } }); await this.audit.record(tx, 'AmcContract.expire', 'AmcContract', c.id, { tenantId: c.tenantId }); }
    });
    // Contracts nobody paid for do not stay open forever.
    for (const c of await this.db.amcContract.findMany({ where: { status: 'PENDING_PAYMENT', createdAt: { lt: new Date(Date.now() - 48 * 3_600_000) } }, take: 200 })) await this.cancel(c.id, 'Not paid in time');
  }
}

@ApiTags('AMC and warranties') @Controller('amc-plans')
export class AmcPlansController {
  constructor(private readonly db: Db, private readonly vendors: VendorService, private readonly cache: CacheService, private readonly audit: AuditService) {}
  @Get() @Route({ summary: 'Contract plans on offer', public: true, query: v.serviceQuery, returns: 'AmcPlan' }) list(@Filter() q: In<typeof v.serviceQuery>) { return asSystem(() => paginate(this.db.amcPlan, q, { where: { active: true, vendor: { status: 'ACTIVE', ...(q.postalCode && { vendorServiceAreas: { some: { kind: 'RO_SERVICE', active: true, postalCode: q.postalCode } } }) } }, search: ['name', 'vendor.displayName'], include: PLAN, orderBy: [{ price: 'asc' }, { id: 'asc' }] })); }
  @Get('mine') @Route({ summary: 'Plans of my business', can: ['amc.manage'], paged: true, returns: 'AmcPlan' }) mine(@Filter() q: v.ListQuery) { return paginate(this.db.amcPlan, q, { search: ['name'], filters: ['active'], sort: ['name', 'price'], include: PLAN }); }
  @Post() @Route({ summary: 'Create a plan', can: ['amc.manage'], body: v.amcPlan, returns: 'AmcPlan' })
  create(@Input() b: In<typeof v.amcPlan>) { return inTx(this.db, async (tx) => { const vendor = await this.vendors.mine(tx); found(await tx.serviceProduct.findUnique({ where: { id: b.serviceProductId } }), 'Service'); const row = await tx.amcPlan.create({ data: { ...b, tenantId: vendor.tenantId, vendorId: vendor.id } }); await this.audit.record(tx, 'AmcPlan.create', 'AmcPlan', row.id, { after: row }); await this.cache.invalidate(tx, 'services'); return row; }); }
  @Patch(':id') @Route({ summary: 'Change a plan; running contracts keep their terms', can: ['amc.manage'], body: v.amcPlan.partial(), returns: 'AmcPlan' })
  update(@Param('id', ParseUUIDPipe) id: string, @Input() b: Partial<In<typeof v.amcPlan>>) { return inTx(this.db, async (tx) => { const before = found(await tx.amcPlan.findUnique({ where: { id } }), 'Plan'); if (b.serviceProductId) found(await tx.serviceProduct.findUnique({ where: { id: b.serviceProductId } }), 'Service'); if (b.visits !== undefined && b.visits !== before.visits && (await tx.amcContract.count({ where: { planId: id, status: 'ACTIVE' } }))) throw conflict('PLAN_IN_USE', 'Create a new plan to offer a different number of visits'); const row = await tx.amcPlan.update({ where: { id }, data: b }); await this.audit.record(tx, 'AmcPlan.update', 'AmcPlan', id, { before, after: row, tenantId: row.tenantId }); await this.cache.invalidate(tx, 'services'); return row; }); }
}
@ApiTags('AMC and warranties') @Controller('amc-contracts')
export class AmcContractsController {
  constructor(private readonly db: Db, private readonly amc: AmcService, private readonly payments: PaymentService) {}
  @Get() @Route({ summary: 'Contracts: mine or of my business', can: ['amc.own', 'amc.manage', 'services.read'], paged: true, returns: 'AmcContract' }) list(@Filter() q: v.ListQuery) { return paginate(this.db.amcContract, q, { search: ['contractNo', 'customer.name'], filters: ['status', 'planId'], sort: ['endDate', 'total'], include: { plan: { select: { name: true, visits: true } }, vendor: { select: { displayName: true } }, customer: { select: { name: true, phone: true } } } }); }
  @Get(':id') @Route({ summary: 'One contract with purifiers and visits', can: ['amc.own', 'amc.manage', 'services.read'], returns: 'AmcContract' })
  async one(@Param('id', ParseUUIDPipe) id: string) {
    const c = found(await this.db.amcContract.findUnique({ where: { id }, include: { plan: true, vendor: { select: { displayName: true } }, customer: { select: { name: true, phone: true } }, amcAssets: true, amcSchedules: { orderBy: { sequence: 'asc' }, include: { serviceBooking: { select: { id: true, bookingNo: true, status: true, scheduledDate: true } } } }, renewal: { select: { id: true, contractNo: true, status: true } } } }), 'Contract');
    const payment = await asSystem(async () => this.db.payment.findFirst({ where: { purpose: 'AMC', referenceId: id }, orderBy: { createdAt: 'desc' }, select: { id: true, status: true, amount: true } }));
    return { ...c, payment };
  }
  @Post() @Route({ summary: 'Buy a contract; it starts once the payment is confirmed', can: ['amc.own'], body: v.amcContract, returns: 'AmcContract' }) async buy(@Input() b: In<typeof v.amcContract>) { const r = await this.amc.buy(b); return { ...r, payment: await this.payments.start(r.paymentId) }; }
  @Post(':id/renew') @Route({ summary: 'Renew a contract', can: ['amc.own'], body: v.amcRenew, returns: 'AmcContract' }) async renew(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.amcRenew>) { const r = await this.amc.renew(id, b.planId); return { ...r, payment: await this.payments.start(r.paymentId) }; }
  @Post(':id/cancel') @Route({ summary: 'Cancel a contract; unused visits are refunded', can: ['amc.own', 'amc.manage'], body: v.reason, returns: 'AmcContract', status: 200 }) cancel(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.reason>) { return this.amc.cancel(id, b.reason); }
  @Post(':id/visits/:scheduleId/book') @Route({ summary: 'Book a contract visit on a chosen date', can: ['amc.own', 'amc.manage'], body: v.reschedule, returns: 'ServiceBooking' }) book(@Param('id', ParseUUIDPipe) id: string, @Param('scheduleId', ParseUUIDPipe) scheduleId: string, @Input() b: In<typeof v.reschedule>) { return this.amc.book(id, scheduleId, b); }
}
@ApiTags('AMC and warranties') @Controller('warranties')
export class WarrantiesController {
  constructor(private readonly db: Db, private readonly audit: AuditService) {}
  @Get() @Route({ summary: 'Warranties: mine or given by my business', can: ['services.book', 'services.read', 'services.manage', 'orders.place'], paged: true, returns: 'Warranty' }) list(@Filter() q: v.ListQuery) { return paginate(this.db.warranty, q, { search: ['warrantyNo', 'description', 'serialNo', 'customer.name'], filters: ['kind'], sort: ['endDate'], include: { customer: { select: { name: true } }, tenant: { select: { name: true, serviceProducts: { where: { serviceType: 'REPAIR', active: true }, take: 1, select: { slug: true } } } } }, map: ({ tenant, ...w }) => ({ ...w, tenant: { name: tenant.name }, claimService: tenant.serviceProducts[0]?.slug ?? null, status: w.voidedAt ? 'VOID' : isoDate(w.endDate) < todayIn() ? 'EXPIRED' : 'ACTIVE' }) }); }
  @Get(':id') @Route({ summary: 'One warranty with its claims', can: ['services.book', 'services.read', 'services.manage', 'orders.place'], returns: 'Warranty' }) async one(@Param('id', ParseUUIDPipe) id: string) { return found(await this.db.warranty.findUnique({ where: { id }, include: { claims: { select: { id: true, bookingNo: true, status: true, scheduledDate: true } }, workOrder: { select: { workOrderNo: true } }, orderItem: { select: { productName: true, orderId: true } } } }), 'Warranty'); }
  @Post(':id/void') @Route({ summary: 'Void a warranty', can: ['services.manage'], body: v.warrantyVoid, returns: 'Warranty', status: 200 }) voidIt(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.warrantyVoid>) { return inTx(this.db, async (tx) => { const w = found(await tx.warranty.findUnique({ where: { id } }), 'Warranty'); if (w.voidedAt) return w; const row = await tx.warranty.update({ where: { id }, data: { voidedAt: new Date(), voidReason: b.reason } }); await this.audit.record(tx, 'Warranty.void', 'Warranty', id, { after: b, tenantId: w.tenantId }); return row; }); }
}
