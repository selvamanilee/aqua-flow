import { Controller, Get, Injectable, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { assertTransition, toMinor } from '@aquaflow/shared';
import * as v from '@aquaflow/validation';
import { AuditService } from '../core/audit.service';
import { customerId, userId } from '../core/auth.guard';
import { asSystem, ctx } from '../core/context';
import { docNo } from '../core/crypto';
import { Db, inTx, lock, Prisma, Tx } from '../core/db';
import { badRequest, conflict, found, notFound } from '../core/errors';
import { Filter, In, Input, Route } from '../core/http';
import { paginate } from '../core/list';
import { OrderService } from './commerce';
import { FileService } from './files';
import { NotificationService } from './notifications';
import { PaymentService } from './payments';

const DISPUTE_DAYS = 14;
const staff = () => ctx().mode === 'platform' && ctx().permissions.has('support.manage');

@Injectable()
export class SupportService {
  constructor(private readonly db: Db, private readonly notify: NotificationService, private readonly audit: AuditService, private readonly orders: OrderService, private readonly payments: PaymentService, private readonly files: FileService) {}
  /** Tickets are not filtered automatically: customers see their own, business members those of their business. */
  scope(): Prisma.SupportTicketWhereInput { const c = ctx(); if (staff()) return {}; return c.mode === 'tenant' ? { tenantId: c.tenantId } : { raisedById: userId(), tenantId: null }; }
  create(b: In<typeof v.supportTicket>) {
    return inTx(this.db, async (tx) => {
      const c = ctx();
      // Finding the record through the caller's own scope proves that they may refer to it.
      if (b.orderId) { if (c.mode === 'customer') found(await tx.order.findUnique({ where: { id: b.orderId } }), 'Order'); else if (c.mode === 'tenant') found(await tx.vendorOrder.findFirst({ where: { orderId: b.orderId } }), 'Order'); }
      if (b.bookingId) found(await tx.serviceBooking.findUnique({ where: { id: b.bookingId } }), 'Booking');
      const { message, ...data } = b;
      const t = await tx.supportTicket.create({ data: { ...data, tenantId: c.mode === 'tenant' ? c.tenantId : undefined, raisedById: userId(), ticketNo: docNo('SUP'), supportMessages: { create: { authorId: userId(), body: message } } } });
      await this.notify.notifyPlatform(tx, 'support.manage', 'support.reply', { number: t.ticketNo, subject: t.subject }, `/support/${t.id}`);
      return t;
    });
  }
  async one(id: string) {
    const t = found(await this.db.supportTicket.findFirst({ where: { id, ...this.scope() }, include: { supportMessages: { where: staff() ? {} : { internal: false }, orderBy: { createdAt: 'asc' } } } }), 'Ticket');
    const people = await this.db.user.findMany({ where: { id: { in: [...new Set([t.raisedById, t.assigneeId, ...t.supportMessages.map((m) => m.authorId)].filter((x): x is string => !!x))] } }, select: { id: true, fullName: true } });
    const name = (x: string | null) => people.find((p) => p.id === x)?.fullName ?? null;
    return { ...t, raisedBy: name(t.raisedById), assignee: name(t.assigneeId), supportMessages: t.supportMessages.map((m) => ({ ...m, author: m.authorId === userId() ? 'You' : name(m.authorId), mine: m.authorId === userId() })) };
  }
  reply(id: string, b: In<typeof v.supportMessage>) {
    return inTx(this.db, async (tx) => {
      const t = found(await tx.supportTicket.findFirst({ where: { id, ...this.scope() } }), 'Ticket');
      if (t.status === 'CLOSED') throw conflict('TICKET_CLOSED', 'This ticket is closed. Open a new one.');
      const internal = b.internal && staff();
      const m = await tx.supportMessage.create({ data: { ticketId: id, authorId: userId(), body: b.body, internal } });
      const fromStaff = staff() && t.raisedById !== userId();
      if (!internal) {
        const next = fromStaff ? 'WAITING_CUSTOMER' : 'IN_PROGRESS';
        if (['OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER', 'RESOLVED'].includes(t.status) && t.status !== next && !(t.status === 'OPEN' && !fromStaff)) await tx.supportTicket.update({ where: { id }, data: { status: next } });
        if (fromStaff) await this.notify.notify(tx, [t.raisedById], 'support.reply', { number: t.ticketNo, subject: t.subject }, { tenantId: t.tenantId ?? undefined, link: `/support/${id}` });
        else if (t.assigneeId) await this.notify.notify(tx, [t.assigneeId], 'support.reply', { number: t.ticketNo, subject: t.subject }, { link: `/support/${id}` });
        else await this.notify.notifyPlatform(tx, 'support.manage', 'support.reply', { number: t.ticketNo, subject: t.subject }, `/support/${id}`);
      }
      return m;
    });
  }
  update(id: string, b: In<typeof v.supportUpdate>) {
    return inTx(this.db, async (tx) => {
      const t = found(await tx.supportTicket.findUnique({ where: { id } }), 'Ticket');
      if (b.status && b.status !== t.status) assertTransition('supportTicket', t.status, b.status);
      if (b.assigneeId) found(await tx.user.findFirst({ where: { id: b.assigneeId, userRoles: { some: { tenantId: null, role: { rolePermissions: { some: { permission: { code: 'support.manage' } } } } } } } }), 'Support agent');
      const after = await tx.supportTicket.update({ where: { id }, data: b });
      await this.audit.record(tx, 'SupportTicket.update', 'SupportTicket', id, { before: { status: t.status, assigneeId: t.assigneeId }, after: b, tenantId: t.tenantId });
      return after;
    });
  }

  // Disputes ----------------------------------------------------------------------------------------------------
  dispute(b: In<typeof v.dispute>) {
    return inTx(this.db, async (tx) => {
      const customer = customerId();
      const vo = found(await tx.vendorOrder.findFirst({ where: { id: b.vendorOrderId, order: { customerId: customer } }, include: { order: true } }), 'Order');
      const started = vo.deliveredAt ?? vo.createdAt;
      if (!['DELIVERED', 'OUT_FOR_DELIVERY', 'DELIVERY_FAILED'].includes(vo.status)) throw conflict('NOT_DISPUTABLE', 'You can cancel this order instead of raising a dispute');
      if (Date.now() - started.getTime() > DISPUTE_DAYS * 86_400_000) throw conflict('TOO_LATE', `Raise a dispute within ${DISPUTE_DAYS} days of delivery`);
      if (toMinor(b.claimedAmount) > toMinor(vo.total)) throw badRequest('CLAIM_TOO_HIGH', `This order was ₹${vo.total.toFixed(2)}`);
      return asSystem(async () => {
        if (await tx.dispute.count({ where: { vendorOrderId: vo.id, status: { in: ['OPEN', 'UNDER_REVIEW'] } } })) throw conflict('ALREADY_OPEN', 'A dispute for this order is already open');
        const d = await tx.dispute.create({ data: { ...b, tenantId: vo.tenantId, customerId: customer, disputeNo: docNo('DPT') } });
        await this.audit.record(tx, 'Dispute.open', 'Dispute', d.id, { after: b, tenantId: vo.tenantId });
        await this.notify.notifyTenant(tx, vo.tenantId, 'orders.fulfil', 'order.status', { number: vo.vendorOrderNo, status: 'disputed by the customer', remarks: b.description }, `/disputes/${d.id}`);
        await this.notify.notifyPlatform(tx, 'support.manage', 'support.reply', { number: d.disputeNo, subject: `Dispute on ${vo.vendorOrderNo}` }, `/disputes/${d.id}`);
        return d;
      });
    });
  }
  evidence(id: string, b: In<typeof v.disputeEvidence>) {
    return inTx(this.db, async (tx) => {
      const d = found(await tx.dispute.findUnique({ where: { id } }), 'Dispute');
      if (!['OPEN', 'UNDER_REVIEW'].includes(d.status)) throw conflict('DISPUTE_CLOSED', 'This dispute is already decided');
      await this.files.assertUsable(tx, b.fileId);
      return tx.disputeEvidence.create({ data: { ...b, disputeId: id, submittedById: userId() } });
    });
  }
  private step<T>(id: string, fn: (tx: Tx, d: Prisma.DisputeGetPayload<{ include: { vendorOrder: { include: { order: true } } } }>) => Promise<T>) { return inTx(this.db, async (tx) => { await lock(tx, 'disputes', id); const own = found(await tx.dispute.findUnique({ where: { id } }), 'Dispute'); return asSystem(async () => fn(tx, await tx.dispute.findUniqueOrThrow({ where: { id: own.id }, include: { vendorOrder: { include: { order: true } } } }))); }); }
  withdraw(id: string) { return this.step(id, async (tx, d) => { assertTransition('dispute', d.status, 'WITHDRAWN'); return tx.dispute.update({ where: { id }, data: { status: 'WITHDRAWN' } }); }); }
  review(id: string) { return this.step(id, async (tx, d) => { assertTransition('dispute', d.status, 'UNDER_REVIEW'); await this.audit.record(tx, 'Dispute.review', 'Dispute', id, { tenantId: d.tenantId }); return tx.dispute.update({ where: { id }, data: { status: 'UNDER_REVIEW' } }); }); }
  resolve(id: string, b: In<typeof v.disputeResolution>) {
    return this.step(id, async (tx, d) => {
      const to = b.outcome === 'REFUND' ? 'RESOLVED_REFUND' : 'RESOLVED_NO_ACTION';
      assertTransition('dispute', d.status, to);
      const vo = d.vendorOrder;
      if (b.outcome === 'REFUND') {
        if (toMinor(b.refundAmount!) > toMinor(vo.total)) throw badRequest('REFUND_TOO_HIGH', `This order was ₹${vo.total.toFixed(2)}`);
        if (vo.status !== 'DELIVERED') throw conflict('NOT_DELIVERED', 'Record the return of this order first; the return refunds it in full');
        if (vo.order.paymentMethod === 'CREDIT') await this.orders.chargeBack(tx, vo, b.refundAmount!, `Dispute ${d.disputeNo}`, 'Dispute', id, false);
        else { const p = found(await tx.payment.findFirst({ where: { purpose: 'ORDER', status: { in: ['CAPTURED', 'PARTIALLY_REFUNDED'] }, OR: [{ referenceId: vo.orderId, method: { not: 'COD' } }, { method: 'COD', paymentAllocations: { some: { vendorOrderId: vo.id } } }] } }), 'Payment'); await this.payments.requestRefund(tx, p, { amount: b.refundAmount!, reason: `Dispute ${d.disputeNo}`, vendorOrderId: vo.id, auto: true }); }
      }
      const after = await tx.dispute.update({ where: { id }, data: { status: to, resolution: b.resolution, refundAmount: b.outcome === 'REFUND' ? b.refundAmount : null, resolvedById: userId(), resolvedAt: new Date() } });
      const c = await tx.customer.findUniqueOrThrow({ where: { id: d.customerId } });
      await this.notify.notify(tx, [c.userId], 'order.status', { number: vo.vendorOrderNo, status: b.outcome === 'REFUND' ? 'dispute accepted, refund started' : 'dispute closed', remarks: b.resolution }, { link: `/disputes/${id}` });
      await this.notify.notifyTenant(tx, d.tenantId, 'orders.fulfil', 'order.status', { number: vo.vendorOrderNo, status: b.outcome === 'REFUND' ? 'dispute decided for the customer' : 'dispute closed without refund', remarks: b.resolution }, `/disputes/${id}`);
      await this.audit.record(tx, 'Dispute.resolve', 'Dispute', id, { before: { status: d.status }, after: b, tenantId: d.tenantId });
      return after;
    });
  }
}
@ApiTags('Support') @Controller('support')
export class SupportController {
  constructor(private readonly db: Db, private readonly support: SupportService) {}
  @Get('tickets') @Route({ summary: 'Support tickets in scope', can: ['support.create', 'support.manage'], paged: true, returns: 'SupportTicket' }) list(@Filter() q: v.ListQuery) { return paginate(this.db.supportTicket, q, { where: this.support.scope(), search: ['ticketNo', 'subject'], filters: ['status', 'category', 'priority', 'assigneeId'], sort: ['updatedAt'] }); }
  @Get('tickets/:id') @Route({ summary: 'One ticket with its conversation', can: ['support.create', 'support.manage'], returns: 'SupportTicket' }) one(@Param('id', ParseUUIDPipe) id: string) { return this.support.one(id); }
  @Post('tickets') @Route({ summary: 'Ask for help', can: ['support.create'], body: v.supportTicket, returns: 'SupportTicket' }) create(@Input() b: In<typeof v.supportTicket>) { return this.support.create(b); }
  @Post('tickets/:id/messages') @Route({ summary: 'Reply; support staff can add internal notes', can: ['support.create', 'support.manage'], body: v.supportMessage, returns: 'SupportMessage' }) reply(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.supportMessage>) { return this.support.reply(id, b); }
  @Patch('tickets/:id') @Route({ summary: 'Change status, priority or assignee', can: ['support.manage'], body: v.supportUpdate, returns: 'SupportTicket' }) update(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.supportUpdate>) { if (ctx().mode !== 'platform') throw notFound('Ticket'); return this.support.update(id, b); }
  @Get('disputes') @Route({ summary: 'Disputes in scope', can: ['support.create', 'support.manage', 'orders.read'], paged: true, returns: 'Dispute' }) disputes(@Filter() q: v.ListQuery) { return paginate(this.db.dispute, q, { search: ['disputeNo', 'vendorOrder.vendorOrderNo'], filters: ['status', 'reason', 'vendorOrderId'], sort: ['claimedAmount'], include: { vendorOrder: { select: { vendorOrderNo: true, orderId: true, total: true, vendor: { select: { displayName: true } } } }, customer: { select: { name: true } } } }); }
  @Get('disputes/:id') @Route({ summary: 'One dispute with evidence', can: ['support.create', 'support.manage', 'orders.read'], returns: 'Dispute' }) async dispute(@Param('id', ParseUUIDPipe) id: string) { const d = found(await this.db.dispute.findUnique({ where: { id }, include: { disputeEvidences: { orderBy: { createdAt: 'asc' } }, vendorOrder: { select: { id: true, vendorOrderNo: true, orderId: true, status: true, total: true, deliveredAt: true, vendor: { select: { displayName: true } }, orderItems: { select: { productName: true, variantName: true, quantity: true } } } }, customer: { select: { name: true } } } }), 'Dispute'); const people = await asSystem(async () => this.db.user.findMany({ where: { id: { in: d.disputeEvidences.map((e) => e.submittedById) } }, select: { id: true, fullName: true } })); return { ...d, disputeEvidences: d.disputeEvidences.map((e) => ({ ...e, submittedBy: people.find((p) => p.id === e.submittedById)?.fullName ?? null })) }; }
  @Post('disputes') @Route({ summary: 'Dispute an order', can: ['orders.place'], body: v.dispute, returns: 'Dispute' }) raise(@Input() b: In<typeof v.dispute>) { return this.support.dispute(b); }
  @Post('disputes/:id/evidence') @Route({ summary: 'Add a statement or photo', can: ['orders.place', 'orders.fulfil', 'support.manage'], body: v.disputeEvidence, returns: 'DisputeEvidence' }) evidence(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.disputeEvidence>) { return this.support.evidence(id, b); }
  @Post('disputes/:id/withdraw') @Route({ summary: 'Withdraw a dispute', can: ['orders.place'], returns: 'Dispute', status: 200 }) withdraw(@Param('id', ParseUUIDPipe) id: string) { return this.support.withdraw(id); }
  @Post('disputes/:id/review') @Route({ summary: 'Take a dispute into review', can: ['support.manage'], returns: 'Dispute', status: 200 }) review(@Param('id', ParseUUIDPipe) id: string) { return this.support.review(id); }
  @Post('disputes/:id/resolve') @Route({ summary: 'Decide a dispute; a refund is started automatically', can: ['support.manage'], body: v.disputeResolution, returns: 'Dispute', status: 200 }) resolve(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.disputeResolution>) { return this.support.resolve(id, b); }
}
