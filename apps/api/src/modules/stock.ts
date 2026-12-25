import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ctx } from '../core/context';
import { InventoryTxnType, Tx } from '../core/db';
import { conflict } from '../core/errors';
import { NotificationService } from './notifications';

export interface StockMove { tenantId: string; warehouseId: string; variantId: string; type: InventoryTxnType; onHand?: number; reserved?: number; damaged?: number; referenceType?: string; referenceId?: string; remarks?: string }

/** The only code that changes stock. Every change is row-locked, journalled and mirrored to the marketplace availability. */
@Injectable()
export class StockService {
  constructor(private readonly notify: NotificationService) {}

  async move(tx: Tx, m: StockMove): Promise<{ onHand: number; reserved: number }> {
    await tx.$executeRaw`INSERT INTO inventory (id, tenant_id, warehouse_id, variant_id, created_at, updated_at) VALUES (${randomUUID()}::uuid, ${m.tenantId}::uuid, ${m.warehouseId}::uuid, ${m.variantId}::uuid, now(), now()) ON CONFLICT (warehouse_id, variant_id) DO NOTHING`;
    const [row] = await tx.$queryRaw<{ id: string; tenant_id: string; on_hand: number; reserved: number; reorder_level: number }[]>`SELECT id, tenant_id, on_hand, reserved, reorder_level FROM inventory WHERE warehouse_id = ${m.warehouseId}::uuid AND variant_id = ${m.variantId}::uuid FOR UPDATE`;
    if (row.tenant_id !== m.tenantId) throw conflict('WAREHOUSE_MISMATCH', 'This warehouse belongs to another business');
    const onHand = row.on_hand + (m.onHand ?? 0);
    const reserved = row.reserved + (m.reserved ?? 0);
    if (onHand < 0 || reserved < 0 || reserved > onHand) throw conflict('OUT_OF_STOCK', 'There is not enough stock for this', { variantId: m.variantId, warehouseId: m.warehouseId, available: row.on_hand - row.reserved });
    await tx.inventory.update({ where: { id: row.id }, data: { onHand, reserved, ...(m.damaged && { damaged: { increment: m.damaged } }) } });
    await tx.inventoryTransaction.create({ data: { tenantId: m.tenantId, warehouseId: m.warehouseId, variantId: m.variantId, type: m.type, quantity: m.onHand ?? m.reserved ?? 0, onHandAfter: onHand, reservedAfter: reserved, referenceType: m.referenceType, referenceId: m.referenceId, remarks: m.remarks, createdById: ctx().userId } });
    await tx.$executeRaw`
      INSERT INTO product_inventory (id, tenant_id, variant_id, available, created_at, updated_at)
      SELECT ${randomUUID()}::uuid, ${m.tenantId}::uuid, ${m.variantId}::uuid, coalesce(sum(i.on_hand - i.reserved), 0), now(), now() FROM inventory i JOIN warehouses w ON w.id = i.warehouse_id AND w.active WHERE i.variant_id = ${m.variantId}::uuid
      ON CONFLICT (variant_id) DO UPDATE SET available = excluded.available, updated_at = now()`;
    const before = row.on_hand - row.reserved;
    if (row.reorder_level > 0 && before > row.reorder_level && onHand - reserved <= row.reorder_level) {
      const [variant, warehouse] = await Promise.all([tx.productVariant.findUnique({ where: { id: m.variantId }, include: { product: true } }), tx.warehouse.findUnique({ where: { id: m.warehouseId } })]);
      await this.notify.notifyTenant(tx, m.tenantId, 'inventory.manage', 'stock.low', { product: `${variant?.product.name} ${variant?.name}`, warehouse: warehouse?.name, quantity: onHand - reserved }, '/inventory');
    }
    return { onHand, reserved };
  }
  /** Moves several lines in a fixed order so that concurrent orders cannot deadlock. */
  async moveAll(tx: Tx, moves: StockMove[]): Promise<void> {
    const key = (m: StockMove) => m.variantId + m.warehouseId;
    for (const m of [...moves].sort((a, b) => (key(a) < key(b) ? -1 : 1))) await this.move(tx, m);
  }
  reserve(tx: Tx, base: Pick<StockMove, 'tenantId' | 'warehouseId' | 'referenceType' | 'referenceId'>, lines: { variantId: string; quantity: number }[]) { return this.moveAll(tx, lines.map((l) => ({ ...base, variantId: l.variantId, type: 'RESERVE', reserved: l.quantity }))); }
  release(tx: Tx, base: Pick<StockMove, 'tenantId' | 'warehouseId' | 'referenceType' | 'referenceId'>, lines: { variantId: string; quantity: number }[]) { return this.moveAll(tx, lines.map((l) => ({ ...base, variantId: l.variantId, type: 'RELEASE', reserved: -l.quantity }))); }
  issueReserved(tx: Tx, base: Pick<StockMove, 'tenantId' | 'warehouseId' | 'referenceType' | 'referenceId'>, lines: { variantId: string; quantity: number }[]) { return this.moveAll(tx, lines.map((l) => ({ ...base, variantId: l.variantId, type: 'ISSUE', onHand: -l.quantity, reserved: -l.quantity }))); }
}
