import { Controller, Get, Injectable, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { assertTransition, fromMinor, toMinor } from '@aquaflow/shared';
import * as v from '@aquaflow/validation';
import { AuditService } from '../core/audit.service';
import { tenantId, userId } from '../core/auth.guard';
import { asSystem, ctx } from '../core/context';
import { docNo } from '../core/crypto';
import { Db, inTx, JarAllocation, lock, Tx } from '../core/db';
import { conflict, found } from '../core/errors';
import { Filter, In, Input, Route } from '../core/http';
import { paginate } from '../core/list';
import { LedgerService, WalletService } from './finance';
import { StockService } from './stock';

const VARIANT = { select: { id: true, name: true, sku: true, product: { select: { id: true, name: true, isReturnableJar: true } } } } as const;

@ApiTags('Inventory') @Controller('inventory')
export class InventoryController {
  constructor(private readonly db: Db, private readonly stock: StockService, private readonly audit: AuditService) {}
  private async own(tx: Tx, warehouseId: string, variantId: string): Promise<void> { found(await tx.warehouse.findFirst({ where: { id: warehouseId, active: true } }), 'Warehouse'); found(await tx.productVariant.findUnique({ where: { id: variantId } }), 'Product'); }
  @Get() @Route({ summary: 'Stock per warehouse and product', can: ['inventory.read'], paged: true, returns: 'Inventory' })
  async list(@Filter() q: v.ListQuery) {
    // The alert compares two columns, so the matching rows are found first. Only rows with an alert level are read.
    const low = (q as { filter_low?: string }).filter_low === 'true' ? (await this.db.inventory.findMany({ where: { reorderLevel: { gt: 0 } }, select: { id: true, onHand: true, reserved: true, reorderLevel: true } })).filter((r) => r.onHand - r.reserved <= r.reorderLevel).map((r) => r.id) : null;
    return paginate(this.db.inventory, q, { ...(low && { where: { id: { in: low } } }), search: ['variant.sku', 'variant.name', 'variant.product.name'], filters: ['warehouseId', 'variantId'], sort: ['onHand', 'reserved'], include: { variant: VARIANT, warehouse: { select: { id: true, name: true } } }, map: (r) => ({ ...r, available: r.onHand - r.reserved, low: r.reorderLevel > 0 && r.onHand - r.reserved <= r.reorderLevel }) });
  }
  @Get('transactions') @Route({ summary: 'Stock journal', can: ['inventory.read'], paged: true, returns: 'InventoryTransaction' }) journal(@Filter() q: v.ListQuery) { return paginate(this.db.inventoryTransaction, q, { search: ['variant.sku', 'variant.product.name', 'remarks'], filters: ['type', 'warehouseId', 'variantId', 'referenceId'], include: { variant: VARIANT, warehouse: { select: { name: true } } } }); }
  @Post('receipts') @Route({ summary: 'Receive goods', can: ['inventory.manage'], body: v.stockReceipt }) receive(@Input() b: In<typeof v.stockReceipt>) { return inTx(this.db, async (tx) => { await this.own(tx, b.warehouseId, b.variantId); return this.stock.move(tx, { tenantId: tenantId(), warehouseId: b.warehouseId, variantId: b.variantId, type: 'RECEIPT', onHand: b.quantity, remarks: b.remarks }); }); }
  @Post('adjustments') @Route({ summary: 'Correct stock to a counted quantity', can: ['inventory.manage'], body: v.stockAdjustment })
  adjust(@Input() b: In<typeof v.stockAdjustment>) {
    return inTx(this.db, async (tx) => {
      await this.own(tx, b.warehouseId, b.variantId);
      await this.stock.move(tx, { tenantId: tenantId(), warehouseId: b.warehouseId, variantId: b.variantId, type: 'ADJUSTMENT', remarks: 'Count started' }); // locks the row
      const now = await tx.inventory.findUniqueOrThrow({ where: { warehouseId_variantId: { warehouseId: b.warehouseId, variantId: b.variantId } } });
      const r = await this.stock.move(tx, { tenantId: tenantId(), warehouseId: b.warehouseId, variantId: b.variantId, type: 'ADJUSTMENT', onHand: b.countedQty - now.onHand, remarks: b.reason });
      await this.audit.record(tx, 'Inventory.adjust', 'Inventory', now.id, { before: { onHand: now.onHand }, after: b });
      return { ...r, difference: b.countedQty - now.onHand };
    });
  }
  @Post('damages') @Route({ summary: 'Write off damaged goods', can: ['inventory.manage'], body: v.stockDamage })
  damage(@Input() b: In<typeof v.stockDamage>) { return inTx(this.db, async (tx) => { await this.own(tx, b.warehouseId, b.variantId); const r = await this.stock.move(tx, { tenantId: tenantId(), warehouseId: b.warehouseId, variantId: b.variantId, type: 'DAMAGE', onHand: -b.quantity, damaged: b.quantity, remarks: b.reason }); await tx.damagedAsset.create({ data: { tenantId: tenantId(), variantId: b.variantId, quantity: b.quantity, reason: b.reason, reportedById: userId() } }); return r; }); }
  @Put('reorder-level') @Route({ summary: 'Set the low-stock alert level', can: ['inventory.manage'], body: v.reorderLevel }) reorder(@Input() b: In<typeof v.reorderLevel>) { return inTx(this.db, async (tx) => { await this.own(tx, b.warehouseId, b.variantId); const key = { warehouseId: b.warehouseId, variantId: b.variantId }; return tx.inventory.upsert({ where: { warehouseId_variantId: key }, create: { ...key, tenantId: tenantId(), reorderLevel: b.reorderLevel }, update: { reorderLevel: b.reorderLevel } }); }); }

  @Get('transfers') @Route({ summary: 'Stock transfers', can: ['inventory.read'], paged: true, returns: 'StockTransfer' }) transfers(@Filter() q: v.ListQuery) { return paginate(this.db.stockTransfer, q, { search: ['transferNo'], filters: ['status', 'fromWarehouseId', 'toWarehouseId'], include: { fromWarehouse: { select: { name: true } }, toWarehouse: { select: { name: true } }, stockTransferItems: { include: { variant: VARIANT } } } }); }
  @Post('transfers') @Route({ summary: 'Prepare a transfer between warehouses', can: ['inventory.manage'], body: v.stockTransfer, returns: 'StockTransfer' })
  createTransfer(@Input() b: In<typeof v.stockTransfer>) {
    return inTx(this.db, async (tx) => {
      const { items, ...data } = b;
      const lines = [...items.reduce((m, i) => m.set(i.variantId, (m.get(i.variantId) ?? 0) + i.quantity), new Map<string, number>())].map(([variantId, quantity]) => ({ variantId, quantity }));
      for (const l of lines) for (const w of [b.fromWarehouseId, b.toWarehouseId]) await this.own(tx, w, l.variantId);
      return tx.stockTransfer.create({ data: { ...data, tenantId: tenantId(), transferNo: docNo('TRF'), createdById: userId(), stockTransferItems: { create: lines } }, include: { stockTransferItems: true } });
    });
  }
  private step(id: string, to: 'IN_TRANSIT' | 'RECEIVED' | 'CANCELLED') {
    return inTx(this.db, async (tx) => {
      await lock(tx, 'stock_transfers', id);
      const t = found(await tx.stockTransfer.findUnique({ where: { id }, include: { stockTransferItems: true } }), 'Transfer');
      assertTransition('transfer', t.status, to);
      const base = { tenantId: t.tenantId, referenceType: 'StockTransfer', referenceId: id };
      if (to === 'IN_TRANSIT') await this.stock.moveAll(tx, t.stockTransferItems.map((i) => ({ ...base, warehouseId: t.fromWarehouseId, variantId: i.variantId, type: 'TRANSFER_OUT', onHand: -i.quantity })));
      if (to === 'RECEIVED') { await this.stock.moveAll(tx, t.stockTransferItems.map((i) => ({ ...base, warehouseId: t.toWarehouseId, variantId: i.variantId, type: 'TRANSFER_IN', onHand: i.quantity }))); for (const i of t.stockTransferItems) await tx.stockTransferItem.update({ where: { id: i.id }, data: { receivedQty: i.quantity } }); }
      await this.audit.record(tx, `StockTransfer.${to.toLowerCase()}`, 'StockTransfer', id, { before: { status: t.status }, after: { status: to }, tenantId: t.tenantId });
      return tx.stockTransfer.update({ where: { id }, data: { status: to, ...(to === 'IN_TRANSIT' && { shippedAt: new Date() }), ...(to === 'RECEIVED' && { receivedAt: new Date() }) } });
    });
  }
  @Post('transfers/:id/ship') @Route({ summary: 'Send a transfer', can: ['inventory.manage'], returns: 'StockTransfer', status: 200 }) ship(@Param('id', ParseUUIDPipe) id: string) { return this.step(id, 'IN_TRANSIT'); }
  @Post('transfers/:id/receive') @Route({ summary: 'Receive a transfer', can: ['inventory.manage'], returns: 'StockTransfer', status: 200 }) receiveTransfer(@Param('id', ParseUUIDPipe) id: string) { return this.step(id, 'RECEIVED'); }
  @Post('transfers/:id/cancel') @Route({ summary: 'Cancel a transfer that has not left', can: ['inventory.manage'], returns: 'StockTransfer', status: 200 }) cancelTransfer(@Param('id', ParseUUIDPipe) id: string) { return this.step(id, 'CANCELLED'); }
}

@Injectable()
export class JarService {
  constructor(private readonly db: Db, private readonly wallet: WalletService, private readonly ledger: LedgerService, private readonly audit: AuditService) {}
  private async account(tx: Tx, customer: string): Promise<JarAllocation> {
    const a = found(await tx.jarAllocation.findUnique({ where: { tenantId_customerId: { tenantId: tenantId(), customerId: customer } } }), 'Jar account');
    await lock(tx, 'jar_allocations', a.id);
    return tx.jarAllocation.findUniqueOrThrow({ where: { id: a.id } });
  }
  returned(b: In<typeof v.jarMovement>) {
    return inTx(this.db, async (tx) => {
      const a = await this.account(tx, b.customerId);
      if (b.quantity > a.outstanding) throw conflict('TOO_MANY_JARS', `This customer holds only ${a.outstanding} jars`);
      await tx.jarTransaction.create({ data: { tenantId: a.tenantId, allocationId: a.id, type: 'RETURN', quantity: b.quantity, remarks: b.remarks, createdById: userId() } });
      return tx.jarAllocation.update({ where: { id: a.id }, data: { returned: { increment: b.quantity }, outstanding: { decrement: b.quantity } } });
    });
  }
  /** A lost or broken jar is charged against the deposit, never above what is held. */
  lost(b: In<typeof v.jarLoss>) {
    return inTx(this.db, async (tx) => {
      const a = await this.account(tx, b.customerId);
      if (b.quantity > a.outstanding) throw conflict('TOO_MANY_JARS', `This customer holds only ${a.outstanding} jars`);
      if (toMinor(b.chargeAmount) > toMinor(a.depositHeld)) throw conflict('CHARGE_TOO_HIGH', `Only ₹${a.depositHeld.toFixed(2)} deposit is held`);
      await tx.jarTransaction.create({ data: { tenantId: a.tenantId, allocationId: a.id, type: b.type, quantity: b.quantity, remarks: b.remarks, createdById: userId() } });
      await tx.damagedAsset.create({ data: { tenantId: a.tenantId, customerId: b.customerId, quantity: b.quantity, reason: b.remarks ?? (b.type === 'LOST' ? 'Jar lost by customer' : 'Jar damaged by customer'), chargeAmount: b.chargeAmount, reportedById: userId() } });
      if (toMinor(b.chargeAmount) > 0) await tx.jarDeposit.create({ data: { tenantId: a.tenantId, customerId: b.customerId, allocationId: a.id, type: 'FORFEITED', amount: b.chargeAmount, createdById: userId() } });
      await this.audit.record(tx, 'Jar.loss', 'JarAllocation', a.id, { after: b });
      return tx.jarAllocation.update({ where: { id: a.id }, data: { lostOrDamaged: { increment: b.quantity }, outstanding: { decrement: b.quantity }, depositHeld: { decrement: b.chargeAmount } } });
    });
  }
  /** Deposit for jars that are still with the customer stays held. */
  async refundable(tx: Tx | Db, a: JarAllocation): Promise<string> {
    if (!a.outstanding) return a.depositHeld.toFixed(2);
    const top = await asSystem(async () => tx.product.aggregate({ where: { tenantId: a.tenantId, isReturnableJar: true, deletedAt: null }, _max: { jarDeposit: true } }));
    return fromMinor(Math.max(0, toMinor(a.depositHeld) - a.outstanding * toMinor(top._max.jarDeposit ?? 0)));
  }
  refund(b: In<typeof v.jarRefund>) {
    return inTx(this.db, async (tx) => {
      const a = await this.account(tx, b.customerId);
      const max = await this.refundable(tx, a);
      if (toMinor(b.amount) > toMinor(max)) throw conflict('DEPOSIT_NOT_FREE', `₹${max} can be refunded now. The rest covers ${a.outstanding} jars still with the customer.`);
      const row = await tx.jarDeposit.create({ data: { tenantId: a.tenantId, customerId: b.customerId, allocationId: a.id, type: 'REFUNDED', amount: b.amount, method: 'WALLET', createdById: userId() } });
      const vendor = found(await tx.vendor.findUnique({ where: { tenantId: a.tenantId } }), 'Vendor');
      await asSystem(async () => {
        await this.wallet.move(tx, b.customerId, 'CREDIT', b.amount, 'JarDeposit', row.id, 'Jar deposit refund');
        await this.ledger.post(tx, { ...(await this.ledger.vendorAccount(tx, vendor.id)), entryType: 'JAR_DEPOSIT', direction: 'DEBIT', amount: b.amount, referenceType: 'JarDeposit', referenceId: row.id, description: 'Jar deposit refunded' });
      });
      await this.audit.record(tx, 'Jar.refund', 'JarAllocation', a.id, { after: b });
      return tx.jarAllocation.update({ where: { id: a.id }, data: { depositHeld: { decrement: b.amount } } });
    });
  }
}
@ApiTags('Returnable jars') @Controller('jars')
export class JarsController {
  constructor(private readonly db: Db, private readonly jars: JarService, private readonly audit: AuditService) {}
  @Get() @Route({ summary: 'Jar balances: my customers, or my own', can: ['jars.read', 'orders.place'], paged: true, returns: 'JarAllocation' }) list(@Filter() q: v.ListQuery) { return paginate(this.db.jarAllocation, q, { search: ['customer.name', 'customer.phone'], sort: ['outstanding', 'depositHeld'], include: { customer: { select: { id: true, name: true, phone: true } }, tenant: { select: { name: true } } } }); }
  @Get('summary') @Route({ summary: 'Jar totals of my business', can: ['jars.read'] }) async summary() { const [a, assets] = await Promise.all([this.db.jarAllocation.aggregate({ _sum: { issued: true, returned: true, lostOrDamaged: true, outstanding: true, depositHeld: true } }), this.db.jarAsset.groupBy({ by: ['status'], _count: true })]); return { ...a._sum, assets: Object.fromEntries(assets.map((x) => [x.status, x._count])) }; }
  @Get('assets') @Route({ summary: 'Numbered jars', can: ['jars.read'], paged: true, returns: 'JarAsset' }) assets(@Filter() q: v.ListQuery) { return paginate(this.db.jarAsset, q, { search: ['code'], filters: ['status', 'warehouseId'] }); }
  @Post('assets') @Route({ summary: 'Register numbered jars', can: ['jars.manage'], body: v.jarAssets }) register(@Input() b: In<typeof v.jarAssets>) { return inTx(this.db, async (tx) => { if (b.warehouseId) found(await tx.warehouse.findUnique({ where: { id: b.warehouseId } }), 'Warehouse'); const r = await tx.jarAsset.createMany({ data: [...new Set(b.codes)].map((code) => ({ tenantId: tenantId(), code, warehouseId: b.warehouseId })), skipDuplicates: true }); await this.audit.record(tx, 'Jar.register', 'JarAsset', null, { after: { created: r.count } }); return { created: r.count, skipped: b.codes.length - r.count }; }); }
  @Get(':id') @Route({ summary: 'One jar account with its movements and deposits', can: ['jars.read', 'orders.place'], returns: 'JarAllocation' }) async one(@Param('id', ParseUUIDPipe) id: string) { const a = found(await this.db.jarAllocation.findUnique({ where: { id }, include: { customer: { select: { id: true, name: true } }, tenant: { select: { name: true } }, jarTransactions: { orderBy: { createdAt: 'desc' }, take: 100 }, jarDeposits: { orderBy: { createdAt: 'desc' }, take: 100 } } }), 'Jar account'); return { ...a, refundable: await this.jars.refundable(this.db, a), readOnly: ctx().mode === 'customer' }; }
  @Post('returns') @Route({ summary: 'Take back empty jars outside a delivery', can: ['jars.manage'], body: v.jarMovement, returns: 'JarAllocation' }) returned(@Input() b: In<typeof v.jarMovement>) { return this.jars.returned(b); }
  @Post('losses') @Route({ summary: 'Record lost or damaged jars', can: ['jars.manage'], body: v.jarLoss, returns: 'JarAllocation' }) lost(@Input() b: In<typeof v.jarLoss>) { return this.jars.lost(b); }
  @Post('deposit-refunds') @Route({ summary: 'Refund a deposit to the customer wallet', can: ['jars.manage'], body: v.jarRefund, returns: 'JarAllocation' }) refund(@Input() b: In<typeof v.jarRefund>) { return this.jars.refund(b); }
}
