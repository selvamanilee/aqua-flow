import { Controller, Get, Injectable, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { assertTransition, fromMinor, priceExclusive, selectPrice, toMinor } from '@aquaflow/shared';
import * as v from '@aquaflow/validation';
import { AuditService } from '../core/audit.service';
import { tenantId, userId } from '../core/auth.guard';
import { asSystem, ctx } from '../core/context';
import { crudController, day, optionalDay } from '../core/crud';
import { docNo } from '../core/crypto';
import { Db, DispatchStatus, DistributionOrder, DistributionStatus, inTx, lock, Prisma, PurchaseOrderStatus, Tx } from '../core/db';
import { badRequest, conflict, found, notFound } from '../core/errors';
import { Filter, In, Input, Route } from '../core/http';
import { paginate } from '../core/list';
import { CatalogueService } from './catalogue';
import { InvoiceService } from './finance';
import { NotificationService } from './notifications';
import { ProductionService } from './production';
import { StockService } from './stock';

const PARTY = { select: { id: true, name: true, code: true } } as const;
const SELLERS = ['MANUFACTURER', 'WATER_COMPANY', 'DISTRIBUTOR', 'WHOLESALER'] as const;
const RESERVED: DistributionStatus[] = ['APPROVED', 'PARTIALLY_DISPATCHED', 'DISPATCHED'];
const ORDER = { supplierTenant: PARTY, buyerTenant: PARTY } as const;
const DETAIL = { ...ORDER, relationship: true, fromWarehouse: { select: { id: true, name: true } }, toWarehouse: { select: { id: true, name: true } }, distributionOrderItems: true, dispatches: { orderBy: { createdAt: 'asc' as const }, include: { dispatchItems: true, vehicle: { select: { registrationNo: true } }, driver: { select: { fullName: true, phone: true } }, route: { select: { name: true } }, goodsReceipt: { include: { goodsReceiptItems: true } } } } } satisfies Prisma.DistributionOrderInclude;

@Injectable()
export class DistributionService {
  constructor(private readonly db: Db, private readonly stock: StockService, private readonly catalogue: CatalogueService, private readonly invoices: InvoiceService, private readonly notify: NotificationService, private readonly audit: AuditService) {}

  /** Loads and locks an order, and proves that the caller is on the required side of it. */
  private async order(tx: Tx, id: string, side: 'supplier' | 'buyer' | 'any') {
    await lock(tx, 'distribution_orders', id);
    const o = found(await tx.distributionOrder.findUnique({ where: { id }, include: { distributionOrderItems: true } }), 'Distribution order');
    if (ctx().mode === 'tenant' && ((side === 'supplier' && o.supplierTenantId !== tenantId()) || (side === 'buyer' && o.buyerTenantId !== tenantId()))) throw notFound('Distribution order');
    return o;
  }
  private async set(tx: Tx, o: DistributionOrder, to: DistributionStatus, data: Prisma.DistributionOrderUncheckedUpdateInput = {}): Promise<DistributionOrder> {
    assertTransition('distributionOrder', o.status, to);
    const after = await tx.distributionOrder.update({ where: { id: o.id }, data: { ...data, status: to } });
    for (const t of [o.supplierTenantId, o.buyerTenantId]) await this.audit.record(tx, `DistributionOrder.${to.toLowerCase()}`, 'DistributionOrder', o.id, { before: { status: o.status }, after: { status: to, reason: data.statusReason }, tenantId: t });
    const other = ctx().tenantId === o.supplierTenantId ? o.buyerTenantId : o.supplierTenantId;
    await this.notify.notifyTenant(tx, other, 'distribution.read', 'distribution.status', { number: o.orderNo, status: to.toLowerCase().replace(/_/g, ' '), remarks: data.statusReason }, `/distribution/orders/${o.id}`);
    return after;
  }

  // Relationships -----------------------------------------------------------------------------------
  directory(q: v.ListQuery) {
    return asSystem(() => paginate(this.db.vendor, q, { where: { status: 'ACTIVE', businessType: { in: [...SELLERS] }, tenantId: { not: tenantId() } }, search: ['displayName'], filters: ['businessType'], sort: ['displayName'], select: { id: true, tenantId: true, displayName: true, businessType: true, slug: true } }));
  }
  request(b: In<typeof v.relationship>) {
    return inTx(this.db, async (tx) => {
      const me = tenantId();
      if (b.supplierTenantId === me) throw badRequest('SAME_BUSINESS', 'Choose another business as your supplier');
      const supplier = await asSystem(async () => tx.vendor.findFirst({ where: { tenantId: b.supplierTenantId, status: 'ACTIVE', businessType: { in: [...SELLERS] } } }));
      found(supplier, 'Supplier');
      const old = await tx.distributorRelationship.findUnique({ where: { supplierTenantId_buyerTenantId: { supplierTenantId: b.supplierTenantId, buyerTenantId: me } } });
      if (old && old.status !== 'TERMINATED') throw conflict('ALREADY_REQUESTED', `You are already connected (${old.status.toLowerCase()})`);
      const row = old ? await tx.distributorRelationship.update({ where: { id: old.id }, data: { status: 'PENDING', requestedById: userId() } }) : await tx.distributorRelationship.create({ data: { supplierTenantId: b.supplierTenantId, buyerTenantId: me, requestedById: userId() } });
      const mine = await tx.tenant.findUniqueOrThrow({ where: { id: me } });
      await this.notify.notifyTenant(tx, b.supplierTenantId, 'distribution.supply', 'distribution.status', { number: mine.name, status: 'requesting to buy from you' }, '/distribution/partners');
      return row;
    });
  }
  terms(id: string, b: In<typeof v.relationshipTerms>) {
    return inTx(this.db, async (tx) => {
      await lock(tx, 'distributor_relationships', id);
      const r = found(await tx.distributorRelationship.findFirst({ where: { id, supplierTenantId: tenantId() } }), 'Distribution partner');
      const after = await tx.distributorRelationship.update({ where: { id }, data: b });
      for (const t of [r.supplierTenantId, r.buyerTenantId]) await this.audit.record(tx, 'Relationship.terms', 'DistributorRelationship', id, { before: r, after, tenantId: t });
      await this.notify.notifyTenant(tx, r.buyerTenantId, 'distribution.buy', 'distribution.status', { number: 'Your supplier account', status: b.status.toLowerCase() }, '/distribution/partners');
      return after;
    });
  }
  /** What the supplier sells to this buyer, at the buyer's own price. */
  async priceList(relationshipId: string, q: v.ListQuery) {
    const r = found(await this.db.distributorRelationship.findUnique({ where: { id: relationshipId } }), 'Distribution partner');
    return asSystem(() => paginate(this.db.productVariant, q, { where: { tenantId: r.supplierTenantId, active: true, product: { status: 'ACTIVE', deletedAt: null } }, search: ['sku', 'name', 'product.name'], sort: ['sku'], include: { product: { select: { name: true, gstRate: true, productImages: { take: 1 } } }, productPrices: true, productInventory: { select: { available: true } } }, map: (x) => {
      const tiers = x.productPrices.filter((p: any) => p.active !== false).map((p: any) => ({ minQty: p.minQty, priceType: p.priceType })).filter((p: any) => p.priceType === 'WHOLESALE').sort((a: any, b: any) => a.minQty - b.minQty);
      const price = (qty: number) => { const t = selectPrice(x.productPrices, qty, true); return t && this.net(t, x.product.gstRate, r.discountPct); };
      return { id: x.id, sku: x.sku, name: x.name, productName: x.product.name, gstRate: x.product.gstRate, available: x.productInventory?.available ?? 0, prices: (tiers.length ? tiers : [{ minQty: 1 }]).map((t: any) => ({ minQty: t.minQty, unitPrice: price(t.minQty) })) };
    } }));
  }
  /** Wholesale prices exclude GST; a retail price includes it and is converted. The agreed discount applies to both. */
  private net(t: { priceType: string; price: any }, gstRate: any, discountPct: any): string {
    const base = t.priceType === 'WHOLESALE' ? toMinor(t.price) : Math.round((toMinor(t.price) * 10_000) / (10_000 + toMinor(gstRate)));
    return fromMinor(Math.round((base * (10_000 - toMinor(discountPct))) / 10_000));
  }

  // Orders ---------------------------------------------------------------------------------------------
  place(b: In<typeof v.distributionOrder>) {
    return inTx(this.db, async (tx) => {
      const r = found(await tx.distributorRelationship.findFirst({ where: { id: b.relationshipId, buyerTenantId: tenantId() } }), 'Supplier');
      if (r.status !== 'ACTIVE') throw conflict('SUPPLIER_NOT_ACTIVE', 'The supplier has not activated your account');
      found(await tx.warehouse.findFirst({ where: { id: b.toWarehouseId, active: true } }), 'Warehouse');
      const lines = [...b.items.reduce((m, i) => m.set(i.variantId, (m.get(i.variantId) ?? 0) + i.quantity), new Map<string, number>())];
      const items = await asSystem(async () => Promise.all(lines.map(async ([variantId, quantity]) => {
        const x = found(await tx.productVariant.findFirst({ where: { id: variantId, tenantId: r.supplierTenantId, active: true, product: { status: 'ACTIVE' } }, include: { product: true, productPrices: true } }), 'Product');
        const tier = selectPrice(x.productPrices, quantity, true);
        if (!tier) throw conflict('NO_PRICE', `${x.product.name} has no price`);
        return { variantId, quantity, description: `${x.product.name} - ${x.name}`, unitPrice: this.net(tier, x.product.gstRate, r.discountPct), gstRate: x.product.gstRate };
      })));
      const p = priceExclusive(items);
      const o = await tx.distributionOrder.create({ data: { supplierTenantId: r.supplierTenantId, buyerTenantId: r.buyerTenantId, relationshipId: r.id, toWarehouseId: b.toWarehouseId, orderNo: docNo('DIS'), requestedDate: optionalDay(b.requestedDate), remarks: b.remarks, subtotal: p.subtotal, taxTotal: p.tax, total: p.total, createdById: userId(), distributionOrderItems: { create: items.map((i, n) => ({ ...i, taxAmount: p.lines[n].tax, lineTotal: p.lines[n].total })) } }, include: { distributionOrderItems: true } });
      for (const t of [o.supplierTenantId, o.buyerTenantId]) await this.audit.record(tx, 'DistributionOrder.submit', 'DistributionOrder', o.id, { after: { total: p.total }, tenantId: t });
      await this.notify.notifyTenant(tx, r.supplierTenantId, 'distribution.supply', 'distribution.status', { number: o.orderNo, status: 'waiting for your approval' }, `/distribution/orders/${o.id}`);
      return o;
    });
  }
  /** Approval commits the supplier: stock is reserved and the buyer's credit is checked against everything still open. */
  approve(id: string, b: In<typeof v.distributionApproval>) {
    return inTx(this.db, async (tx) => {
      const o = await this.order(tx, id, 'supplier');
      await lock(tx, 'distributor_relationships', o.relationshipId);
      const r = await tx.distributorRelationship.findUniqueOrThrow({ where: { id: o.relationshipId } });
      if (r.status !== 'ACTIVE') throw conflict('ACCOUNT_NOT_ACTIVE', 'This buyer account is not active');
      found(await tx.warehouse.findFirst({ where: { id: b.fromWarehouseId, tenantId: o.supplierTenantId, active: true } }), 'Warehouse');
      const committed = await this.committed(tx, r.id);
      const need = toMinor(r.outstanding) + committed + toMinor(o.total);
      if (need > toMinor(r.creditLimit)) throw conflict('CREDIT_LIMIT', `This order needs ₹${fromMinor(need)} of credit; the limit is ₹${r.creditLimit.toFixed(2)}`, { outstanding: r.outstanding, openOrders: fromMinor(committed), limit: r.creditLimit });
      await this.stock.reserve(tx, { tenantId: o.supplierTenantId, warehouseId: b.fromWarehouseId, referenceType: 'DistributionOrder', referenceId: id }, o.distributionOrderItems);
      return this.set(tx, o, 'APPROVED', { fromWarehouseId: b.fromWarehouseId, approvedAt: new Date() });
    });
  }
  /** Approved orders that are not invoiced yet. */
  private async committed(tx: Tx, relationshipId: string): Promise<number> {
    const open = await tx.distributionOrder.findMany({ where: { relationshipId, status: { in: RESERVED } }, include: { distributionOrderItems: true } });
    return open.reduce((a, o) => a + o.distributionOrderItems.reduce((s, i) => s + Math.round((toMinor(i.lineTotal) * (i.quantity - i.receivedQty - i.damagedQty)) / i.quantity), 0), 0);
  }
  reject(id: string, reason: string) { return inTx(this.db, async (tx) => this.set(tx, await this.order(tx, id, 'supplier'), 'REJECTED', { statusReason: reason })); }
  cancel(id: string, reason: string) {
    return inTx(this.db, async (tx) => {
      const o = await this.order(tx, id, 'any');
      if (o.status === 'APPROVED') {
        const planned = await tx.dispatch.findMany({ where: { orderId: id, status: 'PLANNED' } });
        await tx.dispatch.updateMany({ where: { id: { in: planned.map((d) => d.id) } }, data: { status: 'CANCELLED' } });
        await asSystem(() => this.stock.release(tx, { tenantId: o.supplierTenantId, warehouseId: o.fromWarehouseId!, referenceType: 'DistributionOrder', referenceId: id }, o.distributionOrderItems));
      }
      return this.set(tx, o, 'CANCELLED', { statusReason: reason });
    });
  }

  // Dispatch and receipt ------------------------------------------------------------------------------------
  planDispatch(b: In<typeof v.dispatch>) {
    return inTx(this.db, async (tx) => {
      const o = await this.order(tx, b.orderId, 'supplier');
      if (!['APPROVED', 'PARTIALLY_DISPATCHED'].includes(o.status)) throw conflict('NOT_APPROVED', 'Approve the order before you plan its dispatch');
      if (b.routeId) found(await tx.distributionRoute.findUnique({ where: { id: b.routeId } }), 'Route');
      if (b.vehicleId) found(await tx.fleetVehicle.findUnique({ where: { id: b.vehicleId } }), 'Vehicle');
      if (b.driverId) found(await tx.deliveryPartner.findFirst({ where: { id: b.driverId, status: 'VERIFIED' } }), 'Verified driver');
      const planned = await tx.dispatchItem.groupBy({ by: ['orderItemId'], where: { dispatch: { orderId: o.id, status: 'PLANNED' } }, _sum: { quantity: true } });
      const items = [...b.items.reduce((m, i) => m.set(i.orderItemId, (m.get(i.orderItemId) ?? 0) + i.quantity), new Map<string, number>())].map(([orderItemId, quantity]) => {
        const i = found(o.distributionOrderItems.find((x) => x.id === orderItemId), 'Order line');
        const left = i.quantity - i.dispatchedQty - (planned.find((p) => p.orderItemId === orderItemId)?._sum.quantity ?? 0);
        if (quantity > left) throw conflict('TOO_MUCH', `Only ${left} of ${i.description} are left to dispatch`);
        return { orderItemId, variantId: i.variantId, quantity };
      });
      return tx.dispatch.create({ data: { supplierTenantId: o.supplierTenantId, buyerTenantId: o.buyerTenantId, orderId: o.id, routeId: b.routeId, vehicleId: b.vehicleId, driverId: b.driverId, dispatchNo: docNo('DSP'), challanNo: docNo('DC'), plannedDate: day(b.plannedDate), dispatchItems: { create: items } }, include: { dispatchItems: true } });
    });
  }
  private async dispatch(tx: Tx, id: string, side: 'supplier' | 'buyer' | 'any') {
    const peek = found(await tx.dispatch.findUnique({ where: { id }, select: { orderId: true } }), 'Dispatch');
    const o = await this.order(tx, peek.orderId, side);
    await lock(tx, 'dispatches', id);
    return { o, d: await tx.dispatch.findUniqueOrThrow({ where: { id }, include: { dispatchItems: true } }) };
  }
  private async setDispatch(tx: Tx, d: { id: string; status: DispatchStatus; supplierTenantId: string }, to: DispatchStatus, data: Prisma.DispatchUncheckedUpdateInput = {}) {
    assertTransition('dispatch', d.status, to);
    await this.audit.record(tx, `Dispatch.${to.toLowerCase()}`, 'Dispatch', d.id, { before: { status: d.status }, after: { status: to }, tenantId: d.supplierTenantId });
    return tx.dispatch.update({ where: { id: d.id }, data: { ...data, status: to } });
  }
  /** The truck leaves: reserved stock is issued against the challan. */
  startDispatch(id: string) {
    return inTx(this.db, async (tx) => {
      const { o, d } = await this.dispatch(tx, id, 'supplier');
      const after = await this.setDispatch(tx, d, 'IN_TRANSIT', { dispatchedAt: new Date() });
      await this.stock.issueReserved(tx, { tenantId: o.supplierTenantId, warehouseId: o.fromWarehouseId!, referenceType: 'Dispatch', referenceId: id }, d.dispatchItems);
      for (const i of d.dispatchItems) await tx.distributionOrderItem.update({ where: { id: i.orderItemId }, data: { dispatchedQty: { increment: i.quantity } } });
      const sent = new Map(d.dispatchItems.map((i) => [i.orderItemId, i.quantity]));
      const all = o.distributionOrderItems.every((i) => i.dispatchedQty + (sent.get(i.id) ?? 0) === i.quantity);
      await this.set(tx, o, all ? 'DISPATCHED' : 'PARTIALLY_DISPATCHED', { statusReason: `Challan ${d.challanNo}` });
      return after;
    });
  }
  delivered(id: string, b: In<typeof v.dispatchDeliver>) { return inTx(this.db, async (tx) => { const { d } = await this.dispatch(tx, id, 'supplier'); return this.setDispatch(tx, d, 'DELIVERED', { deliveredAt: new Date(), receivedByName: b.receivedByName }); }); }
  cancelDispatch(id: string) { return inTx(this.db, async (tx) => { const { d } = await this.dispatch(tx, id, 'supplier'); return this.setDispatch(tx, d, 'CANCELLED'); }); }
  /** The buyer counts what arrived. Only good units enter stock and are invoiced; shortages and damage stay on record. */
  receive(b: In<typeof v.goodsReceipt>) {
    return inTx(this.db, async (tx) => {
      const { o, d } = await this.dispatch(tx, b.dispatchId, 'buyer');
      if (d.status === 'IN_TRANSIT') { await this.setDispatch(tx, d, 'DELIVERED', { deliveredAt: new Date() }); d.status = 'DELIVERED'; }
      const counted = new Map(b.items.map((i) => [i.dispatchItemId, i]));
      if (counted.size !== d.dispatchItems.length || d.dispatchItems.some((i) => !counted.has(i.id))) throw badRequest('COUNT_ALL', 'Enter the received quantity of every line');
      const rows = d.dispatchItems.map((i) => { const c = counted.get(i.id)!; if (c.receivedQty + c.damagedQty > i.quantity) throw badRequest('MORE_THAN_SENT', 'You cannot receive more than was dispatched'); return { ...i, receivedQty: c.receivedQty, damagedQty: c.damagedQty, shortQty: i.quantity - c.receivedQty - c.damagedQty }; });
      return asSystem(async () => {
        const local = new Map<string, string>();
        for (const r of rows) local.set(r.id, (await this.catalogue.importVariant(tx, o.buyerTenantId, r.variantId)).id);
        const receipt = await tx.goodsReceipt.create({ data: { tenantId: o.buyerTenantId, dispatchId: d.id, warehouseId: o.toWarehouseId, receiptNo: docNo('GRN'), receivedById: userId(), remarks: b.remarks, goodsReceiptItems: { create: rows.map((r) => ({ dispatchItemId: r.id, variantId: local.get(r.id)!, receivedQty: r.receivedQty, damagedQty: r.damagedQty, shortQty: r.shortQty })) } }, include: { goodsReceiptItems: true } });
        await this.stock.moveAll(tx, rows.filter((r) => r.receivedQty > 0).map((r) => ({ tenantId: o.buyerTenantId, warehouseId: o.toWarehouseId, variantId: local.get(r.id)!, type: 'RECEIPT', onHand: r.receivedQty, referenceType: 'GoodsReceipt', referenceId: receipt.id })));
        for (const r of rows) await tx.distributionOrderItem.update({ where: { id: r.orderItemId }, data: { receivedQty: { increment: r.receivedQty }, damagedQty: { increment: r.damagedQty } } });
        await this.setDispatch(tx, d, 'RECEIVED');
        const byLine = new Map(o.distributionOrderItems.map((i) => [i.id, i]));
        const billed = rows.filter((r) => r.receivedQty > 0).map((r) => { const i = byLine.get(r.orderItemId)!; return { description: i.description, quantity: r.receivedQty, unitPrice: i.unitPrice, gstRate: i.gstRate }; });
        let invoice = null;
        if (billed.length) {
          await lock(tx, 'distributor_relationships', o.relationshipId);
          const rel = await tx.distributorRelationship.findUniqueOrThrow({ where: { id: o.relationshipId } });
          const buyer = await tx.tenant.findUniqueOrThrow({ where: { id: o.buyerTenantId }, include: { organizations: { where: { isPrimary: true }, take: 1 } } });
          const { lines, total } = InvoiceService.lines(billed);
          invoice = await this.invoices.issue(tx, { tenantId: o.supplierTenantId, type: 'DISTRIBUTION', referenceId: d.id, buyerTenantId: o.buyerTenantId, billTo: { name: buyer.organizations[0]?.legalName ?? buyer.name, gstin: buyer.organizations[0]?.gstin ?? null, stateCode: buyer.organizations[0]?.stateCode ?? null, orderNo: o.orderNo, challanNo: d.challanNo }, lines, dueInDays: rel.paymentTermsDays });
          await tx.distributorRelationship.update({ where: { id: rel.id }, data: { outstanding: { increment: total } } });
        }
        const open = await tx.dispatch.count({ where: { orderId: o.id, status: { in: ['PLANNED', 'IN_TRANSIT', 'DELIVERED'] } } });
        if (o.status === 'DISPATCHED' && !open) { const r = await this.set(tx, o, 'RECEIVED'); await this.set(tx, r, 'CLOSED'); }
        const problems = rows.reduce((a, r) => a + r.shortQty + r.damagedQty, 0);
        if (problems) await this.notify.notifyTenant(tx, o.supplierTenantId, 'distribution.supply', 'distribution.status', { number: d.challanNo, status: `received with ${problems} units short or damaged`, remarks: b.remarks }, `/distribution/orders/${o.id}`);
        await this.audit.record(tx, 'GoodsReceipt.create', 'GoodsReceipt', receipt.id, { after: b, tenantId: o.buyerTenantId });
        return { ...receipt, invoiceId: invoice?.id ?? null };
      });
    });
  }
}

@ApiTags('Distribution') @Controller()
export class DistributionController {
  constructor(private readonly db: Db, private readonly distribution: DistributionService) {}
  private sides(q: v.ListQuery, key = 'side') { const side = (q as any).filter?.[key] ?? (q as any)[key]; return side === 'supply' ? { supplierTenantId: tenantId() } : side === 'buy' ? { buyerTenantId: tenantId() } : {}; }
  @Get('distribution/directory') @Route({ summary: 'Businesses I can buy from', can: ['distribution.buy'], paged: true, returns: 'Vendor' }) directory(@Filter() q: v.ListQuery) { return this.distribution.directory(q); }
  @Get('distribution/partners') @Route({ summary: 'My suppliers and buyers with credit terms', can: ['distribution.read', 'distribution.buy', 'distribution.supply'], paged: true, query: v.sideQuery, returns: 'DistributorRelationship' }) partners(@Filter() q: In<typeof v.sideQuery>) { return paginate(this.db.distributorRelationship, q, { where: this.sides(q), search: ['buyerTenant.name', 'supplierTenant.name'], filters: ['status'], sort: ['outstanding', 'creditLimit'], include: ORDER }); }
  @Post('distribution/partners') @Route({ summary: 'Ask a supplier for an account', can: ['distribution.buy'], body: v.relationship, returns: 'DistributorRelationship' }) request(@Input() b: In<typeof v.relationship>) { return this.distribution.request(b); }
  @Patch('distribution/partners/:id') @Route({ summary: 'Set status, credit limit, payment terms and discount of a buyer', can: ['distribution.supply'], body: v.relationshipTerms, returns: 'DistributorRelationship' }) terms(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.relationshipTerms>) { return this.distribution.terms(id, b); }
  @Get('distribution/partners/:id/price-list') @Route({ summary: "A supplier's products at my price", can: ['distribution.read', 'distribution.buy', 'distribution.supply'], paged: true, returns: 'ProductVariant' }) prices(@Param('id', ParseUUIDPipe) id: string, @Filter() q: v.ListQuery) { return this.distribution.priceList(id, q); }
  @Get('distribution-orders') @Route({ summary: 'Bulk orders I bought or supply', can: ['distribution.read', 'distribution.buy', 'distribution.supply'], paged: true, query: v.sideQuery, returns: 'DistributionOrder' }) orders(@Filter() q: In<typeof v.sideQuery>) { return paginate(this.db.distributionOrder, q, { where: this.sides(q), search: ['orderNo', 'buyerTenant.name', 'supplierTenant.name'], filters: ['status', 'relationshipId'], sort: ['total', 'requestedDate'], include: ORDER }); }
  @Get('distribution-orders/:id') @Route({ summary: 'One bulk order with dispatches, receipts and invoices', can: ['distribution.read', 'distribution.buy', 'distribution.supply'], returns: 'DistributionOrder' })
  async one(@Param('id', ParseUUIDPipe) id: string) { const o = found(await this.db.distributionOrder.findUnique({ where: { id }, include: DETAIL }), 'Distribution order'); const invoices = await asSystem(async () => this.db.invoice.findMany({ where: { type: 'DISTRIBUTION', referenceId: { in: o.dispatches.map((d) => d.id) } }, select: { id: true, invoiceNo: true, referenceId: true, status: true, total: true, amountPaid: true, amountCredited: true, dueDate: true } })); return { ...o, side: ctx().mode === 'tenant' ? (o.supplierTenantId === tenantId() ? 'supply' : 'buy') : null, invoices }; }
  @Post('distribution-orders') @Route({ summary: 'Place a bulk order', can: ['distribution.buy'], body: v.distributionOrder, returns: 'DistributionOrder' }) place(@Input() b: In<typeof v.distributionOrder>) { return this.distribution.place(b); }
  @Post('distribution-orders/:id/approve') @Route({ summary: 'Approve: checks credit and reserves stock', can: ['distribution.supply'], body: v.distributionApproval, returns: 'DistributionOrder', status: 200 }) approve(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.distributionApproval>) { return this.distribution.approve(id, b); }
  @Post('distribution-orders/:id/reject') @Route({ summary: 'Reject a bulk order', can: ['distribution.supply'], body: v.reason, returns: 'DistributionOrder', status: 200 }) reject(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.reason>) { return this.distribution.reject(id, b.reason); }
  @Post('distribution-orders/:id/cancel') @Route({ summary: 'Cancel a bulk order before anything was dispatched', can: ['distribution.buy', 'distribution.supply'], body: v.reason, returns: 'DistributionOrder', status: 200 }) cancel(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.reason>) { return this.distribution.cancel(id, b.reason); }
  @Get('dispatches') @Route({ summary: 'Dispatches and challans', can: ['distribution.read', 'distribution.buy', 'distribution.supply'], paged: true, query: v.sideQuery, returns: 'Dispatch' }) dispatches(@Filter() q: In<typeof v.sideQuery>) { return paginate(this.db.dispatch, q, { where: this.sides(q), search: ['dispatchNo', 'challanNo', 'order.orderNo'], filters: ['status', 'orderId', 'routeId'], sort: ['plannedDate'], include: { ...ORDER, order: { select: { orderNo: true } }, vehicle: { select: { registrationNo: true } }, driver: { select: { fullName: true } } } }); }
  @Get('dispatches/:id') @Route({ summary: 'One dispatch: the delivery challan', can: ['distribution.read', 'distribution.buy', 'distribution.supply'], returns: 'Dispatch' }) async dispatch(@Param('id', ParseUUIDPipe) id: string) { return found(await this.db.dispatch.findUnique({ where: { id }, include: { ...ORDER, order: { select: { id: true, orderNo: true, toWarehouse: { select: { name: true } }, fromWarehouse: { select: { name: true } } } }, vehicle: true, driver: { select: { fullName: true, phone: true } }, route: true, dispatchItems: { include: { orderItem: { select: { description: true, unitPrice: true, gstRate: true } } } }, goodsReceipt: { include: { goodsReceiptItems: true } } } }), 'Dispatch'); }
  @Post('dispatches') @Route({ summary: 'Plan a dispatch with route, vehicle and driver', can: ['distribution.supply'], body: v.dispatch, returns: 'Dispatch' }) plan(@Input() b: In<typeof v.dispatch>) { return this.distribution.planDispatch(b); }
  @Post('dispatches/:id/start') @Route({ summary: 'Send the goods: issues stock against the challan', can: ['distribution.supply'], returns: 'Dispatch', status: 200 }) start(@Param('id', ParseUUIDPipe) id: string) { return this.distribution.startDispatch(id); }
  @Post('dispatches/:id/deliver') @Route({ summary: 'Record the hand-over at the buyer', can: ['distribution.supply'], body: v.dispatchDeliver, returns: 'Dispatch', status: 200 }) deliver(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.dispatchDeliver>) { return this.distribution.delivered(id, b); }
  @Post('dispatches/:id/cancel') @Route({ summary: 'Cancel a planned dispatch', can: ['distribution.supply'], returns: 'Dispatch', status: 200 }) cancelDispatch(@Param('id', ParseUUIDPipe) id: string) { return this.distribution.cancelDispatch(id); }
  @Get('goods-receipts') @Route({ summary: 'Goods receipts with shortages and damage', can: ['distribution.read', 'distribution.buy'], paged: true, returns: 'GoodsReceipt' }) receipts(@Filter() q: v.ListQuery) { return paginate(this.db.goodsReceipt, q, { search: ['receiptNo', 'dispatch.challanNo'], include: { dispatch: { select: { challanNo: true, order: { select: { id: true, orderNo: true } }, supplierTenant: PARTY } }, goodsReceiptItems: { include: { variant: { select: { name: true, product: { select: { name: true } } } } } } } }); }
  @Post('goods-receipts') @Route({ summary: 'Receive a dispatch into my warehouse; invoices the good quantity', can: ['distribution.buy'], body: v.goodsReceipt, returns: 'GoodsReceipt' }) receive(@Input() b: In<typeof v.goodsReceipt>) { return this.distribution.receive(b); }
}
@ApiTags('Distribution') @Controller('distribution/routes')
export class DistributionRoutesController {
  constructor(private readonly db: Db, private readonly audit: AuditService) {}
  @Get() @Route({ summary: 'Distribution routes', can: ['distribution.read', 'distribution.supply'], paged: true, returns: 'DistributionRoute' }) list(@Filter() q: v.ListQuery) { return paginate(this.db.distributionRoute, q, { search: ['name', 'code'], filters: ['active'], include: { distributionStops: { orderBy: { sequence: 'asc' } } } }); }
  private save(id: string | null, b: Partial<In<typeof v.route>>) {
    return inTx(this.db, async (tx) => {
      const { stops, ...data } = b;
      if (id) found(await tx.distributionRoute.findUnique({ where: { id } }), 'Route');
      const row = id ? await tx.distributionRoute.update({ where: { id }, data }) : await tx.distributionRoute.create({ data: { ...(data as any), tenantId: tenantId() } });
      if (stops) { await tx.distributionStop.deleteMany({ where: { routeId: row.id } }); await tx.distributionStop.createMany({ data: stops.map((s, i) => ({ ...s, tenantId: tenantId(), routeId: row.id, sequence: i + 1 })) }); }
      await this.audit.record(tx, 'DistributionRoute.save', 'DistributionRoute', row.id, { after: b });
      return tx.distributionRoute.findUnique({ where: { id: row.id }, include: { distributionStops: { orderBy: { sequence: 'asc' } } } });
    });
  }
  @Post() @Route({ summary: 'Create a route', can: ['distribution.supply'], body: v.route, returns: 'DistributionRoute' }) create(@Input() b: In<typeof v.route>) { return this.save(null, b); }
  @Patch(':id') @Route({ summary: 'Change a route and its stops', can: ['distribution.supply'], body: v.route.partial(), returns: 'DistributionRoute' }) update(@Param('id', ParseUUIDPipe) id: string, @Input() b: Partial<In<typeof v.route>>) { return this.save(id, b); }
}

// Procurement ----------------------------------------------------------------------------------------------------------
export const SuppliersController = crudController({ path: 'suppliers', tag: 'Procurement', model: 'Supplier', label: 'supplier', read: ['procurement.manage'], write: ['procurement.manage'], schema: v.supplier, list: { search: ['name', 'contactName', 'phone', 'gstin'], filters: ['active'], sort: ['name'] } });
@ApiTags('Procurement') @Controller('purchase-orders')
export class PurchaseOrdersController {
  constructor(private readonly db: Db, private readonly stock: StockService, private readonly production: ProductionService, private readonly audit: AuditService) {}
  private readonly shape = { supplier: { select: { id: true, name: true } }, warehouse: { select: { id: true, name: true } }, purchaseOrderItems: true } as const;
  @Get() @Route({ summary: 'Purchase orders', can: ['procurement.manage'], paged: true, returns: 'PurchaseOrder' }) list(@Filter() q: v.ListQuery) { return paginate(this.db.purchaseOrder, q, { search: ['orderNo', 'supplier.name'], filters: ['status', 'supplierId'], sort: ['total', 'expectedDate'], include: this.shape }); }
  @Get(':id') @Route({ summary: 'One purchase order', can: ['procurement.manage'], returns: 'PurchaseOrder' }) async one(@Param('id', ParseUUIDPipe) id: string) { return found(await this.db.purchaseOrder.findUnique({ where: { id }, include: this.shape }), 'Purchase order'); }
  @Post() @Route({ summary: 'Create a purchase order for goods or raw materials', can: ['procurement.manage'], body: v.purchaseOrder, returns: 'PurchaseOrder' })
  create(@Input() b: In<typeof v.purchaseOrder>) {
    return inTx(this.db, async (tx) => {
      found(await tx.supplier.findUnique({ where: { id: b.supplierId } }), 'Supplier');
      if (b.warehouseId) found(await tx.warehouse.findUnique({ where: { id: b.warehouseId } }), 'Warehouse');
      else if (b.items.some((i) => i.variantId)) throw badRequest('WAREHOUSE_REQUIRED', 'Choose the warehouse that receives the goods');
      const p = priceExclusive(b.items);
      const items = [];
      for (const [n, i] of b.items.entries()) {
        const variant = i.variantId ? found(await tx.productVariant.findUnique({ where: { id: i.variantId }, include: { product: true } }), 'Product') : null;
        const material = i.rawMaterialId ? found(await tx.rawMaterial.findUnique({ where: { id: i.rawMaterialId } }), 'Raw material') : null;
        items.push({ ...i, description: variant ? `${variant.product.name} - ${variant.name}` : material!.name, lineTotal: p.lines[n].total });
      }
      const row = await tx.purchaseOrder.create({ data: { tenantId: tenantId(), supplierId: b.supplierId, warehouseId: b.warehouseId, orderNo: docNo('PO'), expectedDate: optionalDay(b.expectedDate), subtotal: p.subtotal, taxTotal: p.tax, total: p.total, createdById: userId(), purchaseOrderItems: { create: items } }, include: this.shape });
      await this.audit.record(tx, 'PurchaseOrder.create', 'PurchaseOrder', row.id, { after: { total: p.total } });
      return row;
    });
  }
  private step(id: string, fn: (tx: Tx, po: Prisma.PurchaseOrderGetPayload<{ include: { purchaseOrderItems: true } }>) => Promise<PurchaseOrderStatus>, reason?: string) {
    return inTx(this.db, async (tx) => {
      await lock(tx, 'purchase_orders', id);
      const po = found(await tx.purchaseOrder.findUnique({ where: { id }, include: { purchaseOrderItems: true } }), 'Purchase order');
      const to = await fn(tx, po);
      assertTransition('purchaseOrder', po.status, to);
      await this.audit.record(tx, `PurchaseOrder.${to.toLowerCase()}`, 'PurchaseOrder', id, { before: { status: po.status }, after: { status: to, reason }, tenantId: po.tenantId });
      return tx.purchaseOrder.update({ where: { id }, data: { status: to }, include: this.shape });
    });
  }
  @Post(':id/send') @Route({ summary: 'Mark as sent to the supplier', can: ['procurement.manage'], returns: 'PurchaseOrder', status: 200 }) send(@Param('id', ParseUUIDPipe) id: string) { return this.step(id, async () => 'SENT'); }
  @Post(':id/cancel') @Route({ summary: 'Cancel a purchase order', can: ['procurement.manage'], body: v.reason, returns: 'PurchaseOrder', status: 200 }) cancel(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.reason>) { return this.step(id, async () => 'CANCELLED', b.reason); }
  @Post(':id/receipts') @Route({ summary: 'Receive goods against a purchase order, in full or in part', can: ['procurement.manage'], body: v.purchaseReceipt, returns: 'PurchaseOrder', status: 200 })
  receive(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.purchaseReceipt>) {
    return this.step(id, async (tx, po) => {
      if (!['SENT', 'PARTIALLY_RECEIVED'].includes(po.status)) throw conflict('NOT_SENT', 'Send the purchase order before you receive goods');
      const got = b.items.reduce((m, i) => m.set(i.itemId, (m.get(i.itemId) ?? 0) + i.quantity), new Map<string, number>());
      for (const [itemId, quantity] of [...got].sort()) {
        const i = found(po.purchaseOrderItems.find((x) => x.id === itemId), 'Order line');
        if (quantity > i.quantity - i.receivedQty) throw conflict('TOO_MUCH', `Only ${i.quantity - i.receivedQty} of ${i.description} are still expected`);
        await tx.purchaseOrderItem.update({ where: { id: itemId }, data: { receivedQty: { increment: quantity } } });
        if (i.rawMaterialId) await this.production.receiveMaterial(tx, i.rawMaterialId, quantity, i.unitPrice.toFixed(2));
        else await this.stock.move(tx, { tenantId: po.tenantId, warehouseId: po.warehouseId!, variantId: i.variantId!, type: 'RECEIPT', onHand: quantity, referenceType: 'PurchaseOrder', referenceId: id });
      }
      return po.purchaseOrderItems.every((i) => i.receivedQty + (got.get(i.id) ?? 0) === i.quantity) ? 'RECEIVED' : 'PARTIALLY_RECEIVED';
    });
  }
}
