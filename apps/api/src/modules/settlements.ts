import { Controller, Get, Injectable, Param, ParseUUIDPipe, Patch, Post, Res, Type } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { randomUUID } from 'node:crypto';
import { assertTransition, fromMinor, parseDate, todayIn, toMinor } from '@aquaflow/shared';
import type { BeneficiaryType, Permission } from '@aquaflow/types';
import * as v from '@aquaflow/validation';
import { AuditService } from '../core/audit.service';
import { userId } from '../core/auth.guard';
import { asSystem, ctx } from '../core/context';
import { decryptField, docNo } from '../core/crypto';
import { sendCsv } from '../core/csv';
import { Db, inTx, lock, PayoutRecord, PayoutSchedule, PayoutStatus, ReconciliationStatus, SettlementStatus, Tx } from '../core/db';
import { env } from '../core/env';
import { badRequest, conflict, forbidden, found } from '../core/errors';
import { Filter, IdParam, In, Input, Route } from '../core/http';
import { JobService } from '../core/jobs';
import { paginate } from '../core/list';
import { LEDGERS, LedgerService } from './finance';
import { NotificationService } from './notifications';
import { PaymentService, PayoutGateway, RazorpayXPayouts, SandboxPayouts } from './payments';

interface Payee { tenantId: string; name: string; userIds: string[]; minPayout: string; hold: string | null; bank: { holder: string; enc: string; last4: string; ifsc: string } | null }
const STATEMENT_STATUS: Record<PayoutStatus, SettlementStatus> = { PENDING_APPROVAL: 'PENDING_APPROVAL', ON_HOLD: 'ON_HOLD', APPROVED: 'APPROVED', PROCESSING: 'PROCESSING', SUCCEEDED: 'PAID', FAILED: 'FAILED', CANCELLED: 'CANCELLED' };

@Injectable()
export class SettlementService {
  readonly gateway: PayoutGateway = env().PAYOUT_PROVIDER === 'razorpayx' ? new RazorpayXPayouts() : new SandboxPayouts();
  constructor(private readonly db: Db, private readonly ledger: LedgerService, private readonly audit: AuditService, private readonly notify: NotificationService, private readonly jobs: JobService, payments: PaymentService) {
    jobs.register('payout.send', (p) => this.send(p.payoutId));
    jobs.every(10, 'payouts.poll', () => this.poll());
    jobs.every(1440, 'settlements.scheduled', () => this.scheduled());
    payments.onPayoutEvent(async (ref) => { const p = await this.db.payoutRecord.findUnique({ where: { providerPayoutId: ref } }); if (p) await this.verify(p.id); });
  }

  private async payee(tx: Tx | Db, type: BeneficiaryType, id: string): Promise<Payee> {
    if (type === 'VENDOR' || type === 'SELLER') {
      const account = type === 'SELLER' ? found(await tx.sellerAccount.findUnique({ where: { id } }), 'Seller account') : null;
      const vendor = found(await tx.vendor.findUnique({ where: { id: account?.vendorId ?? id }, include: { vendorBankAccounts: { where: { isPrimary: true, status: 'VERIFIED' } } } }), 'Vendor');
      const members = await tx.membership.findMany({ where: { tenantId: vendor.tenantId, status: 'ACTIVE', user: { userRoles: { some: { tenantId: vendor.tenantId, role: { rolePermissions: { some: { permission: { code: 'settlements.read' } } } } } } } }, select: { userId: true } });
      const b = vendor.vendorBankAccounts[0];
      return { tenantId: vendor.tenantId, name: vendor.displayName, userIds: members.map((m) => m.userId), minPayout: account?.minPayout.toFixed(2) ?? '1.00', hold: account?.onHold ? (account.holdReason ?? 'Payouts are on hold') : vendor.status === 'SUSPENDED' ? 'The business is suspended' : null, bank: b ? { holder: b.accountHolder, enc: b.accountNumberEnc, last4: b.accountLast4, ifsc: b.ifsc } : null };
    }
    const p = type === 'TECHNICIAN' ? found(await tx.technician.findUnique({ where: { id } }), 'Technician') : found(await tx.deliveryPartner.findUnique({ where: { id } }), 'Delivery partner');
    return { tenantId: p.tenantId, name: p.fullName, userIds: p.userId ? [p.userId] : [], minPayout: p.minPayout.toFixed(2), hold: p.status === 'SUSPENDED' ? 'The account is suspended' : null, bank: p.bankVerifiedAt && p.accountNumberEnc ? { holder: p.accountHolder ?? p.fullName, enc: p.accountNumberEnc, last4: p.accountLast4 ?? '', ifsc: p.ifsc ?? '' } : null };
  }

  /** One statement per beneficiary over everything that is past its hold period and not yet on a statement. */
  async generate(type: BeneficiaryType, upTo?: string, ids?: string[]) {
    const l = LEDGERS[type];
    const cutoff = upTo && upTo < todayIn() ? new Date(parseDate(upTo).getTime() + 86_400_000 - 1) : new Date();
    const groups: Record<string, unknown>[] = await asSystem(() => (this.db as any)[l.ledger].groupBy({ by: [l.key], where: { settlementId: null, availableAt: { lte: cutoff }, ...(ids && { [l.key]: { in: ids } }) } }));
    const out = { created: [] as { statementNo: string; beneficiary: string; amount: string; status: string }[], carriedForward: 0 };
    for (const g of groups) { const r = await this.generateOne(type, String(g[l.key]), cutoff); if (r) out.created.push(r); else out.carriedForward++; }
    return out;
  }
  private generateOne(type: BeneficiaryType, id: string, cutoff: Date) {
    const l = LEDGERS[type];
    return asSystem(() => inTx(this.db, async (tx) => {
      const t = tx as any;
      await lock(tx, l.table, id);
      const entries: { id: string; entryType: any; direction: any; amount: any; description: string | null }[] = await t[l.ledger].findMany({ where: { [l.key]: id, settlementId: null, availableAt: { lte: cutoff } } });
      const sum = (d: string) => entries.filter((e) => e.direction === d).reduce((a, e) => a + toMinor(e.amount), 0);
      const payee = await this.payee(tx, type, id);
      const net = sum('CREDIT') - sum('DEBIT');
      if (net <= 0 || net < toMinor(payee.minPayout)) return null; // stays open and is included next time
      const reason = payee.hold ?? (payee.bank ? null : 'The bank account is not verified');
      const status = reason ? 'ON_HOLD' : 'PENDING_APPROVAL';
      const statement = await t[l.statement].create({ data: { tenantId: payee.tenantId, [l.key]: id, statementNo: docNo(l.prefix), periodTo: cutoff, grossCredits: fromMinor(sum('CREDIT')), totalDebits: fromMinor(sum('DEBIT')), netAmount: fromMinor(net), entryCount: entries.length, status, statusReason: reason, createdById: ctx().userId } });
      const linked = await t[l.ledger].updateMany({ where: { id: { in: entries.map((e) => e.id) }, settlementId: null }, data: { settlementId: statement.id } });
      if (linked.count !== entries.length) throw new Error('Ledger entries changed while the statement was created');
      await tx.settlementItem.createMany({ data: entries.map((e) => ({ beneficiaryType: type, statementId: statement.id, ledgerEntryId: e.id, entryType: e.entryType, direction: e.direction, amount: e.amount, description: e.description })) });
      const payout = await tx.payoutRecord.create({ data: { tenantId: payee.tenantId, payoutNo: docNo('PYT'), beneficiaryType: type, beneficiaryId: id, beneficiaryName: payee.name, statementId: statement.id, amount: fromMinor(net), status, provider: this.gateway.name, destinationLast4: payee.bank?.last4 ?? '', failureReason: reason, createdById: ctx().userId } });
      await this.audit.record(tx, 'Settlement.generate', 'PayoutRecord', payout.id, { after: { statementNo: statement.statementNo, amount: fromMinor(net), status }, tenantId: payee.tenantId });
      await this.notify.notify(tx, payee.userIds, 'payout.status', { number: statement.statementNo, amount: `₹${fromMinor(net)}`, status: reason ? 'on hold' : 'waiting for approval', remarks: reason }, { tenantId: payee.tenantId, link: '/payouts' });
      return { statementNo: String(statement.statementNo), beneficiary: payee.name, amount: fromMinor(net), status };
    }));
  }
  private async setStatus(tx: Tx, p: PayoutRecord, to: PayoutStatus, data: Partial<PayoutRecord> = {}): Promise<PayoutRecord> {
    assertTransition('payout', p.status, to);
    const after = await tx.payoutRecord.update({ where: { id: p.id }, data: { ...(data as object), status: to } });
    await (tx as any)[LEDGERS[p.beneficiaryType].statement].update({ where: { id: p.statementId }, data: { status: STATEMENT_STATUS[to], statusReason: data.failureReason ?? null, ...(to === 'SUCCEEDED' && { paidAt: new Date() }) } });
    await this.audit.record(tx, `Payout.${to.toLowerCase()}`, 'PayoutRecord', p.id, { before: { status: p.status }, after: { status: to, reason: data.failureReason }, tenantId: p.tenantId });
    if (['SUCCEEDED', 'FAILED', 'ON_HOLD', 'CANCELLED'].includes(to)) { const payee = await this.payee(tx, p.beneficiaryType, p.beneficiaryId); await this.notify.notify(tx, payee.userIds, 'payout.status', { number: p.payoutNo, amount: `₹${p.amount.toFixed(2)}`, status: to.toLowerCase().replace('_', ' '), remarks: data.failureReason }, { tenantId: p.tenantId, link: '/payouts' }); }
    return after;
  }
  private locked<T>(id: string, fn: (tx: Tx, p: PayoutRecord) => Promise<T>): Promise<T> {
    return asSystem(() => inTx(this.db, async (tx) => { await lock(tx, 'payout_records', id); return fn(tx, found(await tx.payoutRecord.findUnique({ where: { id } }), 'Payout')); }));
  }
  /** Maker-checker: whoever generated a statement cannot approve its payout. */
  decide(id: string, b: In<typeof v.payoutDecision>) {
    const approver = userId();
    return this.locked(id, async (tx, p) => {
      if (b.decision === 'APPROVED' && p.createdById === approver) throw forbidden('A payout must be approved by someone other than the person who generated it');
      const payee = await this.payee(tx, p.beneficiaryType, p.beneficiaryId);
      if (['APPROVED', 'RELEASED'].includes(b.decision)) { const block = payee.hold ?? (payee.bank ? null : 'The bank account is not verified'); if (block) throw conflict('PAYOUT_BLOCKED', block); }
      const to = ({ APPROVED: 'APPROVED', REJECTED: 'CANCELLED', HELD: 'ON_HOLD', RELEASED: 'PENDING_APPROVAL' } as const)[b.decision];
      const after = await this.setStatus(tx, p, to, { failureReason: b.remarks ?? null, ...(payee.bank && { destinationLast4: payee.bank.last4 }) });
      if (b.decision === 'REJECTED') await (tx as any)[LEDGERS[p.beneficiaryType].ledger].updateMany({ where: { settlementId: p.statementId }, data: { settlementId: null } });
      await tx.payoutApproval.create({ data: { payoutId: id, approverId: approver, decision: b.decision, remarks: b.remarks } });
      return after;
    });
  }
  execute(id: string) {
    return this.locked(id, async (tx, p) => {
      const payee = await this.payee(tx, p.beneficiaryType, p.beneficiaryId);
      if (payee.hold || !payee.bank) throw conflict('PAYOUT_BLOCKED', payee.hold ?? 'The bank account is not verified');
      if (payee.bank.last4 !== p.destinationLast4) throw conflict('BANK_CHANGED', 'The bank account changed after approval. Hold and release the payout to approve it again.');
      const after = await this.setStatus(tx, p, 'PROCESSING', { attempts: p.attempts + 1, initiatedAt: new Date(), completedAt: null, providerPayoutId: null, failureReason: null, provider: this.gateway.name });
      await this.jobs.enqueue(tx, 'payout.send', { payoutId: id }, { key: `payout:${id}:${after.attempts}`, maxAttempts: 12, priority: 10 });
      return after;
    });
  }
  /** The provider sees the same idempotency key however often this job is retried, so money can leave only once. */
  private async send(id: string): Promise<void> {
    const p = await this.db.payoutRecord.findUniqueOrThrow({ where: { id } });
    if (p.status !== 'PROCESSING') return;
    if (!p.providerPayoutId) {
      const payee = await this.payee(this.db, p.beneficiaryType, p.beneficiaryId);
      if (!payee.bank || payee.bank.last4 !== p.destinationLast4) { await this.locked(id, (tx, x) => this.setStatus(tx, x, 'FAILED', { failureReason: 'The bank account changed before the transfer was sent', completedAt: new Date() })); return; }
      const created = await this.gateway.create({ amountMinor: toMinor(p.amount), accountHolder: payee.bank.holder, accountNumber: decryptField(payee.bank.enc), ifsc: payee.bank.ifsc, reference: p.payoutNo, idempotencyKey: `${p.payoutNo}-${p.attempts}` });
      await this.db.payoutRecord.update({ where: { id }, data: { providerPayoutId: created.id } });
    }
    if ((await this.verify(id)) === 'PROCESSING') throw new Error('The bank has not completed this payout yet');
  }
  /** The only path to SUCCEEDED: the provider itself reports the transfer as done, for the exact amount. */
  async verify(id: string): Promise<PayoutStatus> {
    const p = await this.db.payoutRecord.findUniqueOrThrow({ where: { id } });
    if (p.status !== 'PROCESSING' || !p.providerPayoutId) return p.status;
    const actual = await this.gateway.fetch(p.providerPayoutId);
    if (actual.status === 'PROCESSING') return 'PROCESSING';
    return this.locked(id, async (tx, now) => {
      if (now.status !== 'PROCESSING' || now.providerPayoutId !== p.providerPayoutId) return now.status;
      if (actual.status === 'SUCCEEDED' && actual.amountMinor !== toMinor(now.amount)) { await this.audit.record(tx, 'Payout.amount_mismatch', 'PayoutRecord', id, { after: { expected: now.amount, providerMinor: actual.amountMinor }, tenantId: now.tenantId }); return now.status; }
      if (actual.status === 'FAILED') return (await this.setStatus(tx, now, 'FAILED', { failureReason: actual.reason ?? 'The bank rejected the transfer', completedAt: new Date() })).status;
      await this.ledger.post(tx, { type: now.beneficiaryType, id: now.beneficiaryId, tenantId: now.tenantId, entryType: 'PAYOUT', direction: 'DEBIT', amount: now.amount, referenceType: 'Payout', referenceId: now.id, description: `Payout ${now.payoutNo}`, settlementId: now.statementId });
      return (await this.setStatus(tx, now, 'SUCCEEDED', { completedAt: new Date() })).status;
    });
  }
  private async poll(): Promise<void> {
    for (const p of await this.db.payoutRecord.findMany({ where: { status: 'PROCESSING', providerPayoutId: { not: null } }, take: 200 })) await this.verify(p.id);
  }
  private async scheduled(): Promise<void> {
    const today = todayIn(); const weekday = parseDate(today).getUTCDay(); const dom = Number(today.slice(8));
    const due: PayoutSchedule[] = ['DAILY', ...(weekday === 1 ? ['WEEKLY' as const] : []), ...(dom === 1 || dom === 16 ? ['FORTNIGHTLY' as const] : []), ...(dom === 1 ? ['MONTHLY' as const] : [])];
    const sellers = await this.db.sellerAccount.findMany({ where: { payoutSchedule: { in: due } }, select: { id: true } });
    if (sellers.length) await this.generate('SELLER', undefined, sellers.map((s) => s.id));
    if (weekday === 1) for (const type of ['VENDOR', 'TECHNICIAN', 'DELIVERY_PARTNER'] as const) await this.generate(type);
  }
  /** Compares our records with the provider's. Differences are reported, never silently corrected. */
  async reconcile(range: In<typeof v.dateRange>) {
    const runId = randomUUID();
    const from = range.from ? parseDate(range.from) : new Date(Date.now() - 30 * 86_400_000);
    const to = range.to ? new Date(parseDate(range.to).getTime() + 86_400_000) : new Date();
    const rows = await this.db.payoutRecord.findMany({ where: { initiatedAt: { gte: from, lt: to }, status: { in: ['PROCESSING', 'SUCCEEDED', 'FAILED'] } }, take: 1000 });
    const summary: Record<ReconciliationStatus, number> = { MATCHED: 0, MISMATCHED: 0, PROVIDER_PENDING: 0, NOT_FOUND: 0 };
    for (const p of rows) {
      let status: ReconciliationStatus = 'NOT_FOUND'; let providerStatus = 'UNKNOWN'; let amount: string | null = null; let note: string | null = null;
      if (p.providerPayoutId) try {
        if (p.status === 'PROCESSING') p.status = await this.verify(p.id);
        const a = await this.gateway.fetch(p.providerPayoutId);
        providerStatus = a.status; amount = fromMinor(a.amountMinor);
        status = a.status === 'PROCESSING' ? 'PROVIDER_PENDING' : a.status === p.status && a.amountMinor === toMinor(p.amount) ? 'MATCHED' : 'MISMATCHED';
        if (status === 'MISMATCHED') note = `We have ${p.status} for ₹${p.amount.toFixed(2)}`;
      } catch (e: any) { note = String(e.message).slice(0, 300); } else note = 'The provider never confirmed this payout';
      summary[status]++;
      await this.db.payoutReconciliation.create({ data: { payoutId: p.id, runId, providerStatus, providerAmount: amount, status, note } });
    }
    return { runId, checked: rows.length, ...summary };
  }
  adjust(b: In<typeof v.ledgerAdjustment>) {
    return inTx(this.db, async (tx) => {
      const payee = await this.payee(tx, b.beneficiaryType, b.beneficiaryId);
      const referenceId = randomUUID();
      await this.ledger.post(tx, { type: b.beneficiaryType, id: b.beneficiaryId, tenantId: payee.tenantId, entryType: 'ADJUSTMENT', direction: b.direction, amount: b.amount, referenceType: 'Adjustment', referenceId, description: b.reason });
      await this.audit.record(tx, 'Ledger.adjust', b.beneficiaryType, b.beneficiaryId, { after: b, tenantId: payee.tenantId });
      return { referenceId };
    });
  }
}

/** The four statement areas behave identically; only the beneficiary differs. */
function statementController(path: string, type: BeneficiaryType, model: string, label: string, include: object, search: string): Type<unknown> {
  const l = LEDGERS[type];
  const READ: Permission[] = ['settlements.read'];
  @ApiTags('Settlements and payouts') @Controller(path)
  class StatementsController {
    constructor(private readonly db: Db) {}
    @Get() @Route({ summary: `${label} statements`, can: READ, paged: true, returns: model })
    list(@Filter() q: v.ListQuery) { return paginate((this.db as any)[l.statement], q, { search: ['statementNo', search], filters: ['status', l.key], sort: ['netAmount', 'paidAt'], include }); }
    @Get('ledger') @Route({ summary: `${label} ledger entries`, can: READ, paged: true })
    ledger(@Filter() q: v.ListQuery) { return paginate((this.db as any)[l.ledger], q, { search: ['description'], filters: ['entryType', 'direction', l.key, 'settlementId'], include }); }
    @Get('balance') @Route({ summary: `${label} balances: total, on hold and ready to pay`, can: READ })
    async balance() {
      const where = ctx().mode === 'tenant' ? {} : undefined;
      const sum = async (extra: object) => { const rows = await (this.db as any)[l.ledger].groupBy({ by: ['direction'], where: { ...where, ...extra }, _sum: { amount: true } }); return rows.reduce((a: number, r: any) => a + (r.direction === 'CREDIT' ? 1 : -1) * toMinor(r._sum.amount ?? 0), 0); };
      const [total, held, ready] = await Promise.all([sum({}), sum({ settlementId: null, availableAt: { gt: new Date() } }), sum({ settlementId: null, availableAt: { lte: new Date() } })]);
      return { balance: fromMinor(total), inHoldPeriod: fromMinor(held), readyForStatement: fromMinor(ready), onStatements: fromMinor(total - held - ready), holdDays: env().SETTLEMENT_HOLD_DAYS };
    }
    @Get(':id') @IdParam() @Route({ summary: `One ${label.toLowerCase()} statement with its entries and payout`, can: READ, returns: model })
    async one(@Param('id', ParseUUIDPipe) id: string) {
      const s = found(await (this.db as any)[l.statement].findUnique({ where: { id }, include }), 'Statement');
      const [items, payouts] = await Promise.all([this.db.settlementItem.findMany({ where: { beneficiaryType: type, statementId: id }, orderBy: { createdAt: 'asc' } }), this.db.payoutRecord.findMany({ where: { beneficiaryType: type, statementId: id }, orderBy: { createdAt: 'desc' }, include: { payoutApprovals: true } })]);
      return { ...s, items, payouts };
    }
    @Get(':id/statement.csv') @IdParam() @Route({ summary: `Download a ${label.toLowerCase()} statement`, can: READ })
    async csv(@Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Response) {
      const s = await this.one(id);
      const rows = s.items.map((i: any) => ({ date: i.createdAt, type: i.entryType, description: i.description, credit: i.direction === 'CREDIT' ? i.amount.toFixed(2) : '', debit: i.direction === 'DEBIT' ? i.amount.toFixed(2) : '' }));
      rows.push({ date: s.periodTo, type: 'NET', description: `${s.statementNo} ${s.status}`, credit: s.grossCredits.toFixed(2), debit: s.totalDebits.toFixed(2) }, { date: s.periodTo, type: 'PAYABLE', description: '', credit: s.netAmount.toFixed(2), debit: '' });
      return sendCsv(res, s.statementNo, rows);
    }
  }
  Object.defineProperty(StatementsController, 'name', { value: `${model}Controller` });
  return StatementsController;
}
export const VendorSettlementsController = statementController('settlements', 'VENDOR', 'Settlement', 'Vendor', { vendor: { select: { id: true, displayName: true } } }, 'vendor.displayName');
export const TechnicianPayoutsController = statementController('technician-payouts', 'TECHNICIAN', 'TechnicianPayout', 'Technician', { technician: { select: { id: true, fullName: true } } }, 'technician.fullName');
export const DeliveryPartnerPayoutsController = statementController('delivery-partner-payouts', 'DELIVERY_PARTNER', 'DeliveryPartnerPayout', 'Delivery partner', { deliveryPartner: { select: { id: true, fullName: true } } }, 'deliveryPartner.fullName');
export const SellerSettlementsController = statementController('seller-settlements', 'SELLER', 'SellerSettlement', 'Small seller', { sellerAccount: { select: { id: true, vendor: { select: { displayName: true } } } } }, 'sellerAccount.vendor.displayName');

@ApiTags('Settlements and payouts') @Controller()
export class PayoutsController {
  constructor(private readonly db: Db, private readonly settlements: SettlementService, private readonly audit: AuditService) {}
  @Post('settlement-runs') @Route({ summary: 'Generate statements for a beneficiary type', can: ['settlements.process'], body: v.settlementRun }) run(@Input() b: In<typeof v.settlementRun>) { return this.settlements.generate(b.beneficiaryType, b.upTo, b.beneficiaryIds); }
  @Post('ledger-adjustments') @Route({ summary: 'Correct a ledger with a documented adjustment', can: ['settlements.process'], body: v.ledgerAdjustment }) adjust(@Input() b: In<typeof v.ledgerAdjustment>) { return this.settlements.adjust(b); }
  @Get('payout-approvals') @Route({ summary: 'Payouts and their approval state', can: ['settlements.read', 'payouts.approve', 'payouts.execute'], paged: true, returns: 'PayoutRecord' })
  list(@Filter() q: v.ListQuery) { return paginate(this.db.payoutRecord, q, { search: ['payoutNo', 'beneficiaryName', 'providerPayoutId'], filters: ['status', 'beneficiaryType', 'beneficiaryId'], sort: ['amount', 'completedAt'], include: { payoutApprovals: { orderBy: { createdAt: 'asc' } } } }); }
  @Get('payout-approvals/:id') @Route({ summary: 'One payout with approvals and reconciliation', can: ['settlements.read', 'payouts.approve', 'payouts.execute'], returns: 'PayoutRecord' }) async one(@Param('id', ParseUUIDPipe) id: string) { return found(await this.db.payoutRecord.findUnique({ where: { id }, include: { payoutApprovals: true, payoutReconciliations: { orderBy: { createdAt: 'desc' }, take: 20 } } }), 'Payout'); }
  @Post('payout-approvals/:id/decision') @Route({ summary: 'Approve, reject, hold or release a payout', can: ['payouts.approve'], body: v.payoutDecision, returns: 'PayoutRecord', status: 200 }) decide(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.payoutDecision>) { return this.settlements.decide(id, b); }
  @Post('payout-approvals/:id/execute') @Route({ summary: 'Send an approved payout, or retry a failed one', can: ['payouts.execute'], returns: 'PayoutRecord', status: 200 }) execute(@Param('id', ParseUUIDPipe) id: string) { return this.settlements.execute(id); }
  @Get('payout-reconciliation') @Route({ summary: 'Reconciliation results', can: ['payouts.reconcile'], paged: true, returns: 'PayoutReconciliation' }) results(@Filter() q: v.ListQuery) { return paginate(this.db.payoutReconciliation, q, { search: ['payout.payoutNo', 'payout.beneficiaryName'], filters: ['status', 'runId'], include: { payout: { select: { payoutNo: true, beneficiaryName: true, beneficiaryType: true, amount: true, status: true, providerPayoutId: true } } } }); }
  @Post('payout-reconciliation/runs') @Route({ summary: 'Compare payouts with the provider', can: ['payouts.reconcile'], body: v.dateRange }) reconcile(@Input() b: In<typeof v.dateRange>) { return this.settlements.reconcile(b); }
  @Get('seller-accounts') @Route({ summary: 'Small seller accounts', can: ['settlements.read'], paged: true, returns: 'SellerAccount' }) sellers(@Filter() q: v.ListQuery) { return paginate(this.db.sellerAccount, q, { search: ['vendor.displayName'], filters: ['onHold', 'payoutSchedule'], sort: ['ledgerBalance'], include: { vendor: { select: { id: true, displayName: true, status: true } } } }); }
  @Patch('seller-accounts/:id') @Route({ summary: 'Payout schedule and threshold; holds are set by platform finance', can: ['settlements.read'], body: v.sellerSettings, returns: 'SellerAccount' })
  settings(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.sellerSettings>) {
    const platform = ctx().mode === 'platform' && ctx().permissions.has('payouts.approve');
    if ((b.onHold !== undefined || b.holdReason) && !platform) throw forbidden('Only AquaFlow finance can place or lift a hold');
    if (b.onHold && !b.holdReason) throw badRequest('REASON_REQUIRED', 'Explain why payouts are on hold');
    if (ctx().mode === 'tenant' && !ctx().permissions.has('finance.manage')) throw forbidden();
    return inTx(this.db, async (tx) => { const before = found(await tx.sellerAccount.findUnique({ where: { id } }), 'Seller account'); const after = await tx.sellerAccount.update({ where: { id }, data: { ...b, ...(b.onHold === false && { holdReason: null }) } }); await this.audit.record(tx, 'SellerAccount.settings', 'SellerAccount', id, { before, after, tenantId: before.tenantId }); return after; });
  }
}
