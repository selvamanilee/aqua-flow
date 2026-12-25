import { Controller, Get, Injectable, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { commissionFor, fromMinor, priceExclusive, todayIn, toMinor } from '@aquaflow/shared';
import type { BeneficiaryType } from '@aquaflow/types';
import * as v from '@aquaflow/validation';
import { AuditService } from '../core/audit.service';
import { customerId, tenantId, userId } from '../core/auth.guard';
import { asSystem, ctx } from '../core/context';
import { crudController, day } from '../core/crud';
import { Db, inTx, InvoiceType, LedgerDirection, LedgerEntryType, lock, Prisma, Tx } from '../core/db';
import { env } from '../core/env';
import { badRequest, conflict, found } from '../core/errors';
import { Filter, In, Input, Route } from '../core/http';
import { JobService } from '../core/jobs';
import { paginate } from '../core/list';
import { nextTaxNumber } from '../core/numbers';
import { NotificationService } from './notifications';

type Amount = string | number | Prisma.Decimal;
export interface LedgerPost { type: BeneficiaryType; id: string; tenantId: string; entryType: LedgerEntryType; direction: LedgerDirection; amount: Amount; referenceType: string; referenceId: string; description?: string; availableAt?: Date; settlementId?: string }

/** Four ledgers share one shape and one posting routine. `account` is the row whose lock serialises the balance. */
export const LEDGERS = {
  VENDOR: { table: 'vendors', account: 'vendor', ledger: 'vendorLedger', key: 'vendorId', statement: 'settlement', prefix: 'SET' },
  SELLER: { table: 'seller_accounts', account: 'sellerAccount', ledger: 'sellerLedger', key: 'sellerAccountId', statement: 'sellerSettlement', prefix: 'SST' },
  TECHNICIAN: { table: 'technicians', account: 'technician', ledger: 'technicianLedger', key: 'technicianId', statement: 'technicianPayout', prefix: 'TST' },
  DELIVERY_PARTNER: { table: 'delivery_partners', account: 'deliveryPartner', ledger: 'deliveryPartnerLedger', key: 'deliveryPartnerId', statement: 'deliveryPartnerPayout', prefix: 'DST' },
} as const;

@Injectable()
export class LedgerService {
  /** Appends one entry and moves the balance. Posting the same reference twice is rejected by a unique key. */
  async post(tx: Tx, p: LedgerPost): Promise<void> {
    const amount = toMinor(p.amount);
    if (amount === 0) return;
    if (amount < 0) throw new Error('Ledger amounts are positive; use the direction');
    const l = LEDGERS[p.type];
    await lock(tx, l.table, p.id);
    const account = await (tx as any)[l.account].update({ where: { id: p.id }, data: { ledgerBalance: { [p.direction === 'CREDIT' ? 'increment' : 'decrement']: fromMinor(amount) } }, select: { ledgerBalance: true } });
    await (tx as any)[l.ledger].create({ data: { tenantId: p.tenantId, [l.key]: p.id, entryType: p.entryType, direction: p.direction, amount: fromMinor(amount), balanceAfter: account.ledgerBalance, referenceType: p.referenceType, referenceId: p.referenceId, description: p.description, availableAt: p.availableAt ?? new Date(), settlementId: p.settlementId } });
  }
  /** Small sellers have their own account and ledger; every other business uses the vendor ledger. */
  async vendorAccount(tx: Tx, vendorId: string): Promise<{ type: 'VENDOR' | 'SELLER'; id: string; tenantId: string }> {
    const vendor = found(await tx.vendor.findUnique({ where: { id: vendorId }, include: { sellerAccount: { select: { id: true } } } }), 'Vendor');
    return vendor.sellerAccount ? { type: 'SELLER', id: vendor.sellerAccount.id, tenantId: vendor.tenantId } : { type: 'VENDOR', id: vendor.id, tenantId: vendor.tenantId };
  }
  /** Income that is recognised when the money arrives (services, contracts): credit, commission and, for cash, the amount already in hand. */
  async income(tx: Tx, i: { vendorId: string; entryType: 'SERVICE_INCOME' | 'AMC_INCOME'; referenceType: string; referenceId: string; total: string; taxable: string; label: string; cash?: boolean }): Promise<void> {
    const account = await this.vendorAccount(tx, i.vendorId);
    const ref = { ...account, referenceType: i.referenceType, referenceId: i.referenceId, availableAt: this.holdUntil() };
    const rate = await this.commissionRate(tx, i.vendorId);
    const commission = commissionFor({ subtotal: i.taxable, discount: 0, taxIncludedAmount: 0, rate });
    await tx.commission.create({ data: { tenantId: account.tenantId, vendorId: i.vendorId, referenceType: i.referenceType, referenceId: i.referenceId, baseAmount: commission.base, rate, amount: commission.amount } });
    await this.post(tx, { ...ref, entryType: i.entryType, direction: 'CREDIT', amount: i.total, description: i.label });
    await this.post(tx, { ...ref, entryType: 'COMMISSION', direction: 'DEBIT', amount: commission.amount, description: `Commission ${rate}%` });
    if (i.cash) await this.post(tx, { ...ref, entryType: 'COD_COLLECTED', direction: 'DEBIT', amount: i.total, description: `Cash collected: ${i.label}` });
  }
  holdUntil(): Date { return new Date(Date.now() + env().SETTLEMENT_HOLD_DAYS * 86_400_000); }
  async commissionRate(tx: Tx, vendorId: string): Promise<string> {
    const vendor = found(await tx.vendor.findUnique({ where: { id: vendorId } }), 'Vendor');
    if (vendor.commissionRate) return vendor.commissionRate.toFixed(2);
    const rules = await tx.commissionRule.findMany({ where: { active: true, OR: [{ businessType: vendor.businessType }, { businessType: null }] } });
    return (rules.find((r) => r.businessType === vendor.businessType) ?? rules[0])?.rate.toFixed(2) ?? env().DEFAULT_COMMISSION_RATE;
  }
}

export interface InvoiceLine { description: string; hsnCode?: string | null; quantity: number; unitPrice: string; gstRate: string; taxable: string; tax: string; total: string }
export interface InvoiceInput { tenantId: string; type: InvoiceType; referenceId: string; customerId?: string; buyerTenantId?: string; billTo: Record<string, unknown>; lines: InvoiceLine[]; otherCharges?: string; paid?: Amount; dueInDays?: number }

@Injectable()
export class InvoiceService {
  constructor(private readonly db: Db, private readonly audit: AuditService, private readonly notify: NotificationService, jobs: JobService) {
    jobs.every(1440, 'invoices.overdue', () => this.remindOverdue());
  }
  async issue(tx: Tx, i: InvoiceInput) {
    const sum = (k: 'taxable' | 'tax' | 'total') => i.lines.reduce((a, l) => a + toMinor(l[k]), 0);
    const other = toMinor(i.otherCharges ?? 0);
    const total = sum('total') + other;
    const paid = Math.min(toMinor(i.paid ?? 0), total);
    const today = todayIn();
    const office = await tx.branch.findFirst({ where: { tenantId: i.tenantId, isHeadOffice: true }, include: { address: true } });
    const invoice = await tx.invoice.create({ data: {
      tenantId: i.tenantId, customerId: i.customerId, buyerTenantId: i.buyerTenantId, invoiceNo: await nextTaxNumber(tx, i.tenantId, 'INV'), type: i.type, referenceId: i.referenceId, issueDate: day(today), dueDate: new Date(day(today).getTime() + (i.dueInDays ?? 0) * 86_400_000),
      billTo: i.billTo as Prisma.InputJsonValue, lines: i.lines as unknown as Prisma.InputJsonValue, subtotal: fromMinor(sum('taxable')), taxTotal: fromMinor(sum('tax')), otherCharges: fromMinor(other), total: fromMinor(total), amountPaid: fromMinor(paid), status: paid >= total ? 'PAID' : paid > 0 ? 'PARTIALLY_PAID' : 'ISSUED',
    } });
    // Same state: CGST + SGST. Different state: IGST.
    const intra = !i.billTo.state || String(i.billTo.state).toLowerCase() === office?.address?.state.toLowerCase();
    const rates = new Map<string, { taxable: number; tax: number }>();
    for (const l of i.lines) { const r = rates.get(l.gstRate) ?? { taxable: 0, tax: 0 }; r.taxable += toMinor(l.taxable); r.tax += toMinor(l.tax); rates.set(l.gstRate, r); }
    for (const [gstRate, r] of rates) {
      const half = Math.floor(r.tax / 2);
      await tx.taxRecord.create({ data: { tenantId: i.tenantId, invoiceId: invoice.id, period: today.slice(0, 7), gstRate, taxableAmount: fromMinor(r.taxable), cgst: fromMinor(intra ? r.tax - half : 0), sgst: fromMinor(intra ? half : 0), igst: fromMinor(intra ? 0 : r.tax), totalTax: fromMinor(r.tax) } });
    }
    return invoice;
  }
  /** Lines from tax-exclusive items (services, bulk orders). */
  static lines(items: { description: string; quantity: number; unitPrice: Amount; gstRate: Amount; hsnCode?: string | null }[], discountPct: Amount = 0): { lines: InvoiceLine[]; total: string } {
    const priced = priceExclusive(items, discountPct);
    return { total: priced.total, lines: items.map((x, n) => ({ description: x.description, hsnCode: x.hsnCode, quantity: x.quantity, unitPrice: fromMinor(toMinor(x.unitPrice)), gstRate: fromMinor(toMinor(x.gstRate)), ...priced.lines[n] })) };
  }
  /** Applies money to an invoice. Bulk-order invoices also reduce the buyer's outstanding credit, corporate ones free up credit. */
  async applyPayment(tx: Tx, invoiceId: string, amount: Amount): Promise<void> {
    await lock(tx, 'invoices', invoiceId);
    const inv = found(await tx.invoice.findUnique({ where: { id: invoiceId } }), 'Invoice');
    const open = toMinor(inv.total) - toMinor(inv.amountPaid) - toMinor(inv.amountCredited);
    const paid = toMinor(amount);
    if (inv.status === 'CANCELLED' || paid > open) throw conflict('OVERPAYMENT', `Only ${fromMinor(Math.max(0, open))} is outstanding on this invoice`);
    await tx.invoice.update({ where: { id: inv.id }, data: { amountPaid: { increment: fromMinor(paid) }, status: paid === open ? 'PAID' : 'PARTIALLY_PAID' } });
    await this.freeCredit(tx, inv, paid);
  }
  private async freeCredit(tx: Tx, inv: { type: InvoiceType; tenantId: string; buyerTenantId: string | null; customerId: string | null; referenceId: string }, minor: number): Promise<void> {
    if (inv.type === 'DISTRIBUTION' && inv.buyerTenantId) await tx.distributorRelationship.update({ where: { supplierTenantId_buyerTenantId: { supplierTenantId: inv.tenantId, buyerTenantId: inv.buyerTenantId } }, data: { outstanding: { decrement: fromMinor(minor) } } });
    if (inv.type === 'ORDER' && inv.customerId) {
      const vo = await tx.vendorOrder.findUnique({ where: { id: inv.referenceId }, include: { order: { include: { customer: true } } } });
      if (vo?.order.paymentMethod === 'CREDIT' && vo.order.customer.corporateAccountId) await tx.corporateAccount.update({ where: { id: vo.order.customer.corporateAccountId }, data: { creditUsed: { decrement: fromMinor(minor) } } });
    }
  }
  recordOffline(id: string, b: In<typeof v.invoicePayment>) {
    return inTx(this.db, async (tx) => {
      const inv = found(await tx.invoice.findUnique({ where: { id } }), 'Invoice');
      if (ctx().mode === 'tenant' && inv.tenantId !== tenantId()) throw badRequest('NOT_ISSUER', 'Only the supplier can record a receipt');
      if (ctx().mode === 'tenant' && inv.type === 'ORDER') throw badRequest('PLATFORM_CREDIT', 'AquaFlow paid you for this order and collects the money from the customer itself');
      await asSystem(() => this.applyPayment(tx, id, b.amount));
      await this.audit.record(tx, 'Invoice.payment', 'Invoice', id, { after: b, tenantId: inv.tenantId });
      return tx.invoice.findUnique({ where: { id } });
    });
  }
  credit(b: In<typeof v.creditNote>) { return inTx(this.db, (tx) => this.creditTx(tx, b.invoiceId, b.amount, b.reason)); }
  async creditTx(tx: Tx, invoiceId: string, amount: Amount, reason: string, refunded = false) {
    await lock(tx, 'invoices', invoiceId);
    const inv = found(await tx.invoice.findUnique({ where: { id: invoiceId } }), 'Invoice');
    if (ctx().mode === 'tenant' && inv.tenantId !== tenantId()) throw badRequest('NOT_ISSUER', 'Only the supplier can issue a credit note');
    // After a refund the paid part shrinks first, so the invoice never shows more than was finally charged.
    const paid = toMinor(inv.amountPaid) - (refunded ? toMinor(amount) : 0);
    const open = toMinor(inv.total) - paid - toMinor(inv.amountCredited);
    if (paid < 0 || toMinor(amount) > open) throw conflict('CREDIT_TOO_HIGH', `At most ${fromMinor(Math.max(0, open))} can be credited on this invoice`);
    const note = await tx.creditNote.create({ data: { tenantId: inv.tenantId, invoiceId, creditNoteNo: await nextTaxNumber(tx, inv.tenantId, 'CRN'), amount: fromMinor(toMinor(amount)), reason, createdById: ctx().userId } });
    await tx.invoice.update({ where: { id: invoiceId }, data: { amountPaid: fromMinor(paid), amountCredited: { increment: fromMinor(toMinor(amount)) }, status: toMinor(amount) === open ? 'PAID' : inv.status } });
    if (!refunded) await asSystem(() => this.freeCredit(tx, inv, toMinor(amount)));
    await this.audit.record(tx, 'CreditNote.issue', 'CreditNote', note.id, { after: { invoiceId, amount: String(amount), reason }, tenantId: inv.tenantId });
    return note;
  }
  private async remindOverdue(): Promise<void> {
    const rows = await this.db.invoice.findMany({ where: { status: { in: ['ISSUED', 'PARTIALLY_PAID'] }, dueDate: { lt: day(todayIn()) }, buyerTenantId: { not: null } }, take: 500 });
    for (const i of rows) await inTx(this.db, (tx) => this.notify.notifyTenant(tx, i.buyerTenantId!, 'finance.read', 'invoice.overdue', { number: i.invoiceNo, amount: i.total.minus(i.amountPaid).minus(i.amountCredited).toFixed(2), date: i.dueDate.toISOString().slice(0, 10) }, '/finance/invoices'));
  }
}

@Injectable()
export class WalletService {
  async move(tx: Tx, customer: string, direction: LedgerDirection, amount: Amount, referenceType: string, referenceId: string, description: string): Promise<void> {
    const wallet = await asSystem(async () => tx.wallet.upsert({ where: { customerId: customer }, create: { customerId: customer }, update: {} }));
    await lock(tx, 'wallets', wallet.id);
    const current = await tx.wallet.findUniqueOrThrow({ where: { id: wallet.id } });
    const next = toMinor(current.balance) + (direction === 'CREDIT' ? 1 : -1) * toMinor(amount);
    if (next < 0) throw conflict('INSUFFICIENT_BALANCE', 'Your wallet balance is not enough for this order', { balance: current.balance.toFixed(2) });
    await tx.wallet.update({ where: { id: wallet.id }, data: { balance: fromMinor(next) } });
    await tx.walletTransaction.create({ data: { walletId: wallet.id, direction, amount: fromMinor(toMinor(amount)), balanceAfter: fromMinor(next), referenceType, referenceId, description } });
  }
}

@ApiTags('Finance') @Controller('finance')
export class FinanceController {
  constructor(private readonly db: Db, private readonly invoices: InvoiceService) {}
  @Get('invoices') @Route({ summary: 'Invoices issued and received', can: ['finance.read', 'orders.place'], paged: true, returns: 'Invoice' })
  list(@Filter() q: v.ListQuery) { return paginate(this.db.invoice, q, { search: ['invoiceNo'], filters: ['status', 'type'], sort: ['issueDate', 'dueDate', 'total'], dateField: 'issueDate', include: { tenant: { select: { name: true } }, customer: { select: { name: true } }, buyerTenant: { select: { name: true } } } }); }
  @Get('invoices/:id') @Route({ summary: 'One invoice with tax split and credit notes', can: ['finance.read', 'orders.place'], returns: 'Invoice' })
  async one(@Param('id', ParseUUIDPipe) id: string) { return found(await this.db.invoice.findUnique({ where: { id }, include: { taxRecords: true, creditNotes: true, tenant: { select: { name: true, organizations: { where: { isPrimary: true } }, branches: { where: { isHeadOffice: true }, include: { address: true } } } }, customer: { select: { name: true, phone: true } }, buyerTenant: { select: { name: true, organizations: { where: { isPrimary: true } } } } } }), 'Invoice'); }
  @Post('invoices/:id/payments') @Route({ summary: 'Record a receipt collected outside the platform', can: ['finance.manage'], body: v.invoicePayment, returns: 'Invoice' }) pay(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.invoicePayment>) { return this.invoices.recordOffline(id, b); }
  @Post('credit-notes') @Route({ summary: 'Issue a credit note', can: ['finance.manage'], body: v.creditNote, returns: 'CreditNote' }) credit(@Input() b: In<typeof v.creditNote>) { return this.invoices.credit(b); }
  @Get('credit-notes') @Route({ summary: 'Credit notes', can: ['finance.read'], paged: true, returns: 'CreditNote' }) credits(@Filter() q: v.ListQuery) { return paginate(this.db.creditNote, q, { search: ['creditNoteNo', 'invoice.invoiceNo'], include: { invoice: { select: { invoiceNo: true } } } }); }
  @Get('outstanding') @Route({ summary: 'Receivables and payables by age', can: ['finance.read'] })
  async outstanding() {
    const tenant = ctx().mode === 'tenant' ? tenantId() : null;
    const rows = await this.db.$queryRaw<any[]>`
      SELECT CASE WHEN i.tenant_id = ${tenant}::uuid OR ${tenant}::uuid IS NULL THEN 'RECEIVABLE' ELSE 'PAYABLE' END AS side, coalesce(b.name, c.name, 'Unknown') AS party, count(*)::int AS invoices, sum(i.total - i.amount_paid - i.amount_credited) AS outstanding,
        sum(CASE WHEN i.due_date < current_date THEN i.total - i.amount_paid - i.amount_credited ELSE 0 END) AS overdue, max(greatest(0, current_date - i.due_date))::int AS oldest_days
      FROM invoices i LEFT JOIN customers c ON c.id = i.customer_id LEFT JOIN tenants b ON b.id = CASE WHEN i.tenant_id = ${tenant}::uuid OR ${tenant}::uuid IS NULL THEN i.buyer_tenant_id ELSE i.tenant_id END
      WHERE i.status IN ('ISSUED', 'PARTIALLY_PAID') AND (${tenant}::uuid IS NULL OR ${tenant}::uuid IN (i.tenant_id, i.buyer_tenant_id)) GROUP BY 1, 2 ORDER BY 4 DESC LIMIT 200`;
    return rows.map((r) => ({ side: r.side, party: r.party, invoices: r.invoices, outstanding: r.outstanding, overdue: r.overdue, oldestDays: r.oldest_days }));
  }
  @Get('tax-summary') @Route({ summary: 'GST collected by month and rate', can: ['finance.read'], query: v.dateRange, returns: 'TaxRecord' })
  async tax() {
    const rows = await this.db.taxRecord.groupBy({ by: ['period', 'gstRate'], _sum: { taxableAmount: true, cgst: true, sgst: true, igst: true, totalTax: true }, orderBy: [{ period: 'desc' }, { gstRate: 'asc' }], take: 120 });
    return rows.map((r) => ({ period: r.period, gstRate: r.gstRate, ...r._sum }));
  }
  @Get('wallet') @Route({ summary: 'My wallet and its last movements', can: ['orders.place'], returns: 'Wallet' })
  async wallet() { return this.db.wallet.findUnique({ where: { customerId: customerId() }, include: { walletTransactions: { orderBy: { createdAt: 'desc' }, take: 50 } } }); }
}
export const ExpensesController = crudController({
  path: 'finance/expenses', tag: 'Finance', model: 'Expense', label: 'expense', read: ['finance.read'], write: ['finance.manage'], schema: v.expense, removable: true, list: { search: ['payee', 'category', 'description'], filters: ['category', 'branchId'], sort: ['expenseDate', 'amount'], dateField: 'expenseDate', include: { branch: { select: { name: true } } } },
  prepare: async (tx, input, id) => { if (input.branchId) found(await tx.branch.findUnique({ where: { id: input.branchId } }), 'Branch'); return { ...input, ...(input.expenseDate && { expenseDate: day(input.expenseDate) }), ...(!id && { createdById: userId() }) }; },
});
export const CommissionRulesController = crudController({ path: 'commissions/rules', tag: 'Commissions', model: 'CommissionRule', label: 'commission rule', read: ['commissions.manage'], write: ['commissions.manage'], schema: v.commissionRule, tenant: false, list: { search: ['name'], filters: ['active', 'businessType'] } });
@ApiTags('Commissions') @Controller('commissions')
export class CommissionsController {
  constructor(private readonly db: Db) {}
  @Get() @Route({ summary: 'Commission charged per order or service', can: ['commissions.manage', 'settlements.read'], paged: true, returns: 'Commission' })
  list(@Filter() q: v.ListQuery) { return paginate(this.db.commission, q, { search: ['vendor.displayName'], filters: ['vendorId', 'referenceType'], sort: ['amount'], include: { vendor: { select: { displayName: true } } } }); }
}
