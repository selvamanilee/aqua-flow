import { Controller, Get, Injectable, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { assertTransition, toMinor } from '@aquaflow/shared';
import * as v from '@aquaflow/validation';
import { AuditService } from '../core/audit.service';
import { tenantId, userId } from '../core/auth.guard';
import { asSystem, ctx } from '../core/context';
import { crudController, day } from '../core/crud';
import { docNo, encryptField, handoverCode, safeEqual } from '../core/crypto';
import { Db, DeliveryAssignment, DeliveryStatus, inTx, lock, Prisma, Tx } from '../core/db';
import { badRequest, conflict, forbidden, found } from '../core/errors';
import { Filter, In, Input, Route } from '../core/http';
import { paginate } from '../core/list';
import { PgBus } from '../core/realtime';
import { OrderService } from './commerce';
import { FileService } from './files';
import { NotificationService } from './notifications';
import { MemberService } from './tenancy';

export const MAX_OTP_ATTEMPTS = 5;
const PARTNER_PUBLIC = { accountNumberEnc: true } as const;
const DETAIL = { partner: { select: { id: true, fullName: true, phone: true, userId: true } }, vehicle: { select: { registrationNo: true, type: true } }, deliveryStops: { orderBy: { sequence: 'asc' as const } }, vendorOrder: { select: { id: true, vendorOrderNo: true, status: true, total: true, warehouse: { select: { name: true } }, orderItems: { select: { productName: true, variantName: true, quantity: true, isReturnableJar: true } }, order: { select: { id: true, shippingAddress: true, deliverySlot: true, notes: true, paymentMethod: true, customer: { select: { name: true, phone: true } } } } } } } satisfies Prisma.DeliveryAssignmentInclude;

@Injectable()
export class DeliveryService {
  constructor(private readonly db: Db, private readonly orders: OrderService, private readonly files: FileService, private readonly notify: NotificationService, private readonly audit: AuditService) {}

  assign(b: In<typeof v.deliveryAssignment>) {
    return inTx(this.db, async (tx) => {
      const vo = found(await tx.vendorOrder.findUnique({ where: { id: b.vendorOrderId }, include: { order: true, warehouse: { include: { address: true } } } }), 'Order');
      const partner = found(await tx.deliveryPartner.findUnique({ where: { id: b.partnerId } }), 'Delivery partner');
      if (partner.tenantId !== vo.tenantId) throw badRequest('PARTNER_MISMATCH', 'This partner works for another business');
      if (partner.status !== 'VERIFIED') throw conflict('PARTNER_NOT_VERIFIED', 'Verify this delivery partner before you assign work');
      if (b.vehicleId) found(await tx.fleetVehicle.findFirst({ where: { id: b.vehicleId, tenantId: vo.tenantId, status: { not: 'RETIRED' } } }), 'Vehicle');
      if (!['ACCEPTED', 'PACKED', 'DELIVERY_FAILED'].includes(vo.status)) throw conflict('NOT_READY', 'Accept the order before you assign its delivery');
      if (await tx.deliveryAssignment.count({ where: { vendorOrderId: vo.id, status: { in: ['ASSIGNED', 'ACCEPTED', 'OUT_FOR_DELIVERY'] } } })) throw conflict('ALREADY_ASSIGNED', 'This order already has an open delivery');
      if (vo.status === 'DELIVERY_FAILED') await this.orders.move(tx, vo.id, 'PACKED', 'Delivery rescheduled');
      const a = await tx.deliveryAssignment.create({ data: { tenantId: vo.tenantId, vendorOrderId: vo.id, partnerId: partner.id, vehicleId: b.vehicleId ?? partner.vehicleId, assignmentNo: docNo('DLV'), scheduledDate: day(b.scheduledDate), slot: b.slot ?? vo.order.deliverySlot, sequence: b.sequence, codAmount: vo.order.paymentMethod === 'COD' ? vo.total : 0, assignedById: userId() } });
      await tx.deliveryStop.createMany({ data: [{ tenantId: vo.tenantId, assignmentId: a.id, sequence: 1, kind: 'PICKUP', address: { name: vo.warehouse.name, ...JSON.parse(JSON.stringify(vo.warehouse.address ?? {})) } }, { tenantId: vo.tenantId, assignmentId: a.id, sequence: 2, kind: 'DROP', address: vo.order.shippingAddress as Prisma.InputJsonValue }] });
      await this.notify.notify(tx, [partner.userId], 'delivery.assigned', { number: vo.vendorOrderNo, date: b.scheduledDate }, { tenantId: vo.tenantId, link: `/deliveries/${a.id}` });
      await this.audit.record(tx, 'Delivery.assign', 'DeliveryAssignment', a.id, { after: b, tenantId: vo.tenantId });
      return a;
    });
  }
  async me(tx: Tx | Db = this.db) { return found(await tx.deliveryPartner.findFirst({ where: { userId: userId() } }), 'Delivery partner profile'); }
  /** The assignment, provided it belongs to the signed-in partner. */
  private async mine(tx: Tx, id: string): Promise<DeliveryAssignment> {
    await lock(tx, 'delivery_assignments', id);
    const partner = await this.me(tx);
    return found(await tx.deliveryAssignment.findFirst({ where: { id, partnerId: partner.id } }), 'Delivery');
  }
  private async set(tx: Tx, a: DeliveryAssignment, to: DeliveryStatus, data: Prisma.DeliveryAssignmentUncheckedUpdateInput = {}): Promise<DeliveryAssignment> {
    assertTransition('delivery', a.status, to);
    const after = await tx.deliveryAssignment.update({ where: { id: a.id }, data: { ...data, status: to } });
    await this.audit.record(tx, `Delivery.${to.toLowerCase()}`, 'DeliveryAssignment', a.id, { before: { status: a.status }, after: { status: to, reason: data.failureReason }, tenantId: a.tenantId });
    await PgBus.publish(tx, `tenant:${a.tenantId}`, 'delivery.changed', { id: a.id });
    return after;
  }
  /** Repeating a step that already happened returns the current state, so an offline device can safely replay its queue. */
  private step(id: string, done: DeliveryStatus[], fn: (tx: Tx, a: DeliveryAssignment) => Promise<DeliveryAssignment>) { return inTx(this.db, async (tx) => { const a = await this.mine(tx, id); return done.includes(a.status) ? a : fn(tx, a); }); }
  accept(id: string) { return this.step(id, ['ACCEPTED', 'OUT_FOR_DELIVERY', 'DELIVERED'], (tx, a) => this.set(tx, a, 'ACCEPTED')); }
  decline(id: string, reason: string) {
    return this.step(id, ['DECLINED'], async (tx, a) => { const after = await this.set(tx, a, 'DECLINED', { failureReason: reason }); await this.notify.notifyTenant(tx, a.tenantId, 'deliveries.manage', 'order.status', { number: a.assignmentNo, status: 'declined by the partner', remarks: reason }, '/deliveries'); return after; });
  }
  start(id: string) {
    return this.step(id, ['OUT_FOR_DELIVERY', 'DELIVERED'], async (tx, a) => {
      const vo = await this.orders.move(tx, a.vendorOrderId, 'OUT_FOR_DELIVERY');
      await tx.deliveryStop.updateMany({ where: { assignmentId: id, kind: 'PICKUP' }, data: { completedAt: new Date() } });
      const order = await tx.order.findUniqueOrThrow({ where: { id: vo.orderId }, include: { customer: true } });
      await this.notify.notify(tx, [order.customer.userId], 'delivery.started', { number: vo.vendorOrderNo }, { link: `/orders/${order.id}` });
      return this.set(tx, a, 'OUT_FOR_DELIVERY', { startedAt: new Date() });
    });
  }
  async track(id: string, b: In<typeof v.tracking>) {
    const partner = await this.me();
    const a = found(await this.db.deliveryAssignment.findFirst({ where: { id, partnerId: partner.id }, include: { vendorOrder: { include: { order: { include: { customer: { select: { userId: true } } } } } } } }), 'Delivery');
    if (a.status !== 'OUT_FOR_DELIVERY') return { recorded: 0 }; // late points from an offline device are dropped, never shown
    const points = b.points.filter((p) => a.startedAt && new Date(p.recordedAt) >= a.startedAt && new Date(p.recordedAt).getTime() <= Date.now() + 60_000);
    if (!points.length) return { recorded: 0 };
    await this.db.deliveryTracking.createMany({ data: points.map((p) => ({ tenantId: a.tenantId, assignmentId: id, latitude: p.latitude, longitude: p.longitude, recordedAt: new Date(p.recordedAt) })) });
    const last = points.reduce((x, y) => (x.recordedAt > y.recordedAt ? x : y));
    for (const room of [`user:${a.vendorOrder.order.customer.userId}`, `tenant:${a.tenantId}`]) await PgBus.publish(this.db, room, 'delivery.location', { orderId: a.vendorOrder.orderId, assignmentId: id, latitude: last.latitude, longitude: last.longitude, at: last.recordedAt });
    return { recorded: points.length };
  }
  async complete(id: string, b: In<typeof v.deliveryComplete>) {
    const partner = await this.me();
    const current = found(await this.db.deliveryAssignment.findFirst({ where: { id, partnerId: partner.id } }), 'Delivery');
    if (current.status === 'DELIVERED') return current;
    if (current.status !== 'OUT_FOR_DELIVERY') throw conflict('NOT_STARTED', 'Start this delivery first');
    // Counted before the check and outside the transaction, so failed guesses always stick.
    const { count } = await this.db.deliveryAssignment.updateMany({ where: { id, otpAttempts: { lt: MAX_OTP_ATTEMPTS } }, data: { otpAttempts: { increment: 1 } } });
    if (!count) throw conflict('CODE_LOCKED', 'Too many wrong codes. Record this delivery as failed and contact your dispatcher.');
    if (!safeEqual(b.otp, handoverCode('delivery', id))) throw badRequest('CODE_WRONG', `This code is not correct. ${MAX_OTP_ATTEMPTS - current.otpAttempts - 1} attempts left.`);
    if (toMinor(b.codCollected) !== toMinor(current.codAmount)) throw badRequest('COD_MISMATCH', `Collect exactly ₹${current.codAmount.toFixed(2)} in cash`);
    return this.step(id, ['DELIVERED'], async (tx, a) => {
      await this.files.assertUsable(tx, b.photoFileId);
      const after = await this.set(tx, a, 'DELIVERED', { completedAt: new Date(), jarsCollected: b.jarsCollected });
      await tx.deliveryStop.updateMany({ where: { assignmentId: id, kind: 'DROP' }, data: { completedAt: new Date() } });
      await tx.deliveryProof.createMany({ data: [{ tenantId: a.tenantId, assignmentId: id, kind: 'OTP', receivedBy: b.receivedBy, capturedAt: new Date() }, ...(b.photoFileId ? [{ tenantId: a.tenantId, assignmentId: id, kind: 'PHOTO' as const, fileId: b.photoFileId, receivedBy: b.receivedBy, capturedAt: new Date() }] : [])] });
      await tx.deliveryFee.create({ data: { tenantId: a.tenantId, assignmentId: id, partnerId: partner.id, amount: partner.feePerDelivery } });
      await tx.deliveryPartner.update({ where: { id: partner.id }, data: { deliveriesCompleted: { increment: 1 } } });
      await this.orders.complete(tx, a.vendorOrderId, { codCollected: b.codCollected, jarsCollected: b.jarsCollected, partner: { id: partner.id, fee: partner.feePerDelivery.toFixed(2), assignmentId: id } });
      return after;
    });
  }
  fail(id: string, b: In<typeof v.deliveryFail>) {
    return this.step(id, ['FAILED', 'RETURNED'], async (tx, a) => {
      await this.files.assertUsable(tx, b.photoFileId);
      if (b.photoFileId) await tx.deliveryProof.create({ data: { tenantId: a.tenantId, assignmentId: id, kind: 'PHOTO', fileId: b.photoFileId, capturedAt: new Date() } });
      await this.orders.move(tx, a.vendorOrderId, 'DELIVERY_FAILED', b.reason);
      const after = await this.set(tx, a, 'FAILED', { failureReason: b.reason, completedAt: new Date() });
      await this.notify.notifyTenant(tx, a.tenantId, 'deliveries.manage', 'order.status', { number: a.assignmentNo, status: 'failed', remarks: b.reason }, '/deliveries');
      return after;
    });
  }
  /** The business confirms that undelivered goods are back; the customer is refunded and the stock is put away or written off. */
  returned(id: string, b: In<typeof v.deliveryReturn>) {
    return inTx(this.db, async (tx) => {
      await lock(tx, 'delivery_assignments', id);
      const a = found(await tx.deliveryAssignment.findUnique({ where: { id } }), 'Delivery');
      const after = await this.set(tx, a, 'RETURNED');
      await tx.deliveryReturn.create({ data: { tenantId: a.tenantId, assignmentId: id, vendorOrderId: a.vendorOrderId, reason: b.remarks ?? a.failureReason ?? 'Returned', restocked: b.restock, receivedById: userId() } });
      await this.orders.stop(tx, a.vendorOrderId, 'RETURNED', a.failureReason ?? 'Returned undelivered', b.restock);
      return after;
    });
  }
  cancel(id: string, reason: string) {
    return inTx(this.db, async (tx) => { await lock(tx, 'delivery_assignments', id); const a = found(await tx.deliveryAssignment.findUnique({ where: { id } }), 'Delivery'); return this.set(tx, a, 'CANCELLED', { failureReason: reason }); });
  }
}

@ApiTags('Deliveries') @Controller('deliveries')
export class DeliveriesController {
  constructor(private readonly db: Db, private readonly deliveries: DeliveryService) {}
  @Get() @Route({ summary: 'Deliveries of my business', can: ['deliveries.read'], paged: true, returns: 'DeliveryAssignment' })
  list(@Filter() q: v.ListQuery) { return paginate(this.db.deliveryAssignment, q, { search: ['assignmentNo', 'vendorOrder.vendorOrderNo', 'partner.fullName'], filters: ['status', 'partnerId'], sort: ['scheduledDate', 'sequence'], dateField: 'scheduledDate', orderBy: [{ scheduledDate: 'desc' }, { sequence: 'asc' }], include: DETAIL }); }
  @Get('mine') @Route({ summary: 'Deliveries assigned to me', can: ['deliveries.execute'], paged: true, returns: 'DeliveryAssignment' })
  async mine(@Filter() q: v.ListQuery) { const p = await this.deliveries.me(); return paginate(this.db.deliveryAssignment, q, { where: { partnerId: p.id }, filters: ['status'], sort: ['scheduledDate'], dateField: 'scheduledDate', orderBy: [{ scheduledDate: 'asc' }, { sequence: 'asc' }], include: DETAIL }); }
  @Get('mine/earnings') @Route({ summary: 'My delivery earnings and payouts', can: ['deliveries.execute'] })
  async earnings() {
    const p = await this.deliveries.me();
    const [entries, payouts] = await Promise.all([this.db.deliveryPartnerLedger.findMany({ where: { deliveryPartnerId: p.id }, orderBy: { createdAt: 'desc' }, take: 50 }), this.db.deliveryPartnerPayout.findMany({ where: { deliveryPartnerId: p.id }, orderBy: { createdAt: 'desc' }, take: 20 })]);
    return { id: p.id, balance: p.ledgerBalance, minPayout: p.minPayout, deliveriesCompleted: p.deliveriesCompleted, bankLast4: p.accountLast4, bankVerified: !!p.bankVerifiedAt, entries, payouts };
  }
  @Get(':id') @Route({ summary: 'One delivery', can: ['deliveries.read', 'deliveries.execute'], returns: 'DeliveryAssignment' })
  async one(@Param('id', ParseUUIDPipe) id: string) {
    const own = ctx().permissions.has('deliveries.read') ? {} : { partnerId: (await this.deliveries.me()).id };
    return found(await this.db.deliveryAssignment.findFirst({ where: { id, ...own }, include: { ...DETAIL, deliveryProofs: true, deliveryReturn: true, deliveryFee: true, deliveryTrackings: { orderBy: { recordedAt: 'desc' }, take: 100 } } }), 'Delivery');
  }
  @Post() @Route({ summary: 'Assign a packed order to a partner or driver', can: ['deliveries.manage'], body: v.deliveryAssignment, returns: 'DeliveryAssignment' }) assign(@Input() b: In<typeof v.deliveryAssignment>) { return this.deliveries.assign(b); }
  @Post(':id/cancel') @Route({ summary: 'Withdraw an assignment that has not started', can: ['deliveries.manage'], body: v.reason, returns: 'DeliveryAssignment', status: 200 }) cancel(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.reason>) { return this.deliveries.cancel(id, b.reason); }
  @Post(':id/accept') @Route({ summary: 'Accept a delivery', can: ['deliveries.execute'], returns: 'DeliveryAssignment', status: 200 }) accept(@Param('id', ParseUUIDPipe) id: string) { return this.deliveries.accept(id); }
  @Post(':id/decline') @Route({ summary: 'Decline a delivery', can: ['deliveries.execute'], body: v.reason, returns: 'DeliveryAssignment', status: 200 }) decline(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.reason>) { return this.deliveries.decline(id, b.reason); }
  @Post(':id/start') @Route({ summary: 'Leave with the goods', can: ['deliveries.execute'], returns: 'DeliveryAssignment', status: 200 }) start(@Param('id', ParseUUIDPipe) id: string) { return this.deliveries.start(id); }
  @Post(':id/tracking') @Route({ summary: 'Send location points', can: ['deliveries.execute'], body: v.tracking, status: 200 }) track(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.tracking>) { return this.deliveries.track(id, b); }
  @Post(':id/complete') @Route({ summary: 'Hand over against the customer code', can: ['deliveries.execute'], body: v.deliveryComplete, returns: 'DeliveryAssignment', status: 200 }) complete(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.deliveryComplete>) { return this.deliveries.complete(id, b); }
  @Post(':id/fail') @Route({ summary: 'Record a failed attempt', can: ['deliveries.execute'], body: v.deliveryFail, returns: 'DeliveryAssignment', status: 200 }) fail(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.deliveryFail>) { return this.deliveries.fail(id, b); }
  @Post(':id/return') @Route({ summary: 'Take undelivered goods back into the warehouse', can: ['deliveries.manage', 'inventory.manage'], body: v.deliveryReturn, returns: 'DeliveryAssignment', status: 200 }) returned(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.deliveryReturn>) { return this.deliveries.returned(id, b); }
}

@ApiTags('Fleet') @Controller('delivery-partners')
export class DeliveryPartnersController {
  constructor(private readonly db: Db, private readonly members: MemberService, private readonly audit: AuditService) {}
  @Get() @Route({ summary: 'Delivery partners and drivers', can: ['fleet.manage', 'deliveries.manage', 'deliveries.read'], paged: true, returns: 'DeliveryPartner' })
  list(@Filter() q: v.ListQuery) { return paginate(this.db.deliveryPartner, q, { search: ['fullName', 'phone', 'code'], filters: ['status', 'kind'], sort: ['fullName', 'deliveriesCompleted'], omit: PARTNER_PUBLIC }); }
  @Get(':id') @Route({ summary: 'One delivery partner', can: ['fleet.manage', 'deliveries.manage', 'deliveries.read'], returns: 'DeliveryPartner' }) async one(@Param('id', ParseUUIDPipe) id: string) { return found(await this.db.deliveryPartner.findUnique({ where: { id }, omit: PARTNER_PUBLIC, include: { vehicle: true } }), 'Delivery partner'); }
  @Post() @Route({ summary: 'Register a delivery partner or driver', can: ['fleet.manage'], body: v.deliveryPartner, returns: 'DeliveryPartner' })
  create(@Input() b: In<typeof v.deliveryPartner>) {
    return inTx(this.db, async (tx) => {
      const { createLogin, email, ...data } = b;
      if (b.vehicleId) found(await tx.fleetVehicle.findUnique({ where: { id: b.vehicleId } }), 'Vehicle');
      const user = createLogin ? await this.members.addMember(tx, tenantId(), { fullName: b.fullName, phone: b.phone, email, roleCode: b.kind === 'DRIVER' ? 'DRIVER' : 'DELIVERY_PARTNER' }) : null;
      if (user && (await asSystem(async () => tx.deliveryPartner.findUnique({ where: { userId: user.id } })))) throw conflict('ALREADY_REGISTERED', 'This person is already registered as a delivery partner');
      const row = await tx.deliveryPartner.create({ data: { ...data, tenantId: tenantId(), userId: user?.id, code: docNo('DP') }, omit: PARTNER_PUBLIC });
      await this.audit.record(tx, 'DeliveryPartner.create', 'DeliveryPartner', row.id, { after: row });
      return row;
    });
  }
  @Patch(':id') @Route({ summary: 'Update a delivery partner', can: ['fleet.manage'], body: v.deliveryPartnerUpdate, returns: 'DeliveryPartner' })
  update(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.deliveryPartnerUpdate>) { return inTx(this.db, async (tx) => { if (b.vehicleId) found(await tx.fleetVehicle.findUnique({ where: { id: b.vehicleId } }), 'Vehicle'); const row = await tx.deliveryPartner.update({ where: { id }, data: b, omit: PARTNER_PUBLIC }); await this.audit.record(tx, 'DeliveryPartner.update', 'DeliveryPartner', id, { after: b, tenantId: row.tenantId }); return row; }); }
  @Post(':id/verification') @Route({ summary: 'Verify, reject or suspend a delivery partner', can: ['fleet.manage'], body: v.verification, returns: 'DeliveryPartner', status: 200 })
  verify(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.verification>) {
    return inTx(this.db, async (tx) => {
      const p = found(await tx.deliveryPartner.findUnique({ where: { id } }), 'Delivery partner');
      if (b.status === 'VERIFIED' && !p.licenceNo) throw badRequest('LICENCE_REQUIRED', 'Add the driving licence number first');
      if (p.status !== b.status) assertTransition('technician', p.status, b.status); // people share one verification lifecycle
      const row = await tx.deliveryPartner.update({ where: { id }, data: { status: b.status, statusReason: b.reason ?? null }, omit: PARTNER_PUBLIC });
      await this.audit.record(tx, 'DeliveryPartner.verification', 'DeliveryPartner', id, { before: { status: p.status }, after: b, tenantId: p.tenantId });
      return row;
    });
  }
  @Post(':id/bank') @Route({ summary: 'Set the payout account; it must be verified again', can: ['fleet.manage', 'deliveries.execute'], body: v.payeeBank, returns: 'DeliveryPartner', status: 200 })
  bank(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.payeeBank>) {
    return inTx(this.db, async (tx) => {
      const p = found(await tx.deliveryPartner.findUnique({ where: { id } }), 'Delivery partner');
      if (!ctx().permissions.has('fleet.manage') && p.userId !== userId()) throw forbidden();
      const row = await tx.deliveryPartner.update({ where: { id }, data: { accountHolder: b.accountHolder, accountNumberEnc: encryptField(b.accountNumber), accountLast4: b.accountNumber.slice(-4), ifsc: b.ifsc, bankVerifiedAt: null }, omit: PARTNER_PUBLIC });
      await this.audit.record(tx, 'DeliveryPartner.bank', 'DeliveryPartner', id, { after: { last4: row.accountLast4 }, tenantId: p.tenantId });
      return row;
    });
  }
  @Post(':id/bank/verify') @Route({ summary: 'Confirm that the payout account belongs to this person', can: ['vendors.review', 'payouts.approve'], returns: 'DeliveryPartner', status: 200 })
  verifyBank(@Param('id', ParseUUIDPipe) id: string) { return inTx(this.db, async (tx) => { const p = found(await tx.deliveryPartner.findUnique({ where: { id } }), 'Delivery partner'); if (!p.accountLast4) throw badRequest('NO_ACCOUNT', 'No bank account has been added'); const row = await tx.deliveryPartner.update({ where: { id }, data: { bankVerifiedAt: new Date() }, omit: PARTNER_PUBLIC }); await this.audit.record(tx, 'DeliveryPartner.bank_verified', 'DeliveryPartner', id, { after: { last4: p.accountLast4 }, tenantId: p.tenantId }); return row; }); }
}
export const VehiclesController = crudController({ path: 'vehicles', tag: 'Fleet', model: 'FleetVehicle', label: 'vehicle', read: ['fleet.manage', 'deliveries.read'], write: ['fleet.manage'], schema: v.vehicle, removable: true, list: { search: ['registrationNo', 'type'], filters: ['status'], sort: ['registrationNo', 'insuranceExpiry'] }, prepare: async (_tx, input) => ({ ...input, ...(input.insuranceExpiry && { insuranceExpiry: day(input.insuranceExpiry) }) }) });
