import { Controller, Delete, Get, Injectable, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { addMonths, assertTransition, canTransition, commissionFor, fromMinor, priceCart, PricingLine, selectPrice, todayIn, toMinor } from '@aquaflow/shared';
import * as v from '@aquaflow/validation';
import { AuditService } from '../core/audit.service';
import { customerId, userId } from '../core/auth.guard';
import { asSystem, can, ctx } from '../core/context';
import { crudController, day, optionalDay } from '../core/crud';
import { docNo, handoverCode } from '../core/crypto';
import { Db, inTx, lock, Order, OrderSource, OrderStatus, PaymentMethod, Prisma, Refund, Tx, VendorOrder, VendorOrderStatus } from '../core/db';
import { env } from '../core/env';
import { badRequest, conflict, forbidden, found, notFound, unprocessable } from '../core/errors';
import { Filter, In, Input, Route } from '../core/http';
import { JobService } from '../core/jobs';
import { paginate } from '../core/list';
import { PgBus } from '../core/realtime';
import { InvoiceService, LedgerService, WalletService } from './finance';
import { NotificationService } from './notifications';
import { PaymentService } from './payments';
import { StockService } from './stock';

export interface Line { variantId: string; quantity: number }
export type IssueCode = 'UNAVAILABLE' | 'OUT_OF_STOCK' | 'NOT_SERVICEABLE' | 'BELOW_MINIMUM' | 'COUPON';
export interface PlaceOrder { customerId: string; lines: Line[]; address: Record<string, any>; paymentMethod: PaymentMethod; deliverySlot?: string; notes?: string; couponCode?: string | null; source?: OrderSource; expectedTotal?: string; ignoreMinimum?: boolean }
const OPEN: VendorOrderStatus[] = ['PENDING', 'ACCEPTED', 'PACKED'];
const DEAD: VendorOrderStatus[] = ['CANCELLED', 'REJECTED', 'RETURNED'];
const label = (s: string) => s.toLowerCase().replace(/_/g, ' ');

// Pricing -------------------------------------------------------------------------------------------------
@Injectable()
export class PricingService {
  /** The one calculation behind the cart, the quote and the order, always from current prices and stock. */
  async quote(tx: Tx | Db, o: { customerId: string; lines: Line[]; postalCode?: string; couponCode?: string | null }) {
    return asSystem(async () => {
      const customer = found(await tx.customer.findUnique({ where: { id: o.customerId }, include: { corporateAccount: true } }), 'Customer');
      const wholesale = !!customer.corporateAccount?.active && customer.corporateAccount.wholesalePricing;
      const variants = await tx.productVariant.findMany({ where: { id: { in: o.lines.map((l) => l.variantId) } }, include: { productPrices: true, productInventory: true, product: { include: { productImages: { orderBy: { sortOrder: 'asc' }, take: 1 }, vendor: { include: { vendorProfile: true, vendorServiceAreas: { where: { kind: 'DELIVERY', active: true, ...(o.postalCode && { postalCode: o.postalCode }) }, take: 1 } } } } } } });
      const byId = new Map(variants.map((x) => [x.id, x]));
      const jars = new Map((await tx.jarAllocation.findMany({ where: { customerId: o.customerId } })).map((a) => [a.tenantId, a.outstanding]));
      const issues: { code: IssueCode; message: string; variantId?: string; vendorId?: string }[] = [];
      const usable: { line: Line; variant: (typeof variants)[number]; price: NonNullable<ReturnType<typeof selectPrice>>; pricing: PricingLine }[] = [];
      for (const line of [...o.lines].sort((a, b) => (a.variantId < b.variantId ? -1 : 1))) {
        const x = byId.get(line.variantId);
        const price = x && selectPrice(x.productPrices, line.quantity, wholesale);
        if (!x || !price || !x.active || x.product.status !== 'ACTIVE' || x.product.deletedAt || x.product.vendor.status !== 'ACTIVE') { issues.push({ code: 'UNAVAILABLE', variantId: line.variantId, message: `${x ? x.product.name : 'A product'} is no longer on sale` }); continue; }
        const available = x.productInventory?.available ?? 0;
        if (available < line.quantity) issues.push({ code: 'OUT_OF_STOCK', variantId: line.variantId, message: available ? `Only ${available} of ${x.product.name} left` : `${x.product.name} is out of stock` });
        let depositQty = 0;
        if (x.product.isReturnableJar) { const held = jars.get(x.tenantId) ?? 0; depositQty = Math.max(0, line.quantity - held); jars.set(x.tenantId, Math.max(0, held - line.quantity)); }
        usable.push({ line, variant: x, price, pricing: { key: x.id, vendorId: x.product.vendorId, quantity: line.quantity, unitPrice: price.price, gstRate: x.product.gstRate, taxInclusive: price.priceType === 'RETAIL', depositPerUnit: x.product.isReturnableJar ? x.product.jarDeposit : 0, depositQty } });
      }
      const vendors = [...new Map(usable.map((u) => [u.variant.product.vendorId, u.variant.product.vendor])).values()];
      const coupon = o.couponCode ? await this.coupon(tx, o.couponCode, o.customerId, usable.map((u) => u.pricing)) : null;
      if (coupon?.reason) issues.push({ code: 'COUPON', message: coupon.reason });
      const priced = priceCart(usable.map((u) => u.pricing), vendors.map((x) => ({ vendorId: x.id, deliveryFee: x.vendorProfile?.deliveryFee ?? 0, freeDeliveryAbove: x.vendorProfile?.freeDeliveryAbove, minOrderAmount: x.vendorProfile?.minOrderAmount })), coupon?.terms);
      for (const x of vendors) {
        if (o.postalCode && !x.vendorServiceAreas.length) issues.push({ code: 'NOT_SERVICEABLE', vendorId: x.id, message: `${x.displayName} does not deliver to ${o.postalCode}` });
        if (priced.vendors.find((p) => p.vendorId === x.id)?.belowMinimum) issues.push({ code: 'BELOW_MINIMUM', vendorId: x.id, message: `${x.displayName} needs an order of at least ₹${x.vendorProfile!.minOrderAmount.toFixed(2)}` });
      }
      const lines = usable.map((u, i) => ({ ...priced.lines[i], variantId: u.variant.id, tenantId: u.variant.tenantId, productId: u.variant.productId, slug: u.variant.product.slug, productName: u.variant.product.name, variantName: u.variant.name, sku: u.variant.sku, image: u.variant.product.productImages[0] ?? null, quantity: u.line.quantity, available: u.variant.productInventory?.available ?? 0, mrp: u.variant.mrp.toFixed(2), gstRate: u.variant.product.gstRate.toFixed(2), taxInclusive: u.pricing.taxInclusive, isReturnableJar: u.variant.product.isReturnableJar, depositPerUnit: u.variant.product.isReturnableJar ? u.variant.product.jarDeposit.toFixed(2) : '0.00', hsnCode: u.variant.product.hsnCode }));
      return {
        lines, issues, wholesale, coupon: coupon && { id: coupon.id, code: o.couponCode!, applied: !coupon.reason, platformFunded: coupon.platformFunded },
        vendors: priced.vendors.map((p) => { const x = vendors.find((y) => y.id === p.vendorId)!; return { ...p, tenantId: x.tenantId, name: x.displayName, slug: x.slug, acceptsCod: x.vendorProfile?.acceptsCod ?? true, leadTimeHours: x.vendorProfile?.leadTimeHours ?? 24 }; }),
        totals: { subtotal: priced.subtotal, discount: priced.discount, tax: priced.tax, delivery: priced.delivery, deposit: priced.deposit, total: priced.total },
      };
    });
  }
  private async coupon(tx: Tx | Db, code: string, customer: string, lines: PricingLine[]) {
    const c = await tx.coupon.findUnique({ where: { code }, include: { tenant: { include: { vendor: true } } } });
    const now = new Date();
    const no = (reason: string) => ({ id: c?.id, reason, terms: null, platformFunded: !c?.tenantId });
    if (!c || !c.active || c.startsAt > now || c.endsAt < now) return no('This coupon is not valid');
    if (c.usageLimit !== null && c.usedCount >= c.usageLimit) return no('This coupon has been used up');
    if ((await tx.couponRedemption.count({ where: { couponId: c.id, customerId: customer } })) >= c.perCustomerLimit) return no('You have already used this coupon');
    const vendorId = c.tenant?.vendor?.id ?? null;
    const eligible = lines.filter((l) => !vendorId || l.vendorId === vendorId).reduce((a, l) => a + toMinor(l.unitPrice) * l.quantity, 0);
    if (!eligible) return no('This coupon does not apply to the products in your cart');
    if (eligible < toMinor(c.minOrder)) return no(`Add ₹${fromMinor(toMinor(c.minOrder) - eligible)} more to use this coupon`);
    return { id: c.id, reason: null, platformFunded: !c.tenantId, terms: { type: c.type, value: c.value, maxDiscount: c.maxDiscount, minOrder: c.minOrder, vendorId } };
  }
}

// Orders --------------------------------------------------------------------------------------------------
@Injectable()
export class OrderService {
  constructor(private readonly db: Db, private readonly pricing: PricingService, private readonly stock: StockService, private readonly payments: PaymentService, private readonly wallet: WalletService, private readonly ledger: LedgerService, private readonly invoices: InvoiceService, private readonly notify: NotificationService, private readonly audit: AuditService, private readonly jobs: JobService) {
    payments.captured('ORDER', (tx, p) => this.onPaid(tx, p.referenceId));
    payments.captured('INVOICE', async (tx, p) => {
      await lock(tx, 'invoices', p.referenceId);
      const inv = await tx.invoice.findUniqueOrThrow({ where: { id: p.referenceId } });
      const open = toMinor(inv.total) - toMinor(inv.amountPaid) - toMinor(inv.amountCredited);
      if (inv.status === 'CANCELLED' || toMinor(p.amount) > open) { await payments.requestRefund(tx, p, { amount: p.amount.toFixed(2), reason: `Invoice ${inv.invoiceNo} was already settled`, auto: true }); return; }
      await invoices.applyPayment(tx, inv.id, p.amount);
      if (inv.type !== 'DISTRIBUTION') return; // credit sales were already paid out to the vendor when they were delivered
      const vendor = await tx.vendor.findUniqueOrThrow({ where: { tenantId: inv.tenantId } });
      await ledger.post(tx, { ...(await ledger.vendorAccount(tx, vendor.id)), entryType: 'SALE', direction: 'CREDIT', amount: p.amount, referenceType: 'Payment', referenceId: p.id, description: `Online payment of invoice ${inv.invoiceNo}`, availableAt: ledger.holdUntil() });
    });
    payments.onRefunded((tx, r) => this.onRefunded(tx, r));
    jobs.register('order.expire', (p) => this.expire(p.orderId));
    jobs.on('order.delivered', 'review-request', (e) => this.askForReview(e.aggregateId));
  }
  private history(tx: Tx, orderId: string, from: string | null, to: string, remarks?: string, vendorOrderId?: string) { return tx.orderStatusHistory.create({ data: { orderId, vendorOrderId, fromStatus: from, toStatus: to, actorId: ctx().userId, remarks } }); }

  /** Prices, reserves stock and records the order in one transaction. Reused by subscriptions. */
  async place(tx: Tx, o: PlaceOrder): Promise<{ order: Order; paymentId: string | null }> {
    if (!o.lines.length) throw badRequest('CART_EMPTY', 'Your cart is empty');
    const q = await this.pricing.quote(tx, { customerId: o.customerId, lines: o.lines, postalCode: o.address.postalCode, couponCode: o.couponCode });
    const blocking = q.issues.filter((i) => !(o.ignoreMinimum && i.code === 'BELOW_MINIMUM'));
    if (blocking.length) throw unprocessable('CART_ISSUES', blocking[0].message, blocking);
    if (o.expectedTotal !== undefined && toMinor(o.expectedTotal) !== toMinor(q.totals.total)) throw conflict('PRICE_CHANGED', 'Prices or offers changed. Review the new total before you pay.', { total: q.totals.total });
    if (o.paymentMethod === 'COD') { const no = q.vendors.find((x) => !x.acceptsCod); if (no) throw badRequest('COD_NOT_ACCEPTED', `${no.name} does not accept cash on delivery`); }
    return asSystem(async () => {
      const free = toMinor(q.totals.total) === 0;
      const order = await tx.order.create({ data: { customerId: o.customerId, orderNo: docNo('ORD'), source: o.source ?? 'WEB', paymentMethod: o.paymentMethod, subtotal: q.totals.subtotal, discountTotal: q.totals.discount, taxTotal: q.totals.tax, deliveryTotal: q.totals.delivery, depositTotal: q.totals.deposit, grandTotal: q.totals.total, couponCode: q.coupon?.applied ? q.coupon.code : null, shippingAddress: o.address as Prisma.InputJsonValue, postalCode: o.address.postalCode, deliverySlot: o.deliverySlot, notes: o.notes } });
      const rows: VendorOrder[] = [];
      const reservations: Parameters<StockService['moveAll']>[1] = [];
      for (const [n, vendor] of q.vendors.entries()) {
        const lines = q.lines.filter((l) => l.vendorId === vendor.vendorId);
        const warehouseId = await this.warehouseFor(tx, vendor.tenantId, lines);
        const vo = await tx.vendorOrder.create({ data: { orderId: order.id, tenantId: vendor.tenantId, vendorId: vendor.vendorId, warehouseId, vendorOrderNo: `${order.orderNo}-${n + 1}`, subtotal: vendor.subtotal, discount: vendor.discount, tax: vendor.tax, deliveryFee: vendor.deliveryFee, deposit: vendor.deposit, total: vendor.total } });
        await tx.orderItem.createMany({ data: lines.map((l) => ({ orderId: order.id, vendorOrderId: vo.id, variantId: l.variantId, productName: l.productName, variantName: l.variantName, sku: l.sku, quantity: l.quantity, unitPrice: l.unitPrice, taxInclusive: l.taxInclusive, discount: l.discount, gstRate: l.gstRate, taxAmount: l.tax, depositPerUnit: l.depositPerUnit, lineTotal: l.total, isReturnableJar: l.isReturnableJar })) });
        reservations.push(...lines.map((l) => ({ tenantId: vendor.tenantId, warehouseId, variantId: l.variantId, type: 'RESERVE' as const, reserved: l.quantity, referenceType: 'VendorOrder', referenceId: vo.id })));
        rows.push(vo);
      }
      await this.stock.moveAll(tx, reservations);
      if (q.coupon?.applied && toMinor(q.totals.discount) > 0) await this.redeem(tx, q.coupon.id!, o.customerId, order.id, q.totals.discount);
      await this.history(tx, order.id, null, 'PENDING_PAYMENT');
      let paymentId: string | null = null;
      const allocations = rows.map((r) => ({ tenantId: r.tenantId, vendorOrderId: r.id, amount: r.total.toFixed(2) }));
      const pay = (amount: string, a: typeof allocations) => this.payments.create(tx, { customerId: o.customerId, purpose: 'ORDER', referenceId: order.id, method: o.paymentMethod, amount, allocations: a });
      if (free) await this.confirm(tx, order.id);
      else if (o.paymentMethod === 'ONLINE') {
        paymentId = (await pay(q.totals.total, allocations)).id;
        await this.jobs.enqueue(tx, 'order.expire', { orderId: order.id }, { runAt: new Date(Date.now() + env().PAYMENT_EXPIRY_MINUTES * 60_000), key: `order.expire:${order.id}` });
      } else if (o.paymentMethod === 'WALLET') {
        const p = await pay(q.totals.total, allocations);
        await this.wallet.move(tx, o.customerId, 'DEBIT', p.amount, 'Payment', p.id, `Order ${order.orderNo}`);
        await this.payments.captureTx(tx, p.id, `wallet_${p.id}`, toMinor(p.amount));
      } else {
        // Cash is collected per vendor delivery, so each vendor order gets its own payment.
        if (o.paymentMethod === 'COD') for (const a of allocations) if (toMinor(a.amount) > 0) await pay(a.amount, [a]);
        if (o.paymentMethod === 'CREDIT') await this.useCredit(tx, o.customerId, q.totals.total);
        await this.confirm(tx, order.id);
      }
      await this.audit.record(tx, 'Order.place', 'Order', order.id, { after: { orderNo: order.orderNo, total: q.totals.total, paymentMethod: o.paymentMethod } });
      return { order: await tx.order.findUniqueOrThrow({ where: { id: order.id } }), paymentId };
    });
  }
  /** One warehouse ships the whole vendor order; the default one is preferred. */
  private async warehouseFor(tx: Tx, tenant: string, lines: Line[]): Promise<string> {
    const warehouses = await tx.warehouse.findMany({ where: { tenantId: tenant, active: true }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }], include: { inventories: { where: { variantId: { in: lines.map((l) => l.variantId) } } } } });
    const fit = warehouses.find((w) => lines.every((l) => { const i = w.inventories.find((x) => x.variantId === l.variantId); return i && i.onHand - i.reserved >= l.quantity; }));
    if (!fit) throw conflict('OUT_OF_STOCK', 'These items are not available together in the quantity you want. Reduce the quantity or order them separately.');
    return fit.id;
  }
  private async redeem(tx: Tx, couponId: string, customer: string, orderId: string, amount: string): Promise<void> {
    await lock(tx, 'coupons', couponId);
    const c = await tx.coupon.findUniqueOrThrow({ where: { id: couponId } });
    if (c.usageLimit !== null && c.usedCount >= c.usageLimit) throw conflict('COUPON_USED_UP', 'This coupon has just been used up');
    if ((await tx.couponRedemption.count({ where: { couponId, customerId: customer } })) >= c.perCustomerLimit) throw conflict('COUPON_USED', 'You have already used this coupon');
    await tx.couponRedemption.create({ data: { couponId, customerId: customer, orderId, amount } });
    await tx.coupon.update({ where: { id: couponId }, data: { usedCount: { increment: 1 } } });
  }
  private async useCredit(tx: Tx, customer: string, amount: string): Promise<void> {
    const c = await tx.customer.findUniqueOrThrow({ where: { id: customer }, include: { corporateAccount: { include: { contracts: { where: { status: 'ACTIVE', startDate: { lte: day(todayIn()) }, endDate: { gte: day(todayIn()) } } } } } } });
    const account = c.corporateAccount;
    if (!account?.active) throw forbidden('Only corporate accounts can buy on credit');
    if (!account.contracts.length) throw conflict('NO_CONTRACT', 'Your corporate contract is not active. Choose another payment method.');
    await lock(tx, 'corporate_accounts', account.id);
    const now = await tx.corporateAccount.findUniqueOrThrow({ where: { id: account.id } });
    const left = toMinor(now.creditLimit) - toMinor(now.creditUsed);
    if (toMinor(amount) > left) throw conflict('CREDIT_LIMIT', `This order is above your available credit of ₹${fromMinor(Math.max(0, left))}`);
    await tx.corporateAccount.update({ where: { id: account.id }, data: { creditUsed: { increment: amount } } });
  }
  private async onPaid(tx: Tx, orderId: string): Promise<void> {
    await lock(tx, 'orders', orderId);
    const order = await tx.order.findUniqueOrThrow({ where: { id: orderId } });
    // Cash collected at the door belongs to an order that was confirmed long ago.
    if (['PENDING_PAYMENT', 'PAYMENT_FAILED'].includes(order.status)) await this.confirm(tx, orderId);
  }
  private async confirm(tx: Tx, orderId: string): Promise<void> {
    const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { customer: true, vendorOrders: true } });
    assertTransition('order', order.status, 'CONFIRMED');
    await tx.order.update({ where: { id: orderId }, data: { status: 'CONFIRMED', confirmedAt: new Date() } });
    await this.history(tx, orderId, order.status, 'CONFIRMED');
    await this.notify.notify(tx, [order.customer.userId], 'order.confirmed', { number: order.orderNo, total: `₹${order.grandTotal.toFixed(2)}` }, { link: `/orders/${order.id}` });
    for (const vo of order.vendorOrders) await this.notify.notifyTenant(tx, vo.tenantId, 'orders.fulfil', 'order.new', { number: vo.vendorOrderNo, total: `₹${vo.total.toFixed(2)}` }, `/orders/${vo.id}`);
  }
  /** Unpaid orders give their stock back. Payments are locked before the order, the same sequence as a capture. */
  private expire(orderId: string): Promise<void> {
    return inTx(this.db, async (tx) => {
      const payments = await tx.payment.findMany({ where: { purpose: 'ORDER', referenceId: orderId }, orderBy: { id: 'asc' } });
      for (const p of payments) await lock(tx, 'payments', p.id);
      await lock(tx, 'orders', orderId);
      const order = await tx.order.findUnique({ where: { id: orderId }, include: { customer: true } });
      if (!order || !['PENDING_PAYMENT', 'PAYMENT_FAILED'].includes(order.status)) return;
      await this.cancelUnpaid(tx, order, 'The payment was not completed in time');
      await this.notify.notify(tx, [order.customer.userId], 'order.expired', { number: order.orderNo }, { link: `/orders/${order.id}` });
    });
  }
  private async cancelUnpaid(tx: Tx, order: Order, reason: string): Promise<void> {
    await tx.payment.updateMany({ where: { purpose: 'ORDER', referenceId: order.id, status: { in: ['PENDING', 'FAILED'] } }, data: { status: 'CANCELLED' } });
    const vendorOrders = await tx.vendorOrder.findMany({ where: { orderId: order.id }, include: { orderItems: true } });
    await this.stock.moveAll(tx, vendorOrders.flatMap((vo) => vo.orderItems.map((i) => ({ tenantId: vo.tenantId, warehouseId: vo.warehouseId, variantId: i.variantId, type: 'RELEASE' as const, reserved: -i.quantity, referenceType: 'VendorOrder', referenceId: vo.id }))));
    await tx.vendorOrder.updateMany({ where: { orderId: order.id }, data: { status: 'CANCELLED', cancelReason: reason } });
    await tx.order.update({ where: { id: order.id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason } });
    await this.history(tx, order.id, order.status, 'CANCELLED', reason);
    await this.unredeem(tx, order.id);
  }
  private async unredeem(tx: Tx, orderId: string): Promise<void> {
    const r = await tx.couponRedemption.findUnique({ where: { orderId } });
    if (!r) return;
    await tx.couponRedemption.delete({ where: { id: r.id } });
    await tx.coupon.update({ where: { id: r.couponId }, data: { usedCount: { decrement: 1 } } });
  }

  /** The single entry point for vendor order status changes. Keeps the customer order, history and alerts in step. */
  async move(tx: Tx, id: string, to: VendorOrderStatus, remarks?: string, data: Prisma.VendorOrderUncheckedUpdateInput = {}): Promise<VendorOrder> {
    return asSystem(async () => {
      const peek = found(await tx.vendorOrder.findUnique({ where: { id } }), 'Order');
      await lock(tx, 'orders', peek.orderId); // serialises the roll-up between vendors of one order
      const vo = await tx.vendorOrder.findUniqueOrThrow({ where: { id } });
      assertTransition('vendorOrder', vo.status, to);
      const after = await tx.vendorOrder.update({ where: { id }, data: { ...data, status: to } });
      await this.history(tx, vo.orderId, vo.status, to, remarks, id);
      const order = await this.rollUp(tx, vo.orderId, remarks);
      await this.notify.notify(tx, [order.customer.userId], 'order.status', { number: vo.vendorOrderNo, status: label(to), remarks }, { link: `/orders/${vo.orderId}` });
      for (const room of [`tenant:${vo.tenantId}`, `user:${order.customer.userId}`]) await PgBus.publish(tx, room, 'order.changed', { id });
      await this.audit.record(tx, `VendorOrder.${to.toLowerCase()}`, 'VendorOrder', id, { before: { status: vo.status }, after: { status: to, remarks }, tenantId: vo.tenantId });
      return after;
    });
  }
  private async rollUp(tx: Tx, orderId: string, reason?: string) {
    const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { customer: true, vendorOrders: true } });
    const s = order.vendorOrders.map((x) => x.status);
    const delivered = s.some((x) => x === 'DELIVERED');
    const target: OrderStatus = s.every((x) => DEAD.includes(x)) ? 'CANCELLED' : s.every((x) => DEAD.includes(x) || x === 'DELIVERED') ? 'COMPLETED' : delivered ? 'PARTIALLY_DELIVERED' : s.some((x) => !DEAD.includes(x) && x !== 'PENDING') ? 'PROCESSING' : order.status;
    if (target !== order.status && canTransition('order', order.status, target)) {
      await tx.order.update({ where: { id: orderId }, data: { status: target, ...(target === 'CANCELLED' && { cancelledAt: new Date(), cancelReason: reason }) } });
      await this.history(tx, orderId, order.status, target, reason);
      if (target === 'CANCELLED') await this.unredeem(tx, orderId);
    }
    return order;
  }
  accept(id: string) { return this.asVendor(id, (tx) => this.move(tx, id, 'ACCEPTED')); }
  reject(id: string, reason: string) { return this.asVendor(id, (tx) => this.stop(tx, id, 'REJECTED', reason)); }
  /** Packing fixes the batch each item came from (first expiry, first out) so that a recall can find its buyers. */
  pack(id: string) {
    return this.asVendor(id, async (tx) => {
      const vo = await this.move(tx, id, 'PACKED');
      const items = await tx.orderItem.findMany({ where: { vendorOrderId: id, productBatchId: null }, orderBy: { variantId: 'asc' } });
      for (const i of items) {
        const [batch] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM product_batches WHERE tenant_id = ${vo.tenantId}::uuid AND variant_id = ${i.variantId}::uuid AND status = 'AVAILABLE' AND quantity >= ${i.quantity} AND (expires_at IS NULL OR expires_at > current_date) ORDER BY expires_at NULLS LAST, created_at LIMIT 1 FOR UPDATE`;
        if (!batch) continue;
        await tx.productBatch.update({ where: { id: batch.id }, data: { quantity: { decrement: i.quantity } } });
        await tx.orderItem.update({ where: { id: i.id }, data: { productBatchId: batch.id } });
      }
      return vo;
    });
  }
  private asVendor<T>(id: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return inTx(this.db, async (tx) => {
      const vo = found(await tx.vendorOrder.findUnique({ where: { id }, include: { order: { select: { status: true } } } }), 'Order'); // narrowed to the caller's business
      if (['PENDING_PAYMENT', 'PAYMENT_FAILED'].includes(vo.order.status)) throw conflict('NOT_PAID', 'This order is not paid yet');
      return fn(tx);
    });
  }
  /** Ends a vendor order that will not be delivered and gives back stock, batches, money and credit. */
  async stop(tx: Tx, id: string, to: 'CANCELLED' | 'REJECTED' | 'RETURNED', reason: string, restock = true): Promise<VendorOrder> {
    return asSystem(async () => {
      const vo = await this.move(tx, id, to, reason, { cancelReason: reason });
      const items = await tx.orderItem.findMany({ where: { vendorOrderId: id } });
      await this.stock.moveAll(tx, items.map((i) => ({ tenantId: vo.tenantId, warehouseId: vo.warehouseId, variantId: i.variantId, referenceType: 'VendorOrder', referenceId: id, reserved: -i.quantity, ...(restock ? { type: 'RELEASE' as const } : { type: 'DAMAGE' as const, onHand: -i.quantity, damaged: i.quantity, remarks: reason }) })));
      if (restock) for (const i of items) if (i.productBatchId) await tx.productBatch.update({ where: { id: i.productBatchId }, data: { quantity: { increment: i.quantity } } });
      await tx.deliveryAssignment.updateMany({ where: { vendorOrderId: id, status: { in: ['ASSIGNED', 'ACCEPTED'] } }, data: { status: 'CANCELLED', failureReason: reason } });
      const order = await tx.order.findUniqueOrThrow({ where: { id: vo.orderId }, include: { customer: true } });
      if (toMinor(vo.total) > 0) {
        if (order.paymentMethod === 'CREDIT' && order.customer.corporateAccountId) await tx.corporateAccount.update({ where: { id: order.customer.corporateAccountId }, data: { creditUsed: { decrement: vo.total } } });
        else if (order.paymentMethod === 'COD') await tx.payment.updateMany({ where: { purpose: 'ORDER', referenceId: order.id, status: 'PENDING', paymentAllocations: { some: { vendorOrderId: id } } }, data: { status: 'CANCELLED' } });
        else {
          const payment = await tx.payment.findFirst({ where: { purpose: 'ORDER', referenceId: order.id, status: { in: ['CAPTURED', 'PARTIALLY_REFUNDED'] } } });
          if (payment) await this.payments.requestRefund(tx, payment, { amount: vo.total.toFixed(2), reason, vendorOrderId: id, auto: true });
        }
      }
      return vo;
    });
  }
  cancel(orderId: string, reason: string) {
    return inTx(this.db, async (tx) => {
      const mine = found(await tx.order.findUnique({ where: { id: orderId } }), 'Order'); // narrowed to the customer
      await asSystem(async () => {
        for (const p of await tx.payment.findMany({ where: { purpose: 'ORDER', referenceId: orderId }, orderBy: { id: 'asc' } })) await lock(tx, 'payments', p.id);
        await lock(tx, 'orders', orderId);
        const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { vendorOrders: true } });
        if (['PENDING_PAYMENT', 'PAYMENT_FAILED'].includes(order.status)) return this.cancelUnpaid(tx, order, reason);
        const open = order.vendorOrders.filter((x) => OPEN.includes(x.status));
        if (!open.length) throw conflict('TOO_LATE', 'This order is already on its way or finished and can no longer be cancelled');
        for (const vo of open) {
          await this.stop(tx, vo.id, 'CANCELLED', reason);
          await this.notify.notifyTenant(tx, vo.tenantId, 'orders.fulfil', 'order.status', { number: vo.vendorOrderNo, status: 'cancelled', remarks: reason }, `/orders/${vo.id}`);
        }
      });
      return tx.order.findUnique({ where: { id: mine.id } });
    });
  }

  /**
   * Everything that becomes true when goods change hands: stock leaves, jars and deposits move to the customer, the tax
   * invoice is issued and the ledgers are posted. Customer paid = vendor net + commission + partner fee - platform discount.
   */
  async complete(tx: Tx, id: string, d: { codCollected?: string; jarsCollected?: number; partner?: { id: string; fee: string; assignmentId: string } }): Promise<VendorOrder> {
    return asSystem(async () => {
      const vo = await this.move(tx, id, 'DELIVERED', undefined, { deliveredAt: new Date(), codCollected: d.codCollected ?? '0' });
      const order = await tx.order.findUniqueOrThrow({ where: { id: vo.orderId }, include: { customer: { include: { corporateAccount: true } }, couponRedemption: { include: { coupon: true } } } });
      const items = await tx.orderItem.findMany({ where: { vendorOrderId: id }, include: { variant: { include: { product: true } } } });
      await this.stock.issueReserved(tx, { tenantId: vo.tenantId, warehouseId: vo.warehouseId, referenceType: 'VendorOrder', referenceId: id }, items);
      if (order.paymentMethod === 'COD' && toMinor(vo.total) > 0) {
        const p = found(await tx.payment.findFirst({ where: { purpose: 'ORDER', referenceId: order.id, method: 'COD', paymentAllocations: { some: { vendorOrderId: id } } } }), 'Payment');
        await this.payments.captureTx(tx, p.id, `cash_${p.id}`, toMinor(d.codCollected ?? 0));
      }
      await this.moveJars(tx, vo, order.customerId, items.filter((i) => i.isReturnableJar).reduce((a, i) => a + i.quantity, 0), d.jarsCollected ?? 0);

      let depositLeft = toMinor(vo.deposit);
      const lines = items.map((i) => {
        const goods = toMinor(i.unitPrice) * i.quantity - toMinor(i.discount) + (i.taxInclusive ? 0 : toMinor(i.taxAmount));
        depositLeft -= toMinor(i.lineTotal) - goods;
        return { description: `${i.productName} - ${i.variantName}`, hsnCode: i.variant.product.hsnCode, quantity: i.quantity, unitPrice: i.unitPrice.toFixed(2), gstRate: i.gstRate.toFixed(2), taxable: fromMinor(goods - toMinor(i.taxAmount)), tax: i.taxAmount.toFixed(2), total: fromMinor(goods) };
      });
      if (depositLeft !== 0) throw new Error(`Deposit of ${vo.vendorOrderNo} does not match its lines`);
      const credit = order.paymentMethod === 'CREDIT';
      await this.invoices.issue(tx, { tenantId: vo.tenantId, type: 'ORDER', referenceId: id, customerId: order.customerId, billTo: { ...(order.shippingAddress as object), ...(order.customer.corporateAccount && { company: order.customer.corporateAccount.name, gstin: order.customer.corporateAccount.gstin }) }, lines, otherCharges: fromMinor(toMinor(vo.deliveryFee) + toMinor(vo.deposit)), paid: credit ? 0 : vo.total, dueInDays: credit ? order.customer.corporateAccount?.paymentTermsDays : 0 });

      const account = await this.ledger.vendorAccount(tx, vo.vendorId);
      const ref = { ...account, referenceType: 'VendorOrder', referenceId: id, availableAt: this.ledger.holdUntil() };
      const goodsTotal = toMinor(vo.total) - toMinor(vo.deposit) - toMinor(vo.deliveryFee);
      const rate = await this.ledger.commissionRate(tx, vo.vendorId);
      const commission = commissionFor({ subtotal: fromMinor(lines.reduce((a, l) => a + toMinor(l.taxable), 0)), discount: 0, taxIncludedAmount: 0, rate });
      await tx.commission.create({ data: { tenantId: vo.tenantId, vendorId: vo.vendorId, referenceType: 'VendorOrder', referenceId: id, baseAmount: commission.base, rate, amount: commission.amount } });
      await this.ledger.post(tx, { ...ref, entryType: 'SALE', direction: 'CREDIT', amount: fromMinor(goodsTotal), description: `Order ${vo.vendorOrderNo}` });
      await this.ledger.post(tx, { ...ref, entryType: 'DELIVERY_INCOME', direction: 'CREDIT', amount: vo.deliveryFee, description: `Delivery charge ${vo.vendorOrderNo}` });
      await this.ledger.post(tx, { ...ref, entryType: 'JAR_DEPOSIT', direction: 'CREDIT', amount: vo.deposit, description: `Jar deposit ${vo.vendorOrderNo}` });
      if (order.couponRedemption && !order.couponRedemption.coupon.tenantId) await this.ledger.post(tx, { ...ref, entryType: 'ADJUSTMENT', direction: 'CREDIT', amount: vo.discount, description: `Platform-funded discount ${order.couponCode}` });
      await this.ledger.post(tx, { ...ref, entryType: 'COMMISSION', direction: 'DEBIT', amount: commission.amount, description: `Commission ${rate}%` });
      if (order.paymentMethod === 'COD') await this.ledger.post(tx, { ...ref, entryType: 'COD_COLLECTED', direction: 'DEBIT', amount: vo.total, description: `Cash collected ${vo.vendorOrderNo}` });
      if (d.partner) {
        await this.ledger.post(tx, { ...ref, entryType: 'DELIVERY_EARNING', direction: 'DEBIT', amount: d.partner.fee, description: 'Delivery partner fee' });
        await this.ledger.post(tx, { type: 'DELIVERY_PARTNER', id: d.partner.id, tenantId: vo.tenantId, entryType: 'DELIVERY_EARNING', direction: 'CREDIT', amount: d.partner.fee, referenceType: 'DeliveryAssignment', referenceId: d.partner.assignmentId, description: `Delivery ${vo.vendorOrderNo}`, availableAt: this.ledger.holdUntil() });
      }
      for (const i of items) {
        const months = Number((i.variant.product.attributes as any)?.warrantyMonths ?? 0);
        if (months > 0) await tx.warranty.create({ data: { tenantId: vo.tenantId, customerId: order.customerId, orderItemId: i.id, warrantyNo: docNo('WAR'), kind: 'PRODUCT', description: `${i.productName} - ${i.variantName}`, startDate: day(todayIn()), endDate: day(addMonths(todayIn(), Math.min(120, months))) } });
      }
      await this.jobs.emit(tx, 'order.delivered', 'VendorOrder', id, { vendorOrderNo: vo.vendorOrderNo }, vo.tenantId);
      return vo;
    });
  }
  /** Runs after the delivery has committed, so a problem here can never hold up a handover. Products the customer has reviewed before are left out. */
  private async askForReview(vendorOrderId: string): Promise<void> {
    await inTx(this.db, async (tx) => {
      const vo = await tx.vendorOrder.findUnique({ where: { id: vendorOrderId }, include: { order: { include: { customer: { select: { id: true, userId: true } } } }, orderItems: { include: { variant: { select: { productId: true } } } } } });
      if (!vo || vo.status !== 'DELIVERED') return;
      const reviewed = new Set((await tx.productReview.findMany({ where: { customerId: vo.order.customer.id, productId: { in: vo.orderItems.map((i) => i.variant.productId) } }, select: { productId: true } })).map((r) => r.productId));
      const item = vo.orderItems.find((i) => !reviewed.has(i.variant.productId));
      const link = `/orders/${vo.orderId}`;
      if (!item || (await tx.notification.findFirst({ where: { userId: vo.order.customer.userId, type: 'order.review', link } }))) return;
      await this.notify.notify(tx, [vo.order.customer.userId], 'order.review', { product: item.productName, number: vo.vendorOrderNo }, { link });
    });
  }
  async moveJars(tx: Tx, vo: VendorOrder, customer: string, issued: number, collected: number): Promise<void> {
    if (!issued && !collected) return;
    const key = { tenantId_customerId: { tenantId: vo.tenantId, customerId: customer } };
    const a = await tx.jarAllocation.upsert({ where: key, create: { tenantId: vo.tenantId, customerId: customer }, update: {} });
    await lock(tx, 'jar_allocations', a.id);
    const now = await tx.jarAllocation.findUniqueOrThrow({ where: key });
    if (collected > now.outstanding + issued) throw badRequest('TOO_MANY_JARS', `This customer holds only ${now.outstanding} jars`);
    await tx.jarAllocation.update({ where: key, data: { issued: { increment: issued }, returned: { increment: collected }, outstanding: { increment: issued - collected }, depositHeld: { increment: vo.deposit } } });
    const base = { tenantId: vo.tenantId, allocationId: a.id, vendorOrderId: vo.id, createdById: ctx().userId };
    if (issued) await tx.jarTransaction.create({ data: { ...base, type: 'ISSUE', quantity: issued } });
    if (collected) await tx.jarTransaction.create({ data: { ...base, type: 'RETURN', quantity: collected } });
    if (toMinor(vo.deposit) > 0) await tx.jarDeposit.create({ data: { ...base, customerId: customer, type: 'COLLECTED', amount: vo.deposit, method: 'ORDER' } });
  }
  /** Money returned after delivery comes out of the vendor's balance, with the commission on it given back. */
  private async onRefunded(tx: Tx, r: Refund): Promise<void> {
    const vo = r.vendorOrderId ? await tx.vendorOrder.findUnique({ where: { id: r.vendorOrderId } }) : null;
    if (vo?.status === 'DELIVERED') await this.chargeBack(tx, vo, r.amount.toFixed(2), r.reason, 'Refund', r.id, true);
  }
  async chargeBack(tx: Tx, vo: VendorOrder, amount: string, reason: string, referenceType: string, referenceId: string, refunded: boolean): Promise<void> {
    const account = await this.ledger.vendorAccount(tx, vo.vendorId);
    await this.ledger.post(tx, { ...account, entryType: 'REFUND', direction: 'DEBIT', amount, referenceType, referenceId, description: `Refund ${vo.vendorOrderNo}: ${reason}` });
    const c = await tx.commission.findUnique({ where: { referenceType_referenceId: { referenceType: 'VendorOrder', referenceId: vo.id } } });
    if (c && toMinor(vo.total) > 0) await this.ledger.post(tx, { ...account, entryType: 'ADJUSTMENT', direction: 'CREDIT', amount: fromMinor(Math.round((toMinor(c.amount) * Math.min(toMinor(amount), toMinor(vo.total))) / toMinor(vo.total))), referenceType, referenceId, description: `Commission returned ${vo.vendorOrderNo}` });
    const invoice = await tx.invoice.findUnique({ where: { type_referenceId: { type: 'ORDER', referenceId: vo.id } } });
    if (invoice) await this.invoices.creditTx(tx, invoice.id, amount, reason, refunded);
  }
  async detail(id: string) {
    const order = found(await this.db.order.findUnique({ where: { id }, include: { customer: { select: { id: true, name: true, phone: true } }, orderStatusHistories: { orderBy: { createdAt: 'asc' } }, vendorOrders: { orderBy: { vendorOrderNo: 'asc' }, include: { vendor: { select: { id: true, displayName: true, slug: true } }, orderItems: { include: { variant: { select: { productId: true, product: { select: { slug: true } } } }, productReview: { select: { id: true, rating: true } }, productBatch: { select: { batchNo: true, expiresAt: true } } } }, deliveryAssignments: { orderBy: { createdAt: 'desc' }, include: { partner: { select: { fullName: true, phone: true } }, deliveryTrackings: { orderBy: { recordedAt: 'desc' }, take: 1 } } } } } } }), 'Order');
    const [payments, invoices] = await Promise.all([this.db.payment.findMany({ where: { purpose: 'ORDER', referenceId: id }, select: { id: true, paymentNo: true, method: true, amount: true, refundedAmount: true, status: true, capturedAt: true } }), this.db.invoice.findMany({ where: { type: 'ORDER', referenceId: { in: order.vendorOrders.map((x) => x.id) } }, select: { id: true, invoiceNo: true, referenceId: true, status: true } })]);
    const owner = ctx().mode === 'customer';
    return {
      ...order, payments,
      vendorOrders: order.vendorOrders.map((vo) => { const out = vo.deliveryAssignments.find((a) => a.status === 'OUT_FOR_DELIVERY'); return { ...vo, invoice: invoices.find((i) => i.referenceId === vo.id) ?? null, handoverCode: owner && out ? handoverCode('delivery', out.id) : undefined }; }),
      canCancel: order.status === 'PENDING_PAYMENT' || order.status === 'PAYMENT_FAILED' || order.vendorOrders.some((x) => OPEN.includes(x.status)),
    };
  }
}

@Injectable()
export class CartService {
  constructor(private readonly db: Db, private readonly pricing: PricingService, private readonly orders: OrderService, private readonly payments: PaymentService) {}
  private load(tx: Tx | Db = this.db) { return tx.cart.upsert({ where: { customerId: customerId() }, create: { customerId: customerId() }, update: {}, include: { cartItems: { orderBy: { createdAt: 'asc' } } } }); }
  async view(postalCode?: string) {
    const cart = await this.load();
    const q = await this.pricing.quote(this.db, { customerId: customerId(), lines: cart.cartItems, postalCode, couponCode: cart.couponCode });
    const itemId = new Map(cart.cartItems.map((i) => [i.variantId, i.id]));
    return { id: cart.id, couponCode: cart.couponCode, itemCount: cart.cartItems.reduce((a, i) => a + i.quantity, 0), ...q, lines: q.lines.map((l) => ({ ...l, itemId: itemId.get(l.variantId) })), unavailable: cart.cartItems.filter((i) => !q.lines.some((l) => l.variantId === i.variantId)).map((i) => ({ itemId: i.id, variantId: i.variantId })) };
  }
  async add(b: Line) {
    const x = await this.db.productVariant.findFirst({ where: { id: b.variantId, active: true, product: { status: 'ACTIVE', deletedAt: null, vendor: { status: 'ACTIVE' } } } });
    if (!x) throw notFound('Product');
    const cart = await this.load();
    if (cart.cartItems.length >= 100) throw conflict('CART_FULL', 'A cart can hold 100 different products');
    await this.db.cartItem.upsert({ where: { cartId_variantId: { cartId: cart.id, variantId: b.variantId } }, create: { cartId: cart.id, ...b }, update: { quantity: { increment: b.quantity } } });
    return this.view();
  }
  async set(itemId: string, quantity: number) {
    const cart = await this.load();
    if (!cart.cartItems.some((i) => i.id === itemId)) throw notFound('Cart item');
    if (quantity === 0) await this.db.cartItem.delete({ where: { id: itemId } }); else await this.db.cartItem.update({ where: { id: itemId }, data: { quantity } });
    return this.view();
  }
  async coupon(code: string | null) {
    const cart = await this.load();
    if (code) { const q = await this.pricing.quote(this.db, { customerId: customerId(), lines: cart.cartItems, couponCode: code }); const issue = q.issues.find((i) => i.code === 'COUPON'); if (issue) throw badRequest('COUPON_INVALID', issue.message); }
    await this.db.cart.update({ where: { id: cart.id }, data: { couponCode: code } });
    return this.view();
  }
  async clear() { const cart = await this.load(); await this.db.cartItem.deleteMany({ where: { cartId: cart.id } }); await this.db.cart.update({ where: { id: cart.id }, data: { couponCode: null } }); }
  async checkout(b: In<typeof v.checkout>) {
    const result = await inTx(this.db, async (tx) => {
      const cart = await this.load(tx);
      await lock(tx, 'carts', cart.id); // two tabs cannot order the same cart twice
      const items = await tx.cartItem.findMany({ where: { cartId: cart.id } });
      const address = found(await tx.customerAddress.findFirst({ where: { id: b.addressId, deletedAt: null } }), 'Address');
      const { id: _i, customerId: _c, createdAt: _a, updatedAt: _u, deletedAt: _d, isDefault: _f, ...shipTo } = address;
      const placed = await this.orders.place(tx, { customerId: customerId(), lines: items, address: JSON.parse(JSON.stringify(shipTo)), paymentMethod: b.paymentMethod, deliverySlot: b.deliverySlot, notes: b.notes, couponCode: cart.couponCode, expectedTotal: b.expectedTotal });
      await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
      await tx.cart.update({ where: { id: cart.id }, data: { couponCode: null } });
      return placed;
    });
    // A provider outage must not lose the order: the customer can restart the payment from the order page.
    return { order: result.order, payment: result.paymentId ? await this.payments.start(result.paymentId) : null };
  }
  async reorder(orderId: string) {
    const order = found(await this.db.order.findUnique({ where: { id: orderId }, include: { orderItems: true } }), 'Order');
    const cart = await this.load();
    for (const i of order.orderItems) await this.db.cartItem.upsert({ where: { cartId_variantId: { cartId: cart.id, variantId: i.variantId } }, create: { cartId: cart.id, variantId: i.variantId, quantity: i.quantity }, update: { quantity: i.quantity } });
    return this.view();
  }
}

// Controllers ------------------------------------------------------------------------------------------------
@ApiTags('Cart and checkout') @Controller()
export class CartController {
  constructor(private readonly carts: CartService) {}
  @Get('carts/current') @Route({ summary: 'My cart at current prices', can: ['orders.place'], query: v.checkoutQuote, returns: 'Cart' }) view(@Filter() q: In<typeof v.checkoutQuote>) { return this.carts.view(q.postalCode); }
  @Post('carts/current/items') @Route({ summary: 'Add a product to my cart', can: ['orders.place'], body: v.cartItem, returns: 'Cart' }) add(@Input() b: In<typeof v.cartItem>) { return this.carts.add(b); }
  @Patch('carts/current/items/:id') @Route({ summary: 'Change a quantity; 0 removes the item', can: ['orders.place'], body: v.cartQuantity, returns: 'Cart' }) set(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.cartQuantity>) { return this.carts.set(id, b.quantity); }
  @Delete('carts/current/items/:id') @Route({ summary: 'Remove an item', can: ['orders.place'], returns: 'Cart' }) remove(@Param('id', ParseUUIDPipe) id: string) { return this.carts.set(id, 0); }
  @Post('carts/current/coupon') @Route({ summary: 'Apply or remove a coupon', can: ['orders.place'], body: v.cartCoupon, returns: 'Cart', status: 200 }) coupon(@Input() b: In<typeof v.cartCoupon>) { return this.carts.coupon(b.code); }
  @Delete('carts/current') @Route({ summary: 'Empty my cart', can: ['orders.place'], status: 204 }) async clear() { await this.carts.clear(); }
  @Post('checkout/quote') @Route({ summary: 'Final price and delivery check for a PIN code', can: ['orders.place'], body: v.checkoutQuote, returns: 'Cart', status: 200 }) quote(@Input() b: In<typeof v.checkoutQuote>) { return this.carts.view(b.postalCode); }
  @Post('checkout') @Route({ summary: 'Place the order. Send an Idempotency-Key.', can: ['orders.place'], body: v.checkout, returns: 'Order' }) checkout(@Input() b: In<typeof v.checkout>) { return this.carts.checkout(b); }
}
@ApiTags('Orders') @Controller('orders')
export class OrdersController {
  constructor(private readonly db: Db, private readonly orders: OrderService, private readonly carts: CartService) {}
  @Get() @Route({ summary: 'My orders, or all orders for platform staff', can: ['orders.place', 'orders.read'], paged: true, returns: 'Order' })
  list(@Filter() q: v.ListQuery) {
    if (ctx().mode === 'tenant') throw badRequest('USE_VENDOR_ORDERS', 'Businesses see their orders under vendor-orders');
    return paginate(this.db.order, q, { search: ['orderNo', 'customer.name', 'customer.phone'], filters: ['status', 'paymentMethod', 'source'], sort: ['grandTotal'], include: { customer: { select: { name: true, phone: true } }, vendorOrders: { select: { id: true, vendorOrderNo: true, status: true, vendor: { select: { displayName: true } } } }, orderItems: { select: { productName: true, variantName: true, quantity: true } } } });
  }
  @Get(':id') @Route({ summary: 'One order with items, deliveries, payments and timeline', can: ['orders.place', 'orders.read'], returns: 'Order' })
  one(@Param('id', ParseUUIDPipe) id: string) { if (ctx().mode === 'tenant') throw notFound('Order'); return this.orders.detail(id); }
  @Post(':id/cancel') @Route({ summary: 'Cancel what has not been dispatched yet', can: ['orders.place', 'orders.manage'], body: v.reason, returns: 'Order', status: 200 }) cancel(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.reason>) { return this.orders.cancel(id, b.reason); }
  @Post(':id/reorder') @Route({ summary: 'Put the same products in my cart again', can: ['orders.place'], returns: 'Cart', status: 200 }) reorder(@Param('id', ParseUUIDPipe) id: string) { return this.carts.reorder(id); }
}
@ApiTags('Vendor orders') @Controller('vendor-orders')
export class VendorOrdersController {
  constructor(private readonly db: Db, private readonly orders: OrderService) {}
  @Get() @Route({ summary: 'Orders my business has to fulfil', can: ['orders.read'], paged: true, returns: 'VendorOrder' })
  list(@Filter() q: v.ListQuery) {
    return paginate(this.db.vendorOrder, q, { where: { order: { status: { notIn: ['PENDING_PAYMENT', 'PAYMENT_FAILED'] } } }, search: ['vendorOrderNo', 'order.customer.name', 'order.postalCode'], filters: ['status', 'vendorId', 'warehouseId'], sort: ['total', 'deliveredAt'], include: { vendor: { select: { displayName: true } }, warehouse: { select: { name: true } }, orderItems: { select: { productName: true, variantName: true, quantity: true } }, order: { select: { orderNo: true, postalCode: true, deliverySlot: true, paymentMethod: true, source: true, customer: { select: { name: true } } } }, deliveryAssignments: { select: { id: true, status: true, scheduledDate: true, partner: { select: { fullName: true } } }, orderBy: { createdAt: 'desc' }, take: 1 } } });
  }
  @Get(':id') @Route({ summary: 'One vendor order', can: ['orders.read'], returns: 'VendorOrder' })
  async one(@Param('id', ParseUUIDPipe) id: string) {
    const vo = found(await this.db.vendorOrder.findUnique({ where: { id }, include: { warehouse: true, vendor: { select: { displayName: true } }, orderItems: { include: { productBatch: true } }, deliveryAssignments: { orderBy: { createdAt: 'desc' }, include: { partner: { select: { fullName: true, phone: true } }, deliveryProofs: true } }, order: { select: { id: true, orderNo: true, status: true, shippingAddress: true, deliverySlot: true, notes: true, paymentMethod: true, source: true, createdAt: true, customer: { select: { id: true, name: true, phone: true } } } } } }), 'Order');
    const [history, invoice, commission] = await Promise.all([this.db.orderStatusHistory.findMany({ where: { orderId: vo.orderId, OR: [{ vendorOrderId: id }, { vendorOrderId: null }] }, orderBy: { createdAt: 'asc' } }), this.db.invoice.findUnique({ where: { type_referenceId: { type: 'ORDER', referenceId: id } }, select: { id: true, invoiceNo: true, status: true } }), this.db.commission.findUnique({ where: { referenceType_referenceId: { referenceType: 'VendorOrder', referenceId: id } } })]);
    return { ...vo, history, invoice, commission };
  }
  @Post(':id/accept') @Route({ summary: 'Accept an order', can: ['orders.fulfil'], returns: 'VendorOrder', status: 200 }) accept(@Param('id', ParseUUIDPipe) id: string) { return this.orders.accept(id); }
  @Post(':id/reject') @Route({ summary: 'Reject an order; prepaid money is refunded', can: ['orders.fulfil'], body: v.vendorOrderReject, returns: 'VendorOrder', status: 200 }) reject(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.vendorOrderReject>) { return this.orders.reject(id, b.reason); }
  @Post(':id/pack') @Route({ summary: 'Mark an order as packed and fix its batches', can: ['orders.fulfil'], returns: 'VendorOrder', status: 200 }) pack(@Param('id', ParseUUIDPipe) id: string) { return this.orders.pack(id); }
}

@ApiTags('Customers') @Controller('customers')
export class CustomersController {
  constructor(private readonly db: Db, private readonly audit: AuditService) {}
  @Get() @Route({ summary: 'Customers', can: ['orders.manage', 'support.manage'], paged: true, returns: 'Customer' })
  list(@Filter() q: v.ListQuery) { return paginate(this.db.customer, q, { search: ['name', 'phone', 'email', 'code'], filters: ['type', 'corporateAccountId'], sort: ['name'], include: { corporateAccount: { select: { id: true, name: true } }, _count: { select: { orders: true } } } }); }
  @Get('me') @Route({ summary: 'My customer profile', can: ['orders.place'], returns: 'Customer' })
  async me() { return found(await this.db.customer.findUnique({ where: { id: customerId() }, include: { corporateAccount: { include: { contracts: { orderBy: { endDate: 'desc' } } } }, wallet: true, jarAllocations: { include: { tenant: { select: { name: true } } } } } }), 'Customer'); }
  @Patch('me') @Route({ summary: 'Update my customer profile', can: ['orders.place'], body: v.customerProfile, returns: 'Customer' }) update(@Input() b: In<typeof v.customerProfile>) { return this.db.customer.update({ where: { id: customerId() }, data: b }); }
  @Get('me/addresses') @Route({ summary: 'My delivery addresses', can: ['orders.place'], returns: 'CustomerAddress' }) addresses() { return this.db.customerAddress.findMany({ where: { customerId: customerId(), deletedAt: null }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }] }); }
  @Post('me/addresses') @Route({ summary: 'Add an address', can: ['orders.place'], body: v.customerAddress, returns: 'CustomerAddress' })
  addAddress(@Input() b: In<typeof v.customerAddress>) {
    return inTx(this.db, async (tx) => {
      const count = await tx.customerAddress.count({ where: { deletedAt: null } });
      if (count >= 20) throw conflict('TOO_MANY_ADDRESSES', 'Remove an address before you add another one');
      if (b.isDefault || !count) await tx.customerAddress.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
      return tx.customerAddress.create({ data: { ...b, isDefault: b.isDefault || !count, customerId: customerId() } });
    });
  }
  @Patch('me/addresses/:id') @Route({ summary: 'Change an address', can: ['orders.place'], body: v.customerAddress.partial(), returns: 'CustomerAddress' })
  editAddress(@Param('id', ParseUUIDPipe) id: string, @Input() b: Partial<In<typeof v.customerAddress>>) { return inTx(this.db, async (tx) => { if (b.isDefault) await tx.customerAddress.updateMany({ where: { isDefault: true, id: { not: id } }, data: { isDefault: false } }); return tx.customerAddress.update({ where: { id }, data: b }); }); }
  @Delete('me/addresses/:id') @Route({ summary: 'Remove an address', can: ['orders.place'], status: 204 }) async dropAddress(@Param('id', ParseUUIDPipe) id: string) { await this.db.customerAddress.update({ where: { id }, data: { deletedAt: new Date(), isDefault: false } }); }
  @Get('me/wishlist') @Route({ summary: 'My saved products', can: ['orders.place'], returns: 'WishlistItem' }) wishlist() { return this.db.wishlistItem.findMany({ where: { customerId: customerId(), product: { status: 'ACTIVE', deletedAt: null } }, orderBy: { createdAt: 'desc' }, include: { product: { select: { id: true, name: true, slug: true, brand: true, vendor: { select: { displayName: true } }, productImages: { take: 1, orderBy: { sortOrder: 'asc' } } } } } }); }
  @Post('me/wishlist/:productId') @Route({ summary: 'Save a product', can: ['orders.place'], returns: 'WishlistItem' })
  async save(@Param('productId', ParseUUIDPipe) productId: string) { found(await this.db.product.findFirst({ where: { id: productId, status: 'ACTIVE' } }), 'Product'); return this.db.wishlistItem.upsert({ where: { customerId_productId: { customerId: customerId(), productId } }, create: { customerId: customerId(), productId }, update: {} }); }
  @Delete('me/wishlist/:productId') @Route({ summary: 'Remove a saved product', can: ['orders.place'], status: 204 }) async unsave(@Param('productId', ParseUUIDPipe) productId: string) { await this.db.wishlistItem.deleteMany({ where: { customerId: customerId(), productId } }); }

  @Post('corporate-accounts/:id/members') @Route({ summary: 'Link a customer to a corporate account', can: ['orders.manage'], body: v.corporateMember, returns: 'Customer' })
  link(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.corporateMember>) {
    return inTx(this.db, async (tx) => {
      const account = found(await tx.corporateAccount.findUnique({ where: { id } }), 'Corporate account');
      const role = found(await tx.role.findUnique({ where: { code: 'CORPORATE_CUSTOMER' } }), 'Role');
      const c = await tx.customer.update({ where: { id: b.customerId }, data: { corporateAccountId: account.id, type: 'CORPORATE' } });
      if (!(await tx.userRole.findFirst({ where: { userId: c.userId, roleId: role.id } }))) await tx.userRole.create({ data: { userId: c.userId, roleId: role.id, grantedById: userId() } });
      await this.audit.record(tx, 'CorporateAccount.link', 'Customer', c.id, { after: { corporateAccountId: id } });
      return c;
    });
  }
  @Delete('corporate-accounts/:id/members/:customerId') @Route({ summary: 'Unlink a customer from a corporate account', can: ['orders.manage'], status: 204 })
  async unlink(@Param('id', ParseUUIDPipe) id: string, @Param('customerId', ParseUUIDPipe) customer: string) {
    await inTx(this.db, async (tx) => {
      const c = found(await tx.customer.findFirst({ where: { id: customer, corporateAccountId: id } }), 'Customer');
      const owing = await tx.invoice.count({ where: { customerId: c.id, status: { in: ['ISSUED', 'PARTIALLY_PAID'] } } });
      if (owing) throw conflict('INVOICES_OPEN', 'Settle the open invoices of this customer first');
      await tx.customer.update({ where: { id: c.id }, data: { corporateAccountId: null, type: 'INDIVIDUAL' } });
      await tx.userRole.deleteMany({ where: { userId: c.userId, role: { code: 'CORPORATE_CUSTOMER' } } });
      await this.audit.record(tx, 'CorporateAccount.unlink', 'Customer', c.id, { before: { corporateAccountId: id } });
    });
  }
}
export const CorporateAccountsController = crudController({ path: 'corporate-accounts', tag: 'Customers', model: 'CorporateAccount', label: 'corporate account', read: ['orders.manage', 'finance.manage'], write: ['orders.manage'], schema: v.corporateAccount, tenant: false, list: { search: ['name', 'code', 'gstin'], filters: ['active'], sort: ['name', 'creditUsed'], include: { customers: { select: { id: true, name: true, phone: true } }, contracts: true } }, prepare: async (_tx, input, id) => { if (!can('orders.manage') || ctx().mode !== 'platform') throw forbidden(); return id ? input : { ...input, code: docNo('CORP') }; } });
export const CorporateContractsController = crudController({ path: 'corporate-contracts', tag: 'Customers', model: 'Contract', label: 'corporate contract', read: ['orders.manage', 'finance.manage'], write: ['orders.manage'], schema: v.corporateContract, tenant: false, list: { search: ['contractNo', 'corporateAccount.name'], filters: ['status', 'corporateAccountId'], sort: ['endDate'], include: { corporateAccount: { select: { name: true } } } }, prepare: async (_tx, input, id) => { if (ctx().mode !== 'platform') throw forbidden(); return { ...input, ...(input.startDate && { startDate: day(input.startDate) }), ...(input.endDate && { endDate: optionalDay(input.endDate) }), ...(!id && { contractNo: docNo('CON') }) }; } });
