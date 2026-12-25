import { Controller, Get, Injectable, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { addDays, addMonths, assertTransition, fromMinor, percentOf, priceExclusive, selectPrice, taxIncluded, todayIn, toMinor } from '@aquaflow/shared';
import type { SERVICE_TYPES } from '@aquaflow/types';
import * as v from '@aquaflow/validation';
import { AuditService } from '../core/audit.service';
import { customerId, tenantId, userId } from '../core/auth.guard';
import { CacheService } from '../core/cache.service';
import { asSystem, ctx } from '../core/context';
import { crudController, day } from '../core/crud';
import { docNo, encryptField, handoverCode, safeEqual } from '../core/crypto';
import { AssignmentStatus, BookingStatus, Db, inTx, lock, Prisma, ServiceBooking, ServiceTicket, TicketStatus, Tx } from '../core/db';
import { badRequest, conflict, forbidden, found, notFound } from '../core/errors';
import { Filter, In, Input, Route } from '../core/http';
import { JobService } from '../core/jobs';
import { paginate } from '../core/list';
import { PgBus } from '../core/realtime';
import { MAX_OTP_ATTEMPTS } from './deliveries';
import { FileService } from './files';
import { InvoiceService, LedgerService } from './finance';
import { NotificationService } from './notifications';
import { PaymentService } from './payments';
import { StockService } from './stock';
import { MemberService } from './tenancy';
import { uniqueSlug, VendorService } from './vendors';

const TECH_PUBLIC = { accountNumberEnc: true } as const;
const OPEN_ASSIGNMENT: AssignmentStatus[] = ['ASSIGNED', 'ACCEPTED'];
const iso = (d: Date) => d.toISOString().slice(0, 10);
export interface NewBooking { serviceProductId: string; customerId: string; address: Record<string, any>; scheduledDate: string; slot: string; notes?: string; assetDetails?: object; warrantyId?: string; amcScheduleId?: string }

@Injectable()
export class ServiceJobService {
  constructor(private readonly db: Db, private readonly payments: PaymentService, private readonly invoices: InvoiceService, private readonly ledger: LedgerService, private readonly stock: StockService, private readonly files: FileService, private readonly notify: NotificationService, private readonly audit: AuditService, jobs: JobService) {
    payments.captured('SERVICE', (tx, p) => this.onPaid(tx, p.referenceId, p.amount.toFixed(2), p.method === 'COD', p.id));
    jobs.every(60, 'services.quotations.expire', () => this.expireQuotations());
    jobs.every(360, 'services.autoverify', () => this.autoVerify());
  }
  private async setTicket(tx: Tx, t: ServiceTicket, to: TicketStatus): Promise<ServiceTicket> {
    assertTransition('ticket', t.status, to);
    await this.audit.record(tx, `ServiceTicket.${to.toLowerCase()}`, 'ServiceTicket', t.id, { before: { status: t.status }, after: { status: to }, tenantId: t.tenantId });
    const { customer } = await tx.serviceBooking.findUniqueOrThrow({ where: { id: t.bookingId }, select: { customer: { select: { userId: true } } } });
    for (const room of [`tenant:${t.tenantId}`, `user:${customer.userId}`]) await PgBus.publish(tx, room, 'service.changed', { ticketId: t.id });
    return tx.serviceTicket.update({ where: { id: t.id }, data: { status: to } });
  }
  private async setBooking(tx: Tx, b: ServiceBooking, to: BookingStatus, data: Prisma.ServiceBookingUncheckedUpdateInput = {}, remarks?: string): Promise<ServiceBooking> {
    assertTransition('booking', b.status, to);
    const after = await tx.serviceBooking.update({ where: { id: b.id }, data: { ...data, status: to } });
    const c = await tx.customer.findUniqueOrThrow({ where: { id: b.customerId } });
    await this.notify.notify(tx, [c.userId], 'service.status', { number: b.bookingNo, status: to.toLowerCase().replace('_', ' '), remarks }, { link: `/services/${b.id}` });
    return after;
  }

  // Booking ---------------------------------------------------------------------------------------------------
  book(b: In<typeof v.serviceBooking>) {
    return inTx(this.db, async (tx) => {
      const a = found(await tx.customerAddress.findFirst({ where: { id: b.addressId, deletedAt: null } }), 'Address');
      if (b.warrantyId) {
        const w = found(await tx.warranty.findUnique({ where: { id: b.warrantyId } }), 'Warranty');
        const sp = await tx.serviceProduct.findUnique({ where: { id: b.serviceProductId } });
        if (w.voidedAt || iso(w.endDate) < todayIn()) throw conflict('WARRANTY_ENDED', 'This warranty is no longer valid');
        if (sp?.tenantId !== w.tenantId) throw badRequest('WARRANTY_PROVIDER', 'Book a warranty visit with the business that gave the warranty');
      }
      const { id: _i, customerId: _c, createdAt: _a, updatedAt: _u, deletedAt: _d, isDefault: _f, ...address } = a;
      return this.create(tx, { ...b, customerId: customerId(), address: JSON.parse(JSON.stringify(address)) });
    });
  }
  create(tx: Tx, b: NewBooking): Promise<ServiceBooking> {
    return asSystem(async () => {
      const sp = found(await tx.serviceProduct.findFirst({ where: { id: b.serviceProductId, active: true, vendor: { status: 'ACTIVE' } }, include: { vendor: { include: { vendorServiceAreas: { where: { kind: 'RO_SERVICE', active: true, postalCode: b.address.postalCode } } } } } }), 'Service');
      if (!sp.vendor.vendorServiceAreas.length) throw badRequest('NOT_SERVICEABLE', `${sp.vendor.displayName} does not serve ${b.address.postalCode}`);
      if (b.scheduledDate < todayIn() || b.scheduledDate > addDays(todayIn(), 90)) throw badRequest('DATE_NOT_AVAILABLE', 'Choose a date within the next 90 days');
      const booking = await tx.serviceBooking.create({ data: { tenantId: sp.tenantId, vendorId: sp.vendorId, customerId: b.customerId, serviceProductId: sp.id, bookingNo: docNo('SRV'), address: b.address as Prisma.InputJsonValue, postalCode: b.address.postalCode, scheduledDate: day(b.scheduledDate), slot: b.slot, notes: b.notes, assetDetails: (b.assetDetails ?? {}) as Prisma.InputJsonValue, warrantyId: b.warrantyId, amcScheduleId: b.amcScheduleId } });
      await tx.serviceTicket.create({ data: { tenantId: sp.tenantId, bookingId: booking.id, ticketNo: docNo('TKT'), priority: sp.serviceType === 'REPAIR' ? 'HIGH' : 'NORMAL' } });
      await this.audit.record(tx, 'ServiceBooking.create', 'ServiceBooking', booking.id, { after: { service: sp.name, scheduledDate: b.scheduledDate }, tenantId: sp.tenantId });
      await this.notify.notifyTenant(tx, sp.tenantId, 'services.manage', 'service.booked', { number: booking.bookingNo, service: sp.name, date: b.scheduledDate, slot: b.slot }, `/bookings/${booking.id}`);
      return booking;
    });
  }
  private async booking(tx: Tx, id: string) { await lock(tx, 'service_bookings', id); return found(await tx.serviceBooking.findUnique({ where: { id }, include: { serviceTicket: true, serviceProduct: true } }), 'Booking'); }
  confirm(id: string) { return inTx(this.db, async (tx) => this.setBooking(tx, await this.booking(tx, id), 'CONFIRMED')); }
  reschedule(id: string, b: In<typeof v.reschedule>) {
    return inTx(this.db, async (tx) => {
      const x = await this.booking(tx, id);
      if (!['REQUESTED', 'CONFIRMED', 'ASSIGNED'].includes(x.status)) throw conflict('TOO_LATE', 'This visit can no longer be moved');
      if (b.scheduledDate < todayIn()) throw badRequest('DATE_NOT_AVAILABLE', 'Choose a future date');
      return asSystem(async () => {
        // A new time needs a technician who is free then, so the current assignment is released.
        if (x.status === 'ASSIGNED') { await tx.serviceAssignment.updateMany({ where: { ticketId: x.serviceTicket!.id, status: { in: OPEN_ASSIGNMENT } }, data: { status: 'REASSIGNED' } }); await this.setTicket(tx, x.serviceTicket!, 'OPEN'); await tx.serviceBooking.update({ where: { id }, data: { status: 'CONFIRMED' } }); }
        const after = await tx.serviceBooking.update({ where: { id }, data: { scheduledDate: day(b.scheduledDate), slot: b.slot } });
        await this.notify.notifyTenant(tx, x.tenantId, 'services.manage', 'service.booked', { number: x.bookingNo, service: `${x.serviceProduct.name} (moved)`, date: b.scheduledDate, slot: b.slot }, `/bookings/${id}`);
        await this.audit.record(tx, 'ServiceBooking.reschedule', 'ServiceBooking', id, { before: { scheduledDate: x.scheduledDate, slot: x.slot }, after: b, tenantId: x.tenantId });
        return after;
      });
    });
  }
  cancel(id: string, reason: string) {
    return inTx(this.db, async (tx) => {
      const x = await this.booking(tx, id);
      if (ctx().mode === 'customer' && x.status === 'IN_PROGRESS') throw conflict('TOO_LATE', 'The technician has already started. Speak to the technician or contact support.');
      return asSystem(async () => {
        if (['WORK_IN_PROGRESS', 'COMPLETED'].includes(x.serviceTicket!.status)) throw conflict('TOO_LATE', 'Work has already started on this booking');
        await tx.serviceAssignment.updateMany({ where: { ticketId: x.serviceTicket!.id, status: { in: OPEN_ASSIGNMENT } }, data: { status: 'CANCELLED' } });
        if (['OPEN', 'ASSIGNED', 'ON_SITE', 'DIAGNOSED'].includes(x.serviceTicket!.status)) await this.setTicket(tx, x.serviceTicket!, 'CANCELLED');
        // The contract visit stays available and is offered again a week later.
        if (x.amcScheduleId) await tx.amcSchedule.update({ where: { id: x.amcScheduleId }, data: { status: 'SCHEDULED', remindedAt: null, dueDate: day(addDays(todayIn(), 7)) } });
        return this.setBooking(tx, x, 'CANCELLED', { cancelReason: reason, amcScheduleId: null }, reason);
      });
    });
  }

  // Assignment --------------------------------------------------------------------------------------------------
  /** Technicians who are verified, skilled, cover the area and are free in the slot. */
  async candidates(tx: Tx | Db, ticketId: string, date?: string, slot?: string) {
    const t = found(await tx.serviceTicket.findUnique({ where: { id: ticketId }, include: { booking: { include: { serviceProduct: true } } } }), 'Service ticket');
    const when = date ? day(date) : t.booking.scheduledDate; const at = slot ?? t.booking.slot;
    const all = await tx.technician.findMany({ where: { tenantId: t.tenantId, status: 'VERIFIED' }, omit: TECH_PUBLIC, include: { technicianSkills: true, technicianAvailabilities: { where: { date: when, slot: at } }, serviceAssignments: { where: { scheduledDate: when, slot: at, status: { in: OPEN_ASSIGNMENT }, ticketId: { not: ticketId } } } } });
    return all.map((x) => {
      const reasons: string[] = [];
      const skill = x.technicianSkills.find((s) => s.serviceType === t.booking.serviceProduct.serviceType);
      if (!skill) reasons.push('Not skilled for this service');
      if (!x.serviceAreas.includes(t.booking.postalCode)) reasons.push('Does not cover this area');
      if (x.technicianAvailabilities.some((a) => !a.available)) reasons.push('On leave');
      if (x.serviceAssignments.length) reasons.push('Already booked in this slot');
      return { id: x.id, fullName: x.fullName, phone: x.phone, userId: x.userId, level: skill?.level ?? 0, rating: x.ratingCount ? Number((x.ratingSum / x.ratingCount).toFixed(1)) : null, jobsCompleted: x.jobsCompleted, eligible: !reasons.length, reasons };
    }).sort((a, b) => Number(b.eligible) - Number(a.eligible) || b.level - a.level || (b.rating ?? 0) - (a.rating ?? 0));
  }
  assign(b: In<typeof v.serviceAssignment>) {
    return inTx(this.db, async (tx) => {
      await lock(tx, 'service_tickets', b.ticketId);
      const t = found(await tx.serviceTicket.findUnique({ where: { id: b.ticketId }, include: { booking: { include: { serviceProduct: true } } } }), 'Service ticket');
      if (!['OPEN', 'ASSIGNED'].includes(t.status)) throw conflict('ALREADY_STARTED', 'The visit has already started');
      await lock(tx, 'technicians', b.technicianId);
      const tech = found(await tx.technician.findUnique({ where: { id: b.technicianId } }), 'Technician');
      if (tech.status !== 'VERIFIED') throw conflict('TECHNICIAN_NOT_AVAILABLE', `${tech.fullName} is not verified yet`);
      const choice = found((await this.candidates(tx, t.id, b.scheduledDate, b.slot)).find((c) => c.id === b.technicianId), 'Technician');
      if (!choice.eligible) throw conflict('TECHNICIAN_NOT_AVAILABLE', `${choice.fullName}: ${choice.reasons.join(', ').toLowerCase()}`);
      const scheduledDate = b.scheduledDate ? day(b.scheduledDate) : t.booking.scheduledDate; const slot = b.slot ?? t.booking.slot;
      await tx.serviceAssignment.updateMany({ where: { ticketId: t.id, status: { in: OPEN_ASSIGNMENT } }, data: { status: 'REASSIGNED' } });
      const row = await tx.serviceAssignment.create({ data: { tenantId: t.tenantId, ticketId: t.id, technicianId: b.technicianId, scheduledDate, slot, assignedById: userId() } });
      if (t.status === 'OPEN') await this.setTicket(tx, t, 'ASSIGNED');
      let booking: ServiceBooking = await tx.serviceBooking.update({ where: { id: t.bookingId }, data: { scheduledDate, slot } });
      if (booking.status === 'REQUESTED') booking = await tx.serviceBooking.update({ where: { id: booking.id }, data: { status: 'CONFIRMED' } });
      if (booking.status === 'CONFIRMED') await this.setBooking(tx, booking, 'ASSIGNED', {}, `${choice.fullName} will visit on ${iso(scheduledDate)}, ${slot}`);
      await this.notify.notify(tx, [choice.userId], 'service.assigned', { number: t.ticketNo, service: t.booking.serviceProduct.name, date: iso(scheduledDate), slot }, { tenantId: t.tenantId, link: `/jobs/${t.id}` });
      return row;
    });
  }
  async technician(tx: Tx | Db = this.db) { return found(await tx.technician.findFirst({ where: { userId: userId() } }), 'Technician profile'); }
  /** Locks the ticket and proves that the signed-in technician holds its open assignment. */
  private async myJob(tx: Tx, ticketId: string) {
    await lock(tx, 'service_tickets', ticketId);
    const tech = await this.technician(tx);
    const t = found(await tx.serviceTicket.findUnique({ where: { id: ticketId }, include: { booking: { include: { serviceProduct: true, amcSchedule: { include: { contract: { include: { plan: true } } } } } }, serviceAssignments: { where: { technicianId: tech.id, status: { in: [...OPEN_ASSIGNMENT, 'COMPLETED'] } }, orderBy: { createdAt: 'desc' } } } }), 'Job');
    if (!t.serviceAssignments.length) throw notFound('Job');
    return { t, tech, assignment: t.serviceAssignments[0] };
  }
  respond(assignmentId: string, accept: boolean, reason?: string) {
    return inTx(this.db, async (tx) => {
      const a = found(await tx.serviceAssignment.findUnique({ where: { id: assignmentId } }), 'Assignment');
      const { t, assignment } = await this.myJob(tx, a.ticketId);
      if (assignment.id !== assignmentId || assignment.status === 'COMPLETED') throw conflict('ASSIGNMENT_CLOSED', 'This assignment is no longer open');
      if (accept) return tx.serviceAssignment.update({ where: { id: assignmentId }, data: { status: 'ACCEPTED' } });
      if (t.status !== 'ASSIGNED') throw conflict('ALREADY_STARTED', 'The visit has already started');
      const row = await tx.serviceAssignment.update({ where: { id: assignmentId }, data: { status: 'DECLINED', declineReason: reason } });
      await this.setTicket(tx, t, 'OPEN');
      await tx.serviceBooking.update({ where: { id: t.bookingId }, data: { status: 'CONFIRMED' } });
      await this.notify.notifyTenant(tx, t.tenantId, 'services.manage', 'service.status', { number: t.ticketNo, status: 'declined by the technician', remarks: reason }, `/bookings/${t.bookingId}`);
      return row;
    });
  }

  // Visit, diagnosis and quotation ----------------------------------------------------------------------------------
  startVisit(b: In<typeof v.visitStart>) {
    return inTx(this.db, async (tx) => {
      const a = found(await tx.serviceAssignment.findUnique({ where: { id: b.assignmentId } }), 'Assignment');
      const { t, tech, assignment } = await this.myJob(tx, a.ticketId);
      if (assignment.id !== a.id) throw conflict('ASSIGNMENT_CLOSED', 'This assignment is no longer open');
      const open = await tx.serviceVisit.findFirst({ where: { assignmentId: a.id, endedAt: null } });
      if (open) return open; // a replayed offline request
      await this.setTicket(tx, t, 'ON_SITE');
      if (assignment.status === 'ASSIGNED') await tx.serviceAssignment.update({ where: { id: a.id }, data: { status: 'ACCEPTED' } });
      await this.setBooking(tx, t.booking, 'IN_PROGRESS', {}, `${tech.fullName} has arrived`);
      return tx.serviceVisit.create({ data: { id: b.id, tenantId: t.tenantId, ticketId: t.id, assignmentId: a.id, technicianId: tech.id, startedAt: new Date(), latitude: b.latitude, longitude: b.longitude } });
    });
  }
  diagnose(visitId: string, b: In<typeof v.diagnosis>) {
    return inTx(this.db, async (tx) => {
      const visit = found(await tx.serviceVisit.findUnique({ where: { id: visitId } }), 'Visit');
      const { t } = await this.myJob(tx, visit.ticketId);
      await this.setTicket(tx, t, 'DIAGNOSED');
      return tx.serviceDiagnosis.create({ data: { ...b, tenantId: t.tenantId, ticketId: t.id, visitId } });
    });
  }
  quote(b: In<typeof v.quotation>) {
    return inTx(this.db, async (tx) => {
      const { t } = await this.myJob(tx, b.ticketId);
      for (const i of b.items) if (i.variantId) found(await tx.productVariant.findUnique({ where: { id: i.variantId } }), 'Part');
      const p = priceExclusive(b.items);
      if (toMinor(p.total) <= 0) throw badRequest('EMPTY_QUOTATION', 'A quotation needs an amount. Start the work directly when there is nothing to charge.');
      await tx.serviceQuotation.updateMany({ where: { ticketId: t.id, status: 'SENT' }, data: { status: 'SUPERSEDED' } });
      await this.setTicket(tx, t, 'QUOTED');
      const q = await tx.serviceQuotation.create({ data: { tenantId: t.tenantId, ticketId: t.id, quotationNo: docNo('QUO'), subtotal: p.subtotal, taxTotal: p.tax, total: p.total, validUntil: day(addDays(todayIn(), b.validDays)), createdById: userId(), serviceQuotationItems: { create: b.items.map((i, n) => ({ variantId: i.variantId, kind: i.kind, description: i.description, quantity: i.quantity, unitPrice: i.unitPrice, gstRate: i.gstRate, taxAmount: p.lines[n].tax, lineTotal: p.lines[n].total })) } }, include: { serviceQuotationItems: true } });
      const c = await tx.customer.findUniqueOrThrow({ where: { id: t.booking.customerId } });
      await this.notify.notify(tx, [c.userId], 'service.quoted', { number: q.quotationNo, total: `₹${p.total}` }, { link: `/services/${t.bookingId}` });
      return q;
    });
  }
  decide(quotationId: string, b: In<typeof v.quotationDecision>) {
    return inTx(this.db, async (tx) => {
      const peek = found(await tx.serviceQuotation.findUnique({ where: { id: quotationId }, include: { ticket: { include: { booking: true } } } }), 'Quotation');
      if (peek.ticket.booking.customerId !== customerId()) throw notFound('Quotation');
      return asSystem(async () => {
        await lock(tx, 'service_tickets', peek.ticketId);
        const q = await tx.serviceQuotation.findUniqueOrThrow({ where: { id: quotationId } });
        if (q.status === 'SENT' && iso(q.validUntil) < todayIn()) throw conflict('QUOTATION_EXPIRED', 'This quotation has expired. Ask for a new one.');
        assertTransition('quotation', q.status, b.decision);
        const t = await tx.serviceTicket.findUniqueOrThrow({ where: { id: q.ticketId }, include: { serviceAssignments: { where: { status: { in: OPEN_ASSIGNMENT } }, include: { technician: true } } } });
        await this.setTicket(tx, t, b.decision === 'APPROVED' ? 'QUOTE_APPROVED' : 'QUOTE_REJECTED');
        const after = await tx.serviceQuotation.update({ where: { id: quotationId }, data: { status: b.decision, decidedAt: new Date(), decisionNote: b.note } });
        await this.notify.notify(tx, t.serviceAssignments.map((a) => a.technician.userId), 'service.status', { number: q.quotationNo, status: b.decision.toLowerCase(), remarks: b.note }, { tenantId: t.tenantId, link: `/jobs/${t.id}` });
        await this.audit.record(tx, `ServiceQuotation.${b.decision.toLowerCase()}`, 'ServiceQuotation', q.id, { after: b, tenantId: q.tenantId });
        return after;
      });
    });
  }
  /** The customer declined the repair: the visit ends and only the visit charge is billed. */
  closeRejected(ticketId: string, collected: boolean) {
    return inTx(this.db, async (tx) => {
      const { t, assignment } = await this.myJob(tx, ticketId);
      await this.setTicket(tx, t, 'CLOSED');
      await tx.serviceAssignment.update({ where: { id: assignment.id }, data: { status: 'COMPLETED' } });
      await tx.serviceVisit.updateMany({ where: { ticketId, endedAt: null }, data: { endedAt: new Date() } });
      const covered = !!t.booking.amcScheduleId || !!t.booking.warrantyId;
      if (t.booking.amcScheduleId) await tx.amcSchedule.update({ where: { id: t.booking.amcScheduleId }, data: { status: 'COMPLETED' } });
      const charge = covered ? '0' : t.booking.serviceProduct.visitCharge;
      return this.bill(tx, t.booking, [{ description: `Visit charge - ${t.booking.serviceProduct.name}`, quantity: 1, unitPrice: charge, gstRate: t.booking.serviceProduct.gstRate }], collected);
    });
  }

  // Work order ------------------------------------------------------------------------------------------------------------
  startWork({ ticketId, id }: In<typeof v.workOrderStart>) {
    return inTx(this.db, async (tx) => {
      const { t, tech } = await this.myJob(tx, ticketId);
      const running = await tx.serviceWorkOrder.findFirst({ where: { ticketId, status: 'IN_PROGRESS' }, include: { serviceWorkOrderItems: true } });
      if (running) return running;
      const q = t.status === 'QUOTE_APPROVED' ? await tx.serviceQuotation.findFirst({ where: { ticketId, status: 'APPROVED' }, include: { serviceQuotationItems: true } }) : null;
      await this.setTicket(tx, t, 'WORK_IN_PROGRESS');
      const sp = t.booking.serviceProduct;
      const covered = !!t.booking.amcScheduleId || !!t.booking.warrantyId;
      // Without a quotation the customer pays the price they booked; AMC and warranty visits are already paid for.
      const items = q ? q.serviceQuotationItems.map((i) => ({ kind: i.kind, description: i.description, quantity: i.quantity, unitPrice: i.unitPrice, gstRate: i.gstRate })) : [{ kind: 'LABOUR' as const, description: covered ? `${sp.name} (covered)` : sp.name, quantity: 1, unitPrice: covered ? new Prisma.Decimal(0) : sp.basePrice, gstRate: sp.gstRate }];
      const p = priceExclusive(items);
      const sum = (part: boolean) => fromMinor(items.reduce((a, i, n) => a + ((i.kind === 'PART') === part ? toMinor(p.lines[n].taxable) : 0), 0));
      return tx.serviceWorkOrder.create({ data: { id, tenantId: t.tenantId, ticketId, quotationId: q?.id, technicianId: tech.id, workOrderNo: docNo('WOR'), labourTotal: sum(false), partsTotal: sum(true), taxTotal: p.tax, total: p.total, serviceWorkOrderItems: { create: items.map((i, n) => ({ ...i, taxAmount: p.lines[n].tax, lineTotal: p.lines[n].total })) } }, include: { serviceWorkOrderItems: true } });
    });
  }
  private async myWork(tx: Tx, id: string) {
    await lock(tx, 'service_work_orders', id);
    const w = found(await tx.serviceWorkOrder.findUnique({ where: { id }, include: { quotation: { include: { serviceQuotationItems: true } }, servicePartUsages: { include: { variant: { include: { product: true } } } } } }), 'Work order');
    return { w, ...(await this.myJob(tx, w.ticketId)) };
  }
  usePart(id: string, b: In<typeof v.partUsage>) {
    return inTx(this.db, async (tx) => {
      const { w, t } = await this.myWork(tx, id);
      if (w.status !== 'IN_PROGRESS') throw conflict('WORK_FINISHED', 'This work order is closed');
      found(await tx.productVariant.findUnique({ where: { id: b.variantId } }), 'Part');
      if (w.quotation) {
        const quoted = w.quotation.serviceQuotationItems.filter((i) => i.variantId === b.variantId).reduce((a, i) => a + i.quantity, 0);
        const used = w.servicePartUsages.filter((u) => u.variantId === b.variantId).reduce((a, u) => a + u.quantity, 0);
        if (used + b.quantity > quoted) throw conflict('NOT_QUOTED', quoted ? `The customer approved ${quoted} of this part` : 'The customer has not approved this part');
      }
      const warehouse = b.warehouseId ? await tx.warehouse.findUnique({ where: { id: b.warehouseId } }) : await tx.warehouse.findFirst({ where: { tenantId: t.tenantId, isDefault: true } });
      if (!warehouse) throw notFound('Warehouse');
      await this.stock.move(tx, { tenantId: t.tenantId, warehouseId: warehouse.id, variantId: b.variantId, type: 'SERVICE_USE', onHand: -b.quantity, referenceType: 'ServiceWorkOrder', referenceId: id });
      return tx.servicePartUsage.create({ data: { tenantId: t.tenantId, workOrderId: id, variantId: b.variantId, warehouseId: warehouse.id, quantity: b.quantity, serialNo: b.serialNo } });
    });
  }
  /** What the technician can quote or fit on this job: the company's own parts, at its price before GST. */
  async parts(ticketId: string, q: v.ListQuery) {
    const tech = await this.technician();
    found(await this.db.serviceTicket.findFirst({ where: { id: ticketId, serviceAssignments: { some: { technicianId: tech.id } } }, select: { id: true } }), 'Job');
    return paginate(this.db.productVariant, q, {
      where: { active: true, product: { status: 'ACTIVE', deletedAt: null, productType: { in: ['FILTER', 'SPARE_PART', 'ACCESSORY', 'RO_PURIFIER'] } } }, search: ['sku', 'name', 'product.name'], sort: ['sku'],
      include: { product: { select: { name: true, gstRate: true } }, productPrices: true, productInventory: { select: { available: true } } },
      map: (x) => {
        const price = selectPrice(x.productPrices, 1, false);
        return { id: x.id, sku: x.sku, name: x.name, productName: x.product.name, gstRate: x.product.gstRate, available: x.productInventory?.available ?? 0, unitPrice: price && fromMinor(toMinor(price.price) - taxIncluded(toMinor(price.price), x.product.gstRate)) };
      },
    });
  }
  photo(ticketId: string, b: In<typeof v.servicePhoto>) {
    return inTx(this.db, async (tx) => {
      const { t } = await this.myJob(tx, ticketId);
      await this.files.assertUsable(tx, b.fileId);
      const w = await tx.serviceWorkOrder.findFirst({ where: { ticketId, status: 'IN_PROGRESS' } });
      return tx.servicePhoto.create({ data: { ...b, tenantId: t.tenantId, ticketId, workOrderId: w?.id, uploadedById: userId() } });
    });
  }
  async complete(id: string, b: In<typeof v.workOrderComplete>) {
    const tech = await this.technician();
    const current = found(await this.db.serviceWorkOrder.findFirst({ where: { id, technicianId: tech.id } }), 'Work order');
    if (['COMPLETED', 'VERIFIED'].includes(current.status)) return current;
    if (!(await this.db.servicePhoto.count({ where: { ticketId: current.ticketId, kind: 'AFTER' } }))) throw badRequest('PHOTO_REQUIRED', 'Add a photo of the finished work first');
    const { count } = await this.db.serviceWorkOrder.updateMany({ where: { id, otpAttempts: { lt: MAX_OTP_ATTEMPTS } }, data: { otpAttempts: { increment: 1 } } });
    if (!count) throw conflict('CODE_LOCKED', 'Too many wrong codes. Contact your service manager.');
    if (!safeEqual(b.otp, handoverCode('service', id))) throw badRequest('CODE_WRONG', `This code is not correct. ${MAX_OTP_ATTEMPTS - current.otpAttempts - 1} attempts left.`);
    return inTx(this.db, async (tx) => {
      const { w, t, assignment } = await this.myWork(tx, id);
      if (w.status !== 'IN_PROGRESS') return w;
      const now = new Date();
      await tx.serviceSignoff.create({ data: { tenantId: t.tenantId, workOrderId: id, signedByName: b.signedByName, method: 'OTP', signedAt: now } });
      const after = await tx.serviceWorkOrder.update({ where: { id }, data: { status: 'COMPLETED', completedAt: now, completionNotes: b.completionNotes } });
      await this.setTicket(tx, t, 'COMPLETED');
      await tx.serviceAssignment.update({ where: { id: assignment.id }, data: { status: 'COMPLETED' } });
      await tx.serviceVisit.updateMany({ where: { ticketId: t.id, endedAt: null }, data: { endedAt: now } });
      await tx.technician.update({ where: { id: tech.id }, data: { jobsCompleted: { increment: 1 } } });
      const sp = t.booking.serviceProduct;
      if (t.booking.amcScheduleId) {
        await tx.amcSchedule.update({ where: { id: t.booking.amcScheduleId }, data: { status: 'COMPLETED' } });
        await tx.amcContract.update({ where: { id: t.booking.amcSchedule!.contractId }, data: { visitsUsed: { increment: 1 } } });
      }
      const start = todayIn();
      const warranty = (kind: 'SERVICE' | 'PART', description: string, end: string, serialNo?: string | null) => tx.warranty.create({ data: { tenantId: t.tenantId, customerId: t.booking.customerId, workOrderId: id, warrantyNo: docNo('WAR'), kind, description, serialNo, startDate: day(start), endDate: day(end) } });
      if (sp.warrantyDays > 0) await warranty('SERVICE', sp.name, addDays(start, sp.warrantyDays));
      for (const u of w.servicePartUsages) { const months = Number((u.variant.product.attributes as any)?.warrantyMonths ?? 0); if (months > 0) await warranty('PART', `${u.variant.product.name} - ${u.variant.name}`, addMonths(start, Math.min(120, months)), u.serialNo); }
      // The technician is paid for the work itself, whether the customer pays now, later or through a contract.
      const earning = fromMinor(percentOf(toMinor(w.labourTotal) || toMinor(sp.basePrice), sp.technicianShare));
      const account = await this.ledger.vendorAccount(tx, t.booking.vendorId);
      await this.ledger.post(tx, { ...account, entryType: 'JOB_EARNING', direction: 'DEBIT', amount: earning, referenceType: 'ServiceWorkOrder', referenceId: id, description: `Technician ${w.workOrderNo}` });
      await this.ledger.post(tx, { type: 'TECHNICIAN', id: tech.id, tenantId: t.tenantId, entryType: 'JOB_EARNING', direction: 'CREDIT', amount: earning, referenceType: 'ServiceWorkOrder', referenceId: id, description: `Job ${w.workOrderNo}`, availableAt: this.ledger.holdUntil() });
      const items = await tx.serviceWorkOrderItem.findMany({ where: { workOrderId: id } });
      await this.bill(tx, t.booking, items, b.paymentCollected);
      return after;
    });
  }
  /** Closes the booking, issues the invoice and records cash or opens an online payment for the customer. */
  private async bill(tx: Tx, booking: ServiceBooking, items: { description: string; quantity: number; unitPrice: any; gstRate: any }[], collected: boolean): Promise<ServiceBooking> {
    return asSystem(async () => {
      const { lines, total } = InvoiceService.lines(items);
      const after = await this.setBooking(tx, booking, 'COMPLETED', { totalAmount: total });
      if (toMinor(total) === 0) return after;
      const invoice = await this.invoices.issue(tx, { tenantId: booking.tenantId, type: 'SERVICE', referenceId: booking.id, customerId: booking.customerId, billTo: booking.address as Record<string, unknown>, lines, dueInDays: 7 });
      const payment = await this.payments.create(tx, { customerId: booking.customerId, purpose: 'SERVICE', referenceId: booking.id, method: collected ? 'COD' : 'ONLINE', amount: total, allocations: [{ tenantId: booking.tenantId, invoiceId: invoice.id, amount: total }] });
      if (collected) await this.payments.captureTx(tx, payment.id, `cash_${payment.id}`, toMinor(total));
      return after;
    });
  }
  private async onPaid(tx: Tx, bookingId: string, amount: string, cash: boolean, paymentId: string): Promise<void> {
    const b = await tx.serviceBooking.update({ where: { id: bookingId }, data: { amountPaid: { increment: amount } } });
    const invoice = await tx.invoice.findUniqueOrThrow({ where: { type_referenceId: { type: 'SERVICE', referenceId: bookingId } } });
    await this.invoices.applyPayment(tx, invoice.id, amount);
    await this.ledger.income(tx, { vendorId: b.vendorId, entryType: 'SERVICE_INCOME', referenceType: 'ServiceBooking', referenceId: b.id, total: amount, taxable: invoice.subtotal.toFixed(2), label: `Service ${b.bookingNo}`, cash });
    await this.audit.record(tx, 'ServiceBooking.paid', 'ServiceBooking', b.id, { after: { amount, cash, paymentId }, tenantId: b.tenantId });
  }
  feedback(bookingId: string, b: In<typeof v.serviceFeedback>) {
    return inTx(this.db, async (tx) => {
      const x = found(await tx.serviceBooking.findUnique({ where: { id: bookingId }, include: { serviceTicket: { include: { serviceWorkOrders: { where: { status: { in: ['COMPLETED', 'VERIFIED'] } } } } } } }), 'Booking');
      const w = x.serviceTicket?.serviceWorkOrders[0];
      if (!w) throw conflict('NOT_FINISHED', 'You can rate the service once the work is finished');
      return asSystem(async () => {
        const f = await tx.serviceFeedback.create({ data: { tenantId: x.tenantId, ticketId: x.serviceTicket!.id, customerId: x.customerId, technicianId: w.technicianId, ...b } });
        await tx.technician.update({ where: { id: w.technicianId }, data: { ratingSum: { increment: b.rating }, ratingCount: { increment: 1 } } });
        await tx.vendor.update({ where: { id: x.vendorId }, data: { ratingSum: { increment: b.rating }, ratingCount: { increment: 1 } } });
        await this.verify(tx, w.id);
        return f;
      });
    });
  }
  confirmWork(bookingId: string) {
    return inTx(this.db, async (tx) => { const x = found(await tx.serviceBooking.findUnique({ where: { id: bookingId }, include: { serviceTicket: { include: { serviceWorkOrders: { where: { status: 'COMPLETED' } } } } } }), 'Booking'); const w = x.serviceTicket?.serviceWorkOrders[0]; if (!w) throw conflict('NOTHING_TO_CONFIRM', 'There is no finished work to confirm'); await asSystem(() => this.verify(tx, w.id)); return { confirmed: true }; });
  }
  private async verify(tx: Tx, workOrderId: string): Promise<void> {
    await lock(tx, 'service_work_orders', workOrderId);
    const w = await tx.serviceWorkOrder.findUniqueOrThrow({ where: { id: workOrderId }, include: { ticket: true } });
    if (w.status !== 'COMPLETED') return;
    await tx.serviceWorkOrder.update({ where: { id: workOrderId }, data: { status: 'VERIFIED', verifiedAt: new Date() } });
    if (w.ticket.status === 'COMPLETED') await this.setTicket(tx, w.ticket, 'CLOSED');
  }
  private async autoVerify(): Promise<void> {
    for (const w of await this.db.serviceWorkOrder.findMany({ where: { status: 'COMPLETED', completedAt: { lt: new Date(Date.now() - 48 * 3_600_000) } }, take: 200 })) await inTx(this.db, (tx) => this.verify(tx, w.id));
  }
  private async expireQuotations(): Promise<void> {
    for (const q of await this.db.serviceQuotation.findMany({ where: { status: 'SENT', validUntil: { lt: day(todayIn()) } }, take: 200 })) await inTx(this.db, async (tx) => {
      await lock(tx, 'service_tickets', q.ticketId);
      const { count } = await tx.serviceQuotation.updateMany({ where: { id: q.id, status: 'SENT' }, data: { status: 'EXPIRED' } });
      const t = await tx.serviceTicket.findUniqueOrThrow({ where: { id: q.ticketId } });
      if (count && t.status === 'QUOTED') await this.setTicket(tx, t, 'DIAGNOSED');
    });
  }
}

const TICKET_DETAIL = { serviceAssignments: { orderBy: { createdAt: 'desc' as const }, include: { technician: { select: { id: true, fullName: true, phone: true, ratingSum: true, ratingCount: true } } } }, serviceVisits: true, serviceDiagnosises: true, serviceQuotations: { orderBy: { createdAt: 'desc' as const }, include: { serviceQuotationItems: true } }, serviceWorkOrders: { include: { serviceWorkOrderItems: true, servicePartUsages: { include: { variant: { select: { name: true, sku: true, product: { select: { name: true } } } } } }, serviceSignoff: true, warrantys: true } }, servicePhotos: true, serviceFeedback: true } satisfies Prisma.ServiceTicketInclude;

@ApiTags('RO service catalogue') @Controller('service-catalog')
export class ServiceCatalogController {
  constructor(private readonly db: Db, private readonly vendors: VendorService, private readonly cache: CacheService, private readonly audit: AuditService) {}
  private publicShape = { id: true, name: true, slug: true, description: true, serviceType: true, visitCharge: true, basePrice: true, gstRate: true, durationMins: true, warrantyDays: true, category: { select: { id: true, name: true, slug: true, icon: true } }, vendor: { select: { id: true, displayName: true, slug: true, ratingSum: true, ratingCount: true } } } as const;
  @Get('categories') @Route({ summary: 'Service categories', public: true, returns: 'ServiceCategory' }) categories() { return this.cache.common('services', 'categories', () => this.db.serviceCategory.findMany({ where: { active: true }, orderBy: { sortOrder: 'asc' } })); }
  @Get() @Route({ summary: 'RO services on offer, optionally for one PIN code', public: true, query: v.serviceQuery, returns: 'ServiceProduct' })
  list(@Filter() q: In<typeof v.serviceQuery>) {
    const where: Prisma.ServiceProductWhereInput = { active: true, vendor: { status: 'ACTIVE', ...(q.postalCode && { vendorServiceAreas: { some: { kind: 'RO_SERVICE', active: true, postalCode: q.postalCode } } }) }, ...(q.serviceType && { serviceType: q.serviceType }), ...(q.category && { category: { slug: q.category } }) };
    return this.cache.common('services', `list:${JSON.stringify([q.page, q.pageSize, q.q, q.postalCode, q.serviceType, q.category])}`, async () => JSON.parse(JSON.stringify(await asSystem(() => paginate(this.db.serviceProduct, q, { where, search: ['name', 'description', 'vendor.displayName'], select: this.publicShape, orderBy: [{ basePrice: 'asc' }, { id: 'asc' }] })))), 60);
  }
  @Get('mine') @Route({ summary: 'Services my business offers', can: ['services.read', 'services.manage'], paged: true, returns: 'ServiceProduct' }) mine(@Filter() q: v.ListQuery) { return paginate(this.db.serviceProduct, q, { search: ['name'], filters: ['active', 'serviceType', 'categoryId'], sort: ['name', 'basePrice'], include: { category: { select: { name: true } }, vendor: { select: { displayName: true } } } }); }
  @Get('by-slug/:slug') @Route({ summary: 'One service', public: true, returns: 'ServiceProduct' }) async bySlug(@Param('slug') slug: string) { return found(await asSystem(async () => this.db.serviceProduct.findFirst({ where: { slug, active: true, vendor: { status: 'ACTIVE' } }, select: { ...this.publicShape, amcPlans: { where: { active: true }, select: { id: true, name: true, description: true, price: true, gstRate: true, durationMonths: true, visits: true, coversParts: true } } } })), 'Service'); }
  @Post() @Route({ summary: 'Offer a service', can: ['services.manage'], body: v.serviceProduct, returns: 'ServiceProduct' })
  create(@Input() b: In<typeof v.serviceProduct>) { return inTx(this.db, async (tx) => { const vendor = await this.vendors.mine(tx); found(await tx.serviceCategory.findUnique({ where: { id: b.categoryId } }), 'Category'); const row = await tx.serviceProduct.create({ data: { ...b, tenantId: vendor.tenantId, vendorId: vendor.id, slug: uniqueSlug(b.name) } }); await this.audit.record(tx, 'ServiceProduct.create', 'ServiceProduct', row.id, { after: row }); await this.cache.invalidate(tx, 'services'); return row; }); }
  @Patch(':id') @Route({ summary: 'Change a service', can: ['services.manage'], body: v.serviceProduct.partial(), returns: 'ServiceProduct' })
  update(@Param('id', ParseUUIDPipe) id: string, @Input() b: Partial<In<typeof v.serviceProduct>>) { return inTx(this.db, async (tx) => { const before = found(await tx.serviceProduct.findUnique({ where: { id } }), 'Service'); const row = await tx.serviceProduct.update({ where: { id }, data: b }); await this.audit.record(tx, 'ServiceProduct.update', 'ServiceProduct', id, { before, after: row, tenantId: row.tenantId }); await this.cache.invalidate(tx, 'services'); return row; }); }
}
export const ServiceCategoriesController = crudController({ path: 'service-categories', tag: 'RO service catalogue', model: 'ServiceCategory', label: 'service category', read: ['catalog.moderate', 'services.read', 'services.manage'], write: ['catalog.moderate'], schema: v.serviceCategory, tenant: false, cacheTag: 'services', list: { search: ['name'], filters: ['active', 'serviceType'], orderBy: [{ sortOrder: 'asc' }] } });

@ApiTags('RO service jobs') @Controller('service-bookings')
export class ServiceBookingsController {
  constructor(private readonly db: Db, private readonly jobs: ServiceJobService) {}
  @Get() @Route({ summary: 'Bookings: mine, my business or the platform', can: ['services.book', 'services.read', 'services.manage'], paged: true, returns: 'ServiceBooking' })
  list(@Filter() q: v.ListQuery) { return paginate(this.db.serviceBooking, q, { search: ['bookingNo', 'customer.name', 'postalCode'], filters: ['status', 'vendorId', 'serviceProductId'], sort: ['scheduledDate', 'totalAmount'], dateField: 'scheduledDate', orderBy: [{ scheduledDate: 'desc' }, { id: 'asc' }], include: { serviceProduct: { select: { name: true, serviceType: true } }, vendor: { select: { displayName: true } }, customer: { select: { name: true, phone: true } }, serviceTicket: { select: { id: true, ticketNo: true, status: true, priority: true, serviceAssignments: { where: { status: { in: [...OPEN_ASSIGNMENT, 'COMPLETED'] } }, select: { technician: { select: { id: true, fullName: true } } } } } } } }); }
  @Get(':id') @Route({ summary: 'One booking with its complete job history', can: ['services.book', 'services.read', 'services.manage'], returns: 'ServiceBooking' })
  async one(@Param('id', ParseUUIDPipe) id: string) {
    const b = found(await this.db.serviceBooking.findUnique({ where: { id }, include: { serviceProduct: true, vendor: { select: { id: true, displayName: true, slug: true } }, customer: { select: { id: true, name: true, phone: true } }, warranty: true, amcSchedule: { include: { contract: { select: { id: true, contractNo: true } } } }, serviceTicket: { include: TICKET_DETAIL } } }), 'Booking');
    const [payments, invoice] = await Promise.all([this.db.payment.findMany({ where: { purpose: 'SERVICE', referenceId: id }, select: { id: true, method: true, amount: true, status: true, capturedAt: true } }), this.db.invoice.findUnique({ where: { type_referenceId: { type: 'SERVICE', referenceId: id } }, select: { id: true, invoiceNo: true, status: true, total: true, amountPaid: true } })]);
    const work = b.serviceTicket?.serviceWorkOrders.find((w) => w.status === 'IN_PROGRESS');
    return { ...b, payments, invoice, handoverCode: ctx().mode === 'customer' && work ? handoverCode('service', work.id) : undefined };
  }
  @Post() @Route({ summary: 'Book an RO service', can: ['services.book'], body: v.serviceBooking, returns: 'ServiceBooking' }) book(@Input() b: In<typeof v.serviceBooking>) { return this.jobs.book(b); }
  @Post(':id/confirm') @Route({ summary: 'Confirm a requested booking', can: ['services.manage'], returns: 'ServiceBooking', status: 200 }) confirm(@Param('id', ParseUUIDPipe) id: string) { return this.jobs.confirm(id); }
  @Post(':id/reschedule') @Route({ summary: 'Move a visit', can: ['services.book', 'services.manage'], body: v.reschedule, returns: 'ServiceBooking', status: 200 }) reschedule(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.reschedule>) { return this.jobs.reschedule(id, b); }
  @Post(':id/cancel') @Route({ summary: 'Cancel a booking', can: ['services.book', 'services.manage'], body: v.reason, returns: 'ServiceBooking', status: 200 }) cancel(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.reason>) { return this.jobs.cancel(id, b.reason); }
  @Post(':id/confirm-work') @Route({ summary: 'Customer confirms that the work is done', can: ['services.book'], status: 200 }) confirmWork(@Param('id', ParseUUIDPipe) id: string) { return this.jobs.confirmWork(id); }
  @Post(':id/feedback') @Route({ summary: 'Rate the technician', can: ['services.book'], body: v.serviceFeedback, returns: 'ServiceFeedback' }) feedback(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.serviceFeedback>) { return this.jobs.feedback(id, b); }
}
@ApiTags('RO service jobs') @Controller()
export class ServiceJobsController {
  constructor(private readonly db: Db, private readonly jobs: ServiceJobService) {}
  private async own(): Promise<Prisma.ServiceTicketWhereInput> { return ctx().permissions.has('services.read') || ctx().permissions.has('services.manage') ? {} : { serviceAssignments: { some: { technicianId: (await this.jobs.technician()).id, status: { in: [...OPEN_ASSIGNMENT, 'COMPLETED'] } } } }; }
  private readonly brief = { booking: { select: { id: true, bookingNo: true, status: true, scheduledDate: true, slot: true, address: true, postalCode: true, notes: true, assetDetails: true, totalAmount: true, amountPaid: true, amcScheduleId: true, warrantyId: true, serviceProduct: { select: { name: true, serviceType: true, durationMins: true, basePrice: true, visitCharge: true, gstRate: true } }, customer: { select: { name: true, phone: true } } } } } as const;
  @Get('service-tickets') @Route({ summary: 'Tickets of my business, or the jobs assigned to me', can: ['services.read', 'services.manage', 'services.execute'], paged: true, returns: 'ServiceTicket' })
  async list(@Filter() q: v.ListQuery) { return paginate(this.db.serviceTicket, q, { where: await this.own(), search: ['ticketNo', 'booking.bookingNo', 'booking.customer.name'], filters: ['status', 'priority'], include: { ...this.brief, serviceAssignments: { orderBy: { createdAt: 'desc' }, take: 1, include: { technician: { select: { id: true, fullName: true } } } } } }); }
  @Get('service-tickets/:id') @Route({ summary: 'One ticket with visits, quotations and work', can: ['services.read', 'services.manage', 'services.execute'], returns: 'ServiceTicket' }) async one(@Param('id', ParseUUIDPipe) id: string) { return found(await this.db.serviceTicket.findFirst({ where: { id, ...(await this.own()) }, include: { ...this.brief, ...TICKET_DETAIL } }), 'Service ticket'); }
  @Get('service-tickets/:id/candidates') @Route({ summary: 'Technicians for this job, best match first', can: ['services.manage'], returns: 'Technician' }) candidates(@Param('id', ParseUUIDPipe) id: string) { return this.jobs.candidates(this.db, id); }
  @Get('service-tickets/:id/parts') @Route({ summary: 'Parts the technician can quote or fit on this job', can: ['services.execute'], paged: true, returns: 'Part with its price before GST and the quantity in stock' }) parts(@Param('id', ParseUUIDPipe) id: string, @Filter() q: v.ListQuery) { return this.jobs.parts(id, q); }
  @Post('service-tickets/:id/photos') @Route({ summary: 'Attach a job photo', can: ['services.execute'], body: v.servicePhoto, returns: 'ServicePhoto' }) photo(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.servicePhoto>) { return this.jobs.photo(id, b); }
  @Post('service-tickets/:id/close') @Route({ summary: 'End the visit after a rejected quotation; bills the visit charge', can: ['services.execute'], body: v.visitClose, returns: 'ServiceBooking', status: 200 }) close(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.visitClose>) { return this.jobs.closeRejected(id, b.paymentCollected); }
  @Get('service-assignments') @Route({ summary: 'Assignments', can: ['services.read', 'services.manage'], paged: true, returns: 'ServiceAssignment' }) assignments(@Filter() q: v.ListQuery) { return paginate(this.db.serviceAssignment, q, { filters: ['status', 'technicianId'], sort: ['scheduledDate'], dateField: 'scheduledDate', include: { technician: { select: { fullName: true } }, ticket: { select: { ticketNo: true, bookingId: true } } } }); }
  @Post('service-assignments') @Route({ summary: 'Assign or reassign a technician', can: ['services.manage'], body: v.serviceAssignment, returns: 'ServiceAssignment' }) assign(@Input() b: In<typeof v.serviceAssignment>) { return this.jobs.assign(b); }
  @Post('service-assignments/:id/accept') @Route({ summary: 'Accept a job', can: ['services.execute'], returns: 'ServiceAssignment', status: 200 }) accept(@Param('id', ParseUUIDPipe) id: string) { return this.jobs.respond(id, true); }
  @Post('service-assignments/:id/decline') @Route({ summary: 'Decline a job', can: ['services.execute'], body: v.reason, returns: 'ServiceAssignment', status: 200 }) decline(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.reason>) { return this.jobs.respond(id, false, b.reason); }
  @Post('service-visits') @Route({ summary: 'Arrive on site', can: ['services.execute'], body: v.visitStart, returns: 'ServiceVisit' }) visit(@Input() b: In<typeof v.visitStart>) { return this.jobs.startVisit(b); }
  @Post('service-visits/:id/diagnosis') @Route({ summary: 'Record readings and findings', can: ['services.execute'], body: v.diagnosis, returns: 'ServiceDiagnosis' }) diagnose(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.diagnosis>) { return this.jobs.diagnose(id, b); }
  @Get('service-quotations') @Route({ summary: 'Quotations', can: ['services.read', 'services.manage'], paged: true, returns: 'ServiceQuotation' }) quotations(@Filter() q: v.ListQuery) { return paginate(this.db.serviceQuotation, q, { search: ['quotationNo'], filters: ['status', 'ticketId'], sort: ['total'], include: { serviceQuotationItems: true, ticket: { select: { ticketNo: true, bookingId: true } } } }); }
  @Post('service-quotations') @Route({ summary: 'Send a quotation to the customer', can: ['services.execute'], body: v.quotation, returns: 'ServiceQuotation' }) quote(@Input() b: In<typeof v.quotation>) { return this.jobs.quote(b); }
  @Post('service-quotations/:id/decision') @Route({ summary: 'Approve or reject a quotation', can: ['services.book'], body: v.quotationDecision, returns: 'ServiceQuotation', status: 200 }) decide(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.quotationDecision>) { return this.jobs.decide(id, b); }
  @Get('work-orders') @Route({ summary: 'Work orders', can: ['services.read', 'services.manage'], paged: true, returns: 'ServiceWorkOrder' }) work(@Filter() q: v.ListQuery) { return paginate(this.db.serviceWorkOrder, q, { search: ['workOrderNo', 'technician.fullName'], filters: ['status', 'technicianId'], sort: ['total', 'completedAt'], include: { technician: { select: { fullName: true } }, ticket: { select: { ticketNo: true, bookingId: true } } } }); }
  @Post('work-orders') @Route({ summary: 'Start the work', can: ['services.execute'], body: v.workOrderStart, returns: 'ServiceWorkOrder' }) start(@Input() b: In<typeof v.workOrderStart>) { return this.jobs.startWork(b); }
  @Post('work-orders/:id/parts') @Route({ summary: 'Use a part from stock', can: ['services.execute'], body: v.partUsage, returns: 'ServicePartUsage' }) part(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.partUsage>) { return this.jobs.usePart(id, b); }
  @Post('work-orders/:id/complete') @Route({ summary: 'Finish the work against the customer code', can: ['services.execute'], body: v.workOrderComplete, returns: 'ServiceWorkOrder', status: 200 }) complete(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.workOrderComplete>) { return this.jobs.complete(id, b); }
}

@ApiTags('Technicians') @Controller('technicians')
export class TechniciansController {
  constructor(private readonly db: Db, private readonly members: MemberService, private readonly files: FileService, private readonly jobs: ServiceJobService, private readonly audit: AuditService) {}
  @Get() @Route({ summary: 'Technicians', can: ['technicians.manage', 'services.read', 'services.manage'], paged: true, returns: 'Technician' }) list(@Filter() q: v.ListQuery) { return paginate(this.db.technician, q, { search: ['fullName', 'phone', 'code'], filters: ['status'], sort: ['fullName', 'jobsCompleted'], omit: TECH_PUBLIC, include: { technicianSkills: true, tenant: { select: { name: true } } } }); }
  @Get('me') @Route({ summary: 'My technician profile', can: ['services.execute'], returns: 'Technician' }) async me() { const { accountNumberEnc: _x, ...t } = await this.jobs.technician(); return { ...t, technicianSkills: await this.db.technicianSkill.findMany({ where: { technicianId: t.id } }), technicianAvailabilities: await this.db.technicianAvailability.findMany({ where: { technicianId: t.id, date: { gte: day(todayIn()) } }, orderBy: [{ date: 'asc' }, { slot: 'asc' }] }) }; }
  @Get('me/earnings') @Route({ summary: 'My earnings and payouts', can: ['services.execute'] })
  async earnings() { const t = await this.jobs.technician(); const [entries, payouts] = await Promise.all([this.db.technicianLedger.findMany({ where: { technicianId: t.id }, orderBy: { createdAt: 'desc' }, take: 50 }), this.db.technicianPayout.findMany({ where: { technicianId: t.id }, orderBy: { createdAt: 'desc' }, take: 20 })]); return { id: t.id, balance: t.ledgerBalance, minPayout: t.minPayout, jobsCompleted: t.jobsCompleted, rating: t.ratingCount ? (t.ratingSum / t.ratingCount).toFixed(1) : null, bankLast4: t.accountLast4, bankVerified: !!t.bankVerifiedAt, entries, payouts }; }
  @Post('me/availability') @Route({ summary: 'Mark slots as free or on leave', can: ['services.execute'], body: v.availability, status: 200 })
  async availability(@Input() b: In<typeof v.availability>) {
    const t = await this.jobs.technician();
    if (!b.available) { const busy = await this.db.serviceAssignment.count({ where: { technicianId: t.id, scheduledDate: day(b.date), slot: { in: b.slots }, status: { in: OPEN_ASSIGNMENT } } }); if (busy) throw conflict('JOBS_ASSIGNED', 'You already have a job in one of these slots. Decline it first.'); }
    for (const slot of b.slots) await this.db.technicianAvailability.upsert({ where: { technicianId_date_slot: { technicianId: t.id, date: day(b.date), slot } }, create: { technicianId: t.id, date: day(b.date), slot, available: b.available, reason: b.reason }, update: { available: b.available, reason: b.reason } });
    return this.db.technicianAvailability.findMany({ where: { technicianId: t.id, date: { gte: day(todayIn()) } }, orderBy: [{ date: 'asc' }, { slot: 'asc' }] });
  }
  @Get(':id') @Route({ summary: 'One technician', can: ['technicians.manage', 'services.read', 'services.manage'], returns: 'Technician' }) async one(@Param('id', ParseUUIDPipe) id: string) { return found(await this.db.technician.findUnique({ where: { id }, omit: TECH_PUBLIC, include: { technicianSkills: true, serviceFeedbacks: { orderBy: { createdAt: 'desc' }, take: 20 }, technicianAvailabilities: { where: { date: { gte: day(todayIn()) } } } } }), 'Technician'); }
  @Post() @Route({ summary: 'Register a technician', can: ['technicians.manage'], body: v.technician, returns: 'Technician' })
  create(@Input() b: In<typeof v.technician>) {
    return inTx(this.db, async (tx) => {
      const { createLogin, email, skills, ...data } = b;
      await this.files.assertUsable(tx, b.idFileId);
      const user = createLogin ? await this.members.addMember(tx, tenantId(), { fullName: b.fullName, phone: b.phone, email, roleCode: 'RO_TECHNICIAN' }) : null;
      if (user && (await asSystem(async () => tx.technician.findUnique({ where: { userId: user.id } })))) throw conflict('ALREADY_REGISTERED', 'This person is already registered as a technician');
      const row = await tx.technician.create({ data: { ...data, tenantId: tenantId(), userId: user?.id, code: docNo('TEC'), technicianSkills: { create: uniqueSkills(skills) } }, omit: TECH_PUBLIC, include: { technicianSkills: true } });
      await this.audit.record(tx, 'Technician.create', 'Technician', row.id, { after: { fullName: row.fullName, skills } });
      return row;
    });
  }
  @Patch(':id') @Route({ summary: 'Update a technician', can: ['technicians.manage'], body: v.technicianUpdate, returns: 'Technician' })
  update(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.technicianUpdate>) { return inTx(this.db, async (tx) => { const { skills, ...data } = b; found(await tx.technician.findUnique({ where: { id } }), 'Technician'); await this.files.assertUsable(tx, b.idFileId); if (skills) { await tx.technicianSkill.deleteMany({ where: { technicianId: id } }); await tx.technicianSkill.createMany({ data: uniqueSkills(skills).map((s) => ({ ...s, technicianId: id })) }); } const row = await tx.technician.update({ where: { id }, data, omit: TECH_PUBLIC, include: { technicianSkills: true } }); await this.audit.record(tx, 'Technician.update', 'Technician', id, { after: b, tenantId: row.tenantId }); return row; }); }
  @Post(':id/verification') @Route({ summary: 'Verify, reject or suspend a technician', can: ['technicians.manage'], body: v.verification, returns: 'Technician', status: 200 })
  verify(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.verification>) {
    return inTx(this.db, async (tx) => {
      const t = found(await tx.technician.findUnique({ where: { id } }), 'Technician');
      if (b.status === 'VERIFIED' && !(t.idDocType && t.idDocNumber)) throw badRequest('IDENTITY_REQUIRED', 'Record an identity document first');
      assertTransition('technician', t.status, b.status);
      const row = await tx.technician.update({ where: { id }, data: { status: b.status, statusReason: b.reason ?? null }, omit: TECH_PUBLIC });
      await this.audit.record(tx, 'Technician.verification', 'Technician', id, { before: { status: t.status }, after: b, tenantId: t.tenantId });
      return row;
    });
  }
  @Post(':id/bank') @Route({ summary: 'Set the payout account; it must be verified again', can: ['technicians.manage', 'services.execute'], body: v.payeeBank, returns: 'Technician', status: 200 })
  bank(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.payeeBank>) {
    return inTx(this.db, async (tx) => {
      const t = found(await tx.technician.findUnique({ where: { id } }), 'Technician');
      if (!ctx().permissions.has('technicians.manage') && t.userId !== userId()) throw forbidden();
      const row = await tx.technician.update({ where: { id }, data: { accountHolder: b.accountHolder, accountNumberEnc: encryptField(b.accountNumber), accountLast4: b.accountNumber.slice(-4), ifsc: b.ifsc, bankVerifiedAt: null }, omit: TECH_PUBLIC });
      await this.audit.record(tx, 'Technician.bank', 'Technician', id, { after: { last4: row.accountLast4 }, tenantId: t.tenantId });
      return row;
    });
  }
  @Post(':id/bank/verify') @Route({ summary: 'Confirm that the payout account belongs to this technician', can: ['vendors.review', 'payouts.approve'], returns: 'Technician', status: 200 })
  verifyBank(@Param('id', ParseUUIDPipe) id: string) { return inTx(this.db, async (tx) => { const t = found(await tx.technician.findUnique({ where: { id } }), 'Technician'); if (!t.accountLast4) throw badRequest('NO_ACCOUNT', 'No bank account has been added'); const row = await tx.technician.update({ where: { id }, data: { bankVerifiedAt: new Date() }, omit: TECH_PUBLIC }); await this.audit.record(tx, 'Technician.bank_verified', 'Technician', id, { after: { last4: t.accountLast4 }, tenantId: t.tenantId }); return row; }); }
}
const uniqueSkills = (skills: { serviceType: (typeof SERVICE_TYPES)[number]; level: number }[]) => [...new Map(skills.map((s) => [s.serviceType, s])).values()];
