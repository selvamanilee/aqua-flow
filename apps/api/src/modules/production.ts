import { Controller, Get, Injectable, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { addDays, assertTransition, evaluateInspection, fromMinor, isoDate, todayIn, toMinor, withinLimits } from '@aquaflow/shared';
import * as v from '@aquaflow/validation';
import { AuditService } from '../core/audit.service';
import { tenantId, userId } from '../core/auth.guard';
import { CacheService } from '../core/cache.service';
import { crudController, day } from '../core/crud';
import { docNo } from '../core/crypto';
import { Db, inTx, lock, Prisma, ProductionBatch, ProductionStatus, Tx } from '../core/db';
import { badRequest, conflict, found } from '../core/errors';
import { Filter, In, Input, Route } from '../core/http';
import { paginate } from '../core/list';
import { StockService } from './stock';

@Injectable()
export class ProductionService {
  constructor(private readonly db: Db, private readonly stock: StockService, private readonly audit: AuditService, private readonly cache: CacheService) {}
  private async batch(tx: Tx, id: string) { await lock(tx, 'production_batches', id); return found(await tx.productionBatch.findUnique({ where: { id }, include: { line: { include: { unit: true } }, variant: { include: { product: true } } } }), 'Batch'); }
  private async set(tx: Tx, b: ProductionBatch, to: ProductionStatus, data: Prisma.ProductionBatchUncheckedUpdateInput = {}): Promise<ProductionBatch> {
    assertTransition('production', b.status, to);
    await this.audit.record(tx, `ProductionBatch.${to.toLowerCase()}`, 'ProductionBatch', b.id, { before: { status: b.status }, after: { status: to, reason: data.statusReason }, tenantId: b.tenantId });
    return tx.productionBatch.update({ where: { id: b.id }, data: { ...data, status: to } });
  }
  plan(b: In<typeof v.productionBatch>) {
    return inTx(this.db, async (tx) => {
      const line = found(await tx.productionLine.findUnique({ where: { id: b.lineId }, include: { unit: true } }), 'Production line');
      if (!line.active || !line.unit.active) throw conflict('LINE_INACTIVE', 'This production line is not active');
      found(await tx.productVariant.findUnique({ where: { id: b.variantId } }), 'Product');
      const row = await tx.productionBatch.create({ data: { ...b, tenantId: tenantId(), createdById: userId() } });
      await this.audit.record(tx, 'ProductionBatch.plan', 'ProductionBatch', row.id, { after: b });
      return row;
    });
  }
  start(id: string) { return inTx(this.db, async (tx) => this.set(tx, await this.batch(tx, id), 'IN_PROGRESS', { startedAt: new Date() })); }
  cancel(id: string, reason: string) { return inTx(this.db, async (tx) => this.set(tx, await this.batch(tx, id), 'CANCELLED', { statusReason: reason })); }
  /** Consumes raw materials. The goods stay out of sellable stock until quality releases them. */
  complete(id: string, b: In<typeof v.productionComplete>) {
    return inTx(this.db, async (tx) => {
      const x = await this.batch(tx, id);
      const inputs = [...b.inputs].sort((p, q) => (p.rawMaterialId < q.rawMaterialId ? -1 : 1));
      for (const i of inputs) {
        await lock(tx, 'raw_materials', i.rawMaterialId);
        const m = found(await tx.rawMaterial.findUnique({ where: { id: i.rawMaterialId } }), 'Raw material');
        if (m.stockQty.lessThan(i.quantity)) throw conflict('MATERIAL_SHORT', `Only ${m.stockQty} ${m.uom} of ${m.name} are in stock`);
        await tx.rawMaterial.update({ where: { id: m.id }, data: { stockQty: { decrement: i.quantity } } });
        await tx.productionInput.create({ data: { tenantId: x.tenantId, batchId: id, rawMaterialId: m.id, quantity: i.quantity, unitCost: m.unitCost, lotNo: i.lotNo } });
      }
      await tx.productionOutput.create({ data: { tenantId: x.tenantId, batchId: id, warehouseId: x.line.unit.warehouseId, goodQty: b.goodQty, rejectedQty: b.rejectedQty } });
      if (b.rejectedQty) await tx.productionRejection.create({ data: { tenantId: x.tenantId, batchId: id, quantity: b.rejectedQty, reason: 'Rejected on the line', disposition: 'DESTROY', decidedById: userId() } });
      return this.set(tx, x, 'QC_PENDING', { goodQty: b.goodQty, rejectedQty: b.rejectedQty, completedAt: new Date() });
    });
  }
  /** The measured values decide: a batch is released only when every mandatory parameter was tested and all are within limits. */
  inspect(b: In<typeof v.inspection>) {
    return inTx(this.db, async (tx) => {
      const x = await this.batch(tx, b.batchId);
      if (!['QC_PENDING', 'QUARANTINED'].includes(x.status)) throw conflict('NOT_WAITING', 'This batch is not waiting for an inspection');
      const params = await tx.qualityParameter.findMany({ where: { tenantId: x.tenantId, active: true } });
      if (!params.some((p) => p.mandatory)) throw badRequest('NO_PARAMETERS', 'Define the mandatory quality parameters first');
      const byId = new Map(params.map((p) => [p.id, p]));
      const measured = [...new Map(b.measurements.map((m) => [m.parameterId, m])).values()].map((m) => ({ parameter: found(byId.get(m.parameterId), 'Quality parameter'), value: m.value }));
      const limits = params.map((p) => ({ code: p.code, mandatory: p.mandatory, minValue: p.minValue?.toString(), maxValue: p.maxValue?.toString() }));
      const r = evaluateInspection(limits, measured.map((m) => ({ code: m.parameter.code, value: m.value })));
      if (r.missing.length) throw badRequest('MEASUREMENTS_MISSING', `Measure these parameters too: ${r.missing.join(', ')}`);
      const inspection = await tx.qualityInspection.create({ data: { tenantId: x.tenantId, batchId: x.id, inspectionNo: docNo('QC'), result: r.passed ? 'PASSED' : 'FAILED', inspectorId: userId(), inspectedAt: new Date(), remarks: b.remarks, qualityMeasurements: { create: measured.map((m) => ({ parameterId: m.parameter.id, value: m.value, passed: withinLimits(limits.find((l) => l.code === m.parameter.code)!, m.value) })) } }, include: { qualityMeasurements: { include: { parameter: true } } } });
      if (r.passed) await this.release(tx, x, inspection.id);
      else if (x.status === 'QC_PENDING') await this.set(tx, x, 'QUARANTINED', { statusReason: `Out of limits: ${r.failures.join(', ')}` });
      else await tx.productionBatch.update({ where: { id: x.id }, data: { statusReason: `Out of limits: ${r.failures.join(', ')}` } });
      return { ...inspection, failures: r.failures };
    });
  }
  private async release(tx: Tx, x: Awaited<ReturnType<ProductionService['batch']>>, inspectionId: string): Promise<void> {
    const recalled = await tx.inventoryTransaction.findFirst({ where: { referenceType: 'ProductionBatch', referenceId: x.id, type: 'QUARANTINE' }, orderBy: { createdAt: 'desc' } });
    const made = x.completedAt ? isoDate(x.completedAt) : todayIn();
    await this.set(tx, x, 'RELEASED', { releasedAt: new Date(), statusReason: null });
    const quantity = recalled ? -recalled.quantity : x.goodQty; // after a recall only what was still here comes back
    if (quantity > 0) await this.stock.move(tx, { tenantId: x.tenantId, warehouseId: x.line.unit.warehouseId, variantId: x.variantId, type: 'PRODUCTION', onHand: quantity, referenceType: 'ProductionBatch', referenceId: x.id, remarks: x.batchNo });
    await tx.productBatch.upsert({ where: { tenantId_batchNo: { tenantId: x.tenantId, batchNo: x.batchNo } }, create: { tenantId: x.tenantId, variantId: x.variantId, productionBatchId: x.id, batchNo: x.batchNo, manufacturedAt: day(made), expiresAt: day(addDays(made, x.shelfLifeDays)), quantity: x.goodQty }, update: { status: 'AVAILABLE' } });
    const cert = await tx.qualityCertificate.create({ data: { tenantId: x.tenantId, batchId: x.id, inspectionId, certificateNo: docNo('COA'), issuedAt: new Date() } });
    await tx.productQualityDocument.create({ data: { tenantId: x.tenantId, productId: x.variant.productId, certificateId: cert.id, title: `Quality certificate ${cert.certificateNo}, batch ${x.batchNo}` } });
    await this.cache.invalidate(tx, 'products');
  }
  /** Takes a released batch back out of sale: the certificate is revoked and whatever is still in the plant is blocked. */
  recall(id: string, reason: string) {
    return inTx(this.db, async (tx) => {
      const x = await this.batch(tx, id);
      const after = await this.set(tx, x, 'QUARANTINED', { statusReason: reason });
      const row = await tx.inventory.findUnique({ where: { warehouseId_variantId: { warehouseId: x.line.unit.warehouseId, variantId: x.variantId } } });
      const blocked = Math.min(x.goodQty, (row?.onHand ?? 0) - (row?.reserved ?? 0));
      if (blocked > 0) await this.stock.move(tx, { tenantId: x.tenantId, warehouseId: x.line.unit.warehouseId, variantId: x.variantId, type: 'QUARANTINE', onHand: -blocked, referenceType: 'ProductionBatch', referenceId: id, remarks: reason });
      await tx.productBatch.updateMany({ where: { productionBatchId: id }, data: { status: 'RECALLED' } });
      await tx.qualityCertificate.updateMany({ where: { batchId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.productQualityDocument.updateMany({ where: { certificate: { batchId: id } }, data: { isPublic: false } });
      await this.cache.invalidate(tx, 'products');
      return { ...after, blocked, notRecovered: x.goodQty - blocked };
    });
  }
  reject(id: string, b: In<typeof v.batchReject>) {
    return inTx(this.db, async (tx) => {
      const x = await this.batch(tx, id);
      const recalled = await tx.inventoryTransaction.findFirst({ where: { referenceType: 'ProductionBatch', referenceId: id, type: 'QUARANTINE' }, orderBy: { createdAt: 'desc' } });
      const after = await this.set(tx, x, 'REJECTED', { statusReason: b.reason });
      await tx.productionRejection.create({ data: { tenantId: x.tenantId, batchId: id, quantity: recalled ? -recalled.quantity : x.goodQty, reason: b.reason, disposition: b.disposition, decidedById: userId() } });
      await tx.productBatch.updateMany({ where: { productionBatchId: id }, data: { status: 'RECALLED' } });
      return after;
    });
  }
  receive(id: string, b: In<typeof v.rawMaterialReceipt>) {
    return inTx(this.db, async (tx) => { const row = await this.receiveMaterial(tx, id, b.quantity, b.unitCost); await this.audit.record(tx, 'RawMaterial.receive', 'RawMaterial', id, { after: b, tenantId: row.tenantId }); return row; });
  }
  /** Keeps the moving average cost. */
  async receiveMaterial(tx: Tx, id: string, quantity: number, unitCost?: string) {
    await lock(tx, 'raw_materials', id);
    const m = found(await tx.rawMaterial.findUnique({ where: { id } }), 'Raw material');
    const have = Math.max(0, Number(m.stockQty)); const cost = toMinor(unitCost ?? m.unitCost);
    return tx.rawMaterial.update({ where: { id }, data: { stockQty: { increment: quantity }, unitCost: fromMinor(Math.round((have * toMinor(m.unitCost) + quantity * cost) / (have + quantity))) } });
  }
}

const READ = ['production.read', 'quality.read'] as const;
export const ProductionUnitsController = crudController({ path: 'production/units', tag: 'Production', model: 'ProductionUnit', label: 'production unit', read: [...READ], write: ['production.manage'], schema: v.productionUnit, list: { search: ['name', 'code'], filters: ['active'], include: { warehouse: { select: { name: true } }, productionLines: true } }, prepare: async (tx, i) => { if (i.warehouseId) found(await tx.warehouse.findUnique({ where: { id: i.warehouseId } }), 'Warehouse'); return i; } });
export const ProductionLinesController = crudController({ path: 'production/lines', tag: 'Production', model: 'ProductionLine', label: 'production line', read: [...READ], write: ['production.manage'], schema: v.productionLine, list: { search: ['name', 'code'], filters: ['active', 'unitId'], include: { unit: { select: { name: true } } } }, prepare: async (tx, i) => { if (i.unitId) found(await tx.productionUnit.findUnique({ where: { id: i.unitId } }), 'Production unit'); return i; } });
export const RawMaterialsController = crudController({ path: 'production/raw-materials', tag: 'Production', model: 'RawMaterial', label: 'raw material', read: [...READ, 'procurement.manage'], write: ['production.manage'], schema: v.rawMaterial, list: { search: ['name', 'code'], filters: ['active'], sort: ['name', 'stockQty'] } });
export const QualityParametersController = crudController({ path: 'quality/parameters', tag: 'Quality', model: 'QualityParameter', label: 'quality parameter', read: [...READ], write: ['quality.manage'], schema: v.qualityParameter, list: { search: ['name', 'code'], filters: ['active', 'kind', 'mandatory'], sort: ['name'] } });

const BATCH = { line: { select: { name: true, unit: { select: { name: true } } } }, variant: { select: { id: true, name: true, sku: true, product: { select: { name: true } } } } } as const;
@ApiTags('Production') @Controller('production')
export class ProductionController {
  constructor(private readonly db: Db, private readonly production: ProductionService) {}
  @Post('raw-materials/:id/receipts') @Route({ summary: 'Receive raw material', can: ['production.manage', 'procurement.manage'], body: v.rawMaterialReceipt, returns: 'RawMaterial' }) receive(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.rawMaterialReceipt>) { return this.production.receive(id, b); }
  @Get('batches') @Route({ summary: 'Production batches', can: [...READ], paged: true, returns: 'ProductionBatch' }) list(@Filter() q: v.ListQuery) { return paginate(this.db.productionBatch, q, { search: ['batchNo', 'variant.product.name'], filters: ['status', 'lineId', 'variantId'], sort: ['completedAt', 'plannedQty'], include: BATCH }); }
  @Post('batches') @Route({ summary: 'Plan a batch', can: ['production.manage'], body: v.productionBatch, returns: 'ProductionBatch' }) plan(@Input() b: In<typeof v.productionBatch>) { return this.production.plan(b); }
  @Get('batches/:id') @Route({ summary: 'One batch with full traceability: materials, tests, certificate and where the goods went', can: [...READ], returns: 'ProductionBatch' })
  async one(@Param('id', ParseUUIDPipe) id: string) {
    const b = found(await this.db.productionBatch.findUnique({ where: { id }, include: { ...BATCH, productionInputs: { include: { rawMaterial: { select: { name: true, uom: true } } } }, productionOutputs: true, qualityInspections: { orderBy: { inspectedAt: 'desc' }, include: { qualityMeasurements: { include: { parameter: true } } } }, qualityCertificates: true, productionRejections: true } }), 'Batch');
    const movements = await this.db.inventoryTransaction.findMany({ where: { referenceType: 'ProductionBatch', referenceId: id }, orderBy: { createdAt: 'asc' } });
    // Sales are not picked by lot, so exposure is reported as the deliveries of this product while the batch was on sale.
    const exposed = b.releasedAt ? await this.db.orderItem.findMany({ where: { variantId: b.variantId, vendorOrder: { tenantId: b.tenantId, status: 'DELIVERED', deliveredAt: { gte: b.releasedAt } } }, select: { quantity: true, vendorOrder: { select: { id: true, vendorOrderNo: true, deliveredAt: true } } }, orderBy: { createdAt: 'desc' }, take: 200 }) : [];
    return { ...b, movements, possiblyDelivered: exposed };
  }
  @Post('batches/:id/start') @Route({ summary: 'Start a batch', can: ['production.manage'], returns: 'ProductionBatch', status: 200 }) start(@Param('id', ParseUUIDPipe) id: string) { return this.production.start(id); }
  @Post('batches/:id/complete') @Route({ summary: 'Record output and materials used; sends the batch to quality', can: ['production.manage'], body: v.productionComplete, returns: 'ProductionBatch', status: 200 }) complete(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.productionComplete>) { return this.production.complete(id, b); }
  @Post('batches/:id/cancel') @Route({ summary: 'Cancel a planned batch', can: ['production.manage'], body: v.reason, returns: 'ProductionBatch', status: 200 }) cancel(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.reason>) { return this.production.cancel(id, b.reason); }
}
@ApiTags('Quality') @Controller('quality')
export class QualityController {
  constructor(private readonly db: Db, private readonly production: ProductionService) {}
  @Get('inspections') @Route({ summary: 'Inspections', can: [...READ], paged: true, returns: 'QualityInspection' }) list(@Filter() q: v.ListQuery) { return paginate(this.db.qualityInspection, q, { search: ['inspectionNo', 'batch.batchNo'], filters: ['result', 'batchId'], sort: ['inspectedAt'], include: { batch: { select: { batchNo: true, status: true, variant: { select: { name: true, product: { select: { name: true } } } } } }, qualityMeasurements: { include: { parameter: { select: { code: true, name: true, unit: true } } } } } }); }
  @Post('inspections') @Route({ summary: 'Record an inspection; the result releases or quarantines the batch', can: ['quality.manage'], body: v.inspection, returns: 'QualityInspection' }) inspect(@Input() b: In<typeof v.inspection>) { return this.production.inspect(b); }
  @Get('certificates') @Route({ summary: 'Quality certificates', can: [...READ], paged: true, returns: 'QualityCertificate' }) certificates(@Filter() q: v.ListQuery) { return paginate(this.db.qualityCertificate, q, { search: ['certificateNo', 'batch.batchNo'], sort: ['issuedAt'], include: { batch: { select: { batchNo: true, variant: { select: { name: true, product: { select: { name: true } } } } } }, inspection: { include: { qualityMeasurements: { include: { parameter: { select: { name: true, unit: true } } } } } } } }); }
  @Post('batches/:id/recall') @Route({ summary: 'Recall a released batch', can: ['quality.manage'], body: v.reason, returns: 'ProductionBatch', status: 200 }) recall(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.reason>) { return this.production.recall(id, b.reason); }
  @Post('batches/:id/reject') @Route({ summary: 'Reject a quarantined batch for good', can: ['quality.manage'], body: v.batchReject, returns: 'ProductionBatch', status: 200 }) reject(@Param('id', ParseUUIDPipe) id: string, @Input() b: In<typeof v.batchReject>) { return this.production.reject(id, b); }
}
