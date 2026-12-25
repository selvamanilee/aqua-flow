import { z } from 'zod';
import { SERVICE_TYPES, TIME_SLOTS } from '@aquaflow/types';
import { bankAccount } from './identity';
import { count, dateRange, isoDay, latitude, listQuery, longitude, money, optionalText, phone, positiveMoney, postalCode, quantity, rate, text, uuid } from './common';

const slot = z.enum(TIME_SLOTS);
const decimal = z.coerce.number().min(0).max(1_000_000);

// RO services -----------------------------------------------------------------------------
export const serviceCategory = z.object({ name: text(100), slug: z.string().regex(/^[a-z0-9-]{2,60}$/), serviceType: z.enum(SERVICE_TYPES), description: optionalText(500), icon: optionalText(60), sortOrder: count.default(0), active: z.boolean().default(true) });
export const serviceProduct = z.object({ categoryId: uuid, name: text(160), description: optionalText(3000), serviceType: z.enum(SERVICE_TYPES), visitCharge: money.default('0'), basePrice: money, gstRate: rate.default('18'), durationMins: count.max(1440).default(60), warrantyDays: count.max(3650).default(30), technicianShare: rate.default('40'), active: z.boolean().default(true) });
export const serviceQuery = listQuery.extend({ postalCode: postalCode.optional(), serviceType: z.enum(SERVICE_TYPES).optional(), category: z.string().max(60).optional() });
export const serviceBooking = z.object({ serviceProductId: uuid, addressId: uuid, scheduledDate: isoDay, slot, notes: optionalText(1000), assetDetails: z.object({ brand: optionalText(80), model: optionalText(80), ageYears: count.max(50).optional() }).default({}), warrantyId: uuid.optional() });
export const reschedule = z.object({ scheduledDate: isoDay, slot });
export const serviceAssignment = z.object({ ticketId: uuid, technicianId: uuid, scheduledDate: isoDay.optional(), slot: slot.optional() });
/** `id` lets an offline device name the record it will refer to in its next requests. */
export const visitStart = z.object({ id: uuid.optional(), assignmentId: uuid, latitude: latitude.optional(), longitude: longitude.optional() });
export const diagnosis = z.object({ inputTds: decimal.optional(), outputTds: decimal.optional(), ph: z.coerce.number().min(0).max(14).optional(), pressurePsi: decimal.optional(), findings: text(3000), recommendation: text(3000) });
export const quoteItem = z.object({ kind: z.enum(['LABOUR', 'PART', 'OTHER']), variantId: uuid.optional(), description: text(200), quantity: quantity.max(1000), unitPrice: money, gstRate: rate.default('18') }).refine((v) => v.kind !== 'PART' || v.variantId, { path: ['variantId'], message: 'Choose the part' });
export const quotation = z.object({ ticketId: uuid, items: z.array(quoteItem).min(1, 'Add at least one line').max(50), validDays: quantity.max(90).default(7) });
export const quotationDecision = z.object({ decision: z.enum(['APPROVED', 'REJECTED']), note: optionalText(500) });
export const workOrderStart = z.object({ id: uuid.optional(), ticketId: uuid });
export const partUsage = z.object({ variantId: uuid, quantity: quantity.max(1000), warehouseId: uuid.optional(), serialNo: optionalText(80) });
export const servicePhoto = z.object({ fileId: uuid, kind: z.enum(['BEFORE', 'AFTER', 'PART', 'SITE']), caption: optionalText(200) });
export const workOrderComplete = z.object({ otp: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code from the customer'), signedByName: text(120), completionNotes: text(2000), paymentCollected: z.boolean().default(false) });
export const visitClose = z.object({ paymentCollected: z.boolean().default(false) });
export const warrantyVoid = z.object({ reason: text(500) });
export const serviceFeedback = z.object({ rating: z.coerce.number().int().min(1).max(5), comments: optionalText(1000) });
export const technician = z.object({
  fullName: text(120), phone, email: z.email().optional(), skills: z.array(z.object({ serviceType: z.enum(SERVICE_TYPES), level: z.coerce.number().int().min(1).max(5).default(1) })).min(1, 'Choose at least one skill'), serviceAreas: z.array(postalCode).min(1, 'Add at least one PIN code').max(200),
  idDocType: optionalText(40), idDocNumber: optionalText(60), idFileId: uuid.optional(), createLogin: z.boolean().default(true),
});
export const technicianUpdate = technician.omit({ createLogin: true, email: true }).partial();
export const verification = z.object({ status: z.enum(['VERIFIED', 'REJECTED', 'SUSPENDED']), reason: optionalText(500) }).refine((v) => v.status === 'VERIFIED' || v.reason, { path: ['reason'], message: 'Give a reason' });
export const payeeBank = bankAccount.omit({ bankName: true });
export const availability = z.object({ date: isoDay, slots: z.array(slot).min(1), available: z.boolean(), reason: optionalText(200) });
export const amcPlan = z.object({ serviceProductId: uuid, name: text(160), description: optionalText(2000), price: positiveMoney, gstRate: rate.default('18'), durationMonths: quantity.max(120).default(12), visits: quantity.max(60).default(4), coversParts: z.boolean().default(false), active: z.boolean().default(true) });
export const amcContract = z.object({ planId: uuid, addressId: uuid, startDate: isoDay, preferredSlot: slot, assets: z.array(z.object({ brand: text(80), model: text(80), serialNo: optionalText(80), installedAt: isoDay.optional(), location: optionalText(120) })).min(1, 'Register at least one purifier').max(50) });
export const amcRenew = z.object({ planId: uuid.optional() });

// Production and quality -----------------------------------------------------------------------
export const productionUnit = z.object({ warehouseId: uuid, name: text(120), code: text(20).toUpperCase(), licenceNo: optionalText(80), capacityLpd: count.optional(), active: z.boolean().default(true) });
export const productionLine = z.object({ unitId: uuid, name: text(120), code: text(20).toUpperCase(), capacityPerHour: count.optional(), active: z.boolean().default(true) });
export const rawMaterial = z.object({ name: text(120), code: text(30).toUpperCase(), uom: text(20), reorderLevel: decimal.default(0), unitCost: money.default('0'), active: z.boolean().default(true) });
export const rawMaterialReceipt = z.object({ quantity: decimal.refine((v) => v > 0, 'Enter a quantity'), unitCost: money.optional() });
export const productionBatch = z.object({ lineId: uuid, variantId: uuid, batchNo: text(40).toUpperCase(), plannedQty: quantity, sourceWater: optionalText(120), shelfLifeDays: quantity.max(3650).default(180) });
export const productionComplete = z.object({ goodQty: count, rejectedQty: count.default(0), inputs: z.array(z.object({ rawMaterialId: uuid, quantity: decimal.refine((v) => v > 0, 'Enter a quantity'), lotNo: optionalText(60) })).min(1, 'Record the materials used').max(50) }).refine((v) => v.goodQty + v.rejectedQty > 0, { path: ['goodQty'], message: 'Enter the produced quantity' });
export const qualityParameter = z.object({ code: text(30).toUpperCase(), name: text(120), unit: optionalText(20), kind: z.enum(['PHYSICAL', 'CHEMICAL', 'MICROBIOLOGICAL']), minValue: decimal.nullable().optional(), maxValue: decimal.nullable().optional(), mandatory: z.boolean().default(true), active: z.boolean().default(true) })
  .refine((v) => v.minValue === null || v.minValue === undefined || v.maxValue === null || v.maxValue === undefined || v.minValue <= v.maxValue, { path: ['maxValue'], message: 'The maximum must not be below the minimum' });
export const inspection = z.object({ batchId: uuid, measurements: z.array(z.object({ parameterId: uuid, value: decimal })).min(1, 'Record at least one measurement').max(100), remarks: optionalText(2000) });
export const batchReject = z.object({ reason: text(500), disposition: z.enum(['DESTROY', 'REPROCESS', 'RETURN']) });

// Inventory and jars -----------------------------------------------------------------------------
export const stockReceipt = z.object({ warehouseId: uuid, variantId: uuid, quantity, remarks: optionalText(300) });
export const stockAdjustment = z.object({ warehouseId: uuid, variantId: uuid, countedQty: count, reason: text(300) });
export const stockDamage = z.object({ warehouseId: uuid, variantId: uuid, quantity, reason: text(300) });
export const reorderLevel = z.object({ warehouseId: uuid, variantId: uuid, reorderLevel: count });
export const stockTransfer = z.object({ fromWarehouseId: uuid, toWarehouseId: uuid, remarks: optionalText(300), items: z.array(z.object({ variantId: uuid, quantity })).min(1, 'Add at least one item').max(100) }).refine((v) => v.fromWarehouseId !== v.toWarehouseId, { path: ['toWarehouseId'], message: 'Choose a different warehouse' });
export const jarAssets = z.object({ codes: z.array(text(40).toUpperCase()).min(1).max(500), warehouseId: uuid.optional() });
export const jarMovement = z.object({ customerId: uuid, quantity: quantity.max(1000), remarks: optionalText(300) });
export const jarLoss = jarMovement.extend({ type: z.enum(['DAMAGE', 'LOST']), chargeAmount: money.default('0') });
export const jarRefund = z.object({ customerId: uuid, amount: positiveMoney });

// Distribution and procurement ----------------------------------------------------------------------
export const sideQuery = listQuery.extend({ side: z.enum(['buy', 'supply']).optional() });
export const relationship = z.object({ supplierTenantId: uuid });
export const relationshipTerms = z.object({ status: z.enum(['ACTIVE', 'SUSPENDED', 'TERMINATED']), creditLimit: money, paymentTermsDays: count.max(180), discountPct: rate });
export const distributionOrder = z.object({ relationshipId: uuid, toWarehouseId: uuid, requestedDate: isoDay.optional(), remarks: optionalText(500), items: z.array(z.object({ variantId: uuid, quantity })).min(1, 'Add at least one item').max(100) });
export const distributionApproval = z.object({ fromWarehouseId: uuid });
export const dispatch = z.object({ orderId: uuid, plannedDate: isoDay, routeId: uuid.optional(), vehicleId: uuid.optional(), driverId: uuid.optional(), items: z.array(z.object({ orderItemId: uuid, quantity })).min(1).max(100) });
export const dispatchDeliver = z.object({ receivedByName: text(120) });
export const goodsReceipt = z.object({ dispatchId: uuid, remarks: optionalText(500), items: z.array(z.object({ dispatchItemId: uuid, receivedQty: count, damagedQty: count.default(0) })).min(1).max(100) });
export const route = z.object({ name: text(120), code: text(20).toUpperCase(), postalCodes: z.array(postalCode).max(200).default([]), active: z.boolean().default(true), stops: z.array(z.object({ name: text(120), postalCode: postalCode.optional(), buyerTenantId: uuid.optional() })).max(100).default([]) });
export const supplier = z.object({ name: text(160), contactName: optionalText(120), phone: phone.optional(), email: z.email().optional(), gstin: optionalText(15), paymentTermsDays: count.max(365).default(30), active: z.boolean().default(true) });
export const purchaseOrder = z.object({ supplierId: uuid, warehouseId: uuid.optional(), expectedDate: isoDay.optional(), items: z.array(z.object({ variantId: uuid.optional(), rawMaterialId: uuid.optional(), quantity, unitPrice: money, gstRate: rate.default('18') }).refine((v) => !!v.variantId !== !!v.rawMaterialId, { path: ['variantId'], message: 'Choose a product or a raw material' })).min(1, 'Add at least one item').max(100) });
export const purchaseReceipt = z.object({ items: z.array(z.object({ itemId: uuid, quantity })).min(1).max(100) });

// Deliveries and fleet --------------------------------------------------------------------------------
export const vehicle = z.object({ registrationNo: text(20).toUpperCase(), type: text(40), capacityKg: count.optional(), capacityJars: count.optional(), insuranceExpiry: isoDay.optional(), status: z.enum(['AVAILABLE', 'IN_USE', 'MAINTENANCE', 'RETIRED']).default('AVAILABLE') });
export const deliveryPartner = z.object({ kind: z.enum(['PARTNER', 'DRIVER']).default('PARTNER'), fullName: text(120), phone, email: z.email().optional(), licenceNo: optionalText(40), vehicleId: uuid.optional(), feePerDelivery: money.default('30'), createLogin: z.boolean().default(true) });
export const deliveryPartnerUpdate = deliveryPartner.omit({ createLogin: true, email: true }).partial();
export const deliveryAssignment = z.object({ vendorOrderId: uuid, partnerId: uuid, vehicleId: uuid.optional(), scheduledDate: isoDay, slot: slot.optional(), sequence: count.default(0) });
export const tracking = z.object({ points: z.array(z.object({ latitude, longitude, recordedAt: z.iso.datetime() })).min(1).max(200) });
export const deliveryComplete = z.object({ otp: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code from the customer'), receivedBy: text(120), codCollected: money.default('0'), jarsCollected: count.max(1000).default(0), photoFileId: uuid.optional() });
export const deliveryFail = z.object({ reason: text(300), photoFileId: uuid.optional() });
export const deliveryReturn = z.object({ restock: z.boolean().default(true), remarks: optionalText(300) });

// Finance ------------------------------------------------------------------------------------------------
export const commissionRule = z.object({ name: text(120), businessType: z.enum(['MANUFACTURER', 'WATER_COMPANY', 'DISTRIBUTOR', 'WHOLESALER', 'RETAILER', 'SMALL_SELLER', 'RO_SERVICE_PROVIDER']).nullable().optional(), rate, active: z.boolean().default(true) });
export const settlementRun = z.object({ beneficiaryType: z.enum(['VENDOR', 'SELLER', 'TECHNICIAN', 'DELIVERY_PARTNER']), upTo: isoDay.optional(), beneficiaryIds: z.array(uuid).max(500).optional() });
export const payoutDecision = z.object({ decision: z.enum(['APPROVED', 'REJECTED', 'HELD', 'RELEASED']), remarks: optionalText(500) }).refine((v) => ['APPROVED', 'RELEASED'].includes(v.decision) || v.remarks, { path: ['remarks'], message: 'Give a reason' });
export const sellerSettings = z.object({ payoutSchedule: z.enum(['DAILY', 'WEEKLY', 'FORTNIGHTLY', 'MONTHLY', 'MANUAL']).optional(), minPayout: money.optional(), onHold: z.boolean().optional(), holdReason: optionalText(300) });
export const expense = z.object({ category: text(80), payee: text(160), amount: positiveMoney, taxAmount: money.default('0'), expenseDate: isoDay, description: optionalText(500), branchId: uuid.optional(), fileId: uuid.optional() });
export const creditNote = z.object({ invoiceId: uuid, amount: positiveMoney, reason: text(500) });
export const invoicePayment = z.object({ amount: positiveMoney, method: z.enum(['CASH', 'BANK_TRANSFER', 'UPI', 'CHEQUE']), reference: text(120) });
export const ledgerAdjustment = z.object({ beneficiaryType: z.enum(['VENDOR', 'SELLER', 'TECHNICIAN', 'DELIVERY_PARTNER']), beneficiaryId: uuid, direction: z.enum(['CREDIT', 'DEBIT']), amount: positiveMoney, reason: text(300) });

// Governance ------------------------------------------------------------------------------------------------
export const supportTicket = z.object({ subject: text(160), category: z.enum(['ORDER', 'DELIVERY', 'PAYMENT', 'SERVICE', 'ACCOUNT', 'OTHER']), priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']).default('NORMAL'), message: text(4000), orderId: uuid.optional(), bookingId: uuid.optional() });
export const supportMessage = z.object({ body: text(4000), internal: z.boolean().default(false) });
export const supportUpdate = z.object({ status: z.enum(['IN_PROGRESS', 'WAITING_CUSTOMER', 'RESOLVED', 'CLOSED']).optional(), priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']).optional(), assigneeId: uuid.nullable().optional() });
export const dispute = z.object({ vendorOrderId: uuid, reason: z.enum(['NOT_RECEIVED', 'DAMAGED', 'WRONG_ITEM', 'QUALITY', 'OVERCHARGED', 'OTHER']), description: text(3000), claimedAmount: positiveMoney });
export const disputeEvidence = z.object({ note: text(1000), fileId: uuid.optional() });
export const disputeResolution = z.object({ outcome: z.enum(['REFUND', 'NO_ACTION']), refundAmount: positiveMoney.optional(), resolution: text(2000) }).refine((v) => v.outcome === 'NO_ACTION' || v.refundAmount, { path: ['refundAmount'], message: 'Enter the refund amount' });
export const notificationTemplate = z.object({ code: text(80), channel: z.enum(['IN_APP', 'EMAIL', 'SMS', 'WHATSAPP']), subject: text(200), body: text(4000), active: z.boolean().default(true) });
export const reportQuery = dateRange.extend({ group: z.enum(['day', 'month', 'product', 'vendor']).default('day'), format: z.enum(['json', 'csv']).default('json') });
export const featureFlag = z.object({ key: z.string().regex(/^[a-z0-9_.-]{3,60}$/), enabled: z.boolean(), description: optionalText(300) });
export const integrationConfig = z.object({ kind: z.enum(['PAYMENT', 'PAYOUT', 'EMAIL', 'SMS', 'WHATSAPP', 'STORAGE', 'MAPS']), provider: text(60), settings: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}), secretRef: optionalText(200), active: z.boolean().default(false) });
