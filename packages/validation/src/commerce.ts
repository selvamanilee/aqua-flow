import { z } from 'zod';
import { PAYMENT_METHODS, PRODUCT_TYPES, SUBSCRIPTION_FREQUENCIES, TIME_SLOTS } from '@aquaflow/types';
import { count, isoDay, listQuery, money, optionalText, positiveMoney, postalCode, quantity, rate, text, uuid } from './common';

export const category = z.object({ name: text(100), slug: z.string().regex(/^[a-z0-9-]{2,60}$/, 'Use lowercase letters, numbers and hyphens'), kind: z.enum(['WATER', 'PURIFIER', 'SPARE_PART', 'ACCESSORY']), parentId: uuid.nullable().optional(), description: optionalText(500), icon: optionalText(60), sortOrder: count.default(0), active: z.boolean().default(true) });
export const priceTier = z.object({ priceType: z.enum(['RETAIL', 'WHOLESALE']), minQty: quantity.default(1), price: positiveMoney, validFrom: isoDay.nullable().optional(), validTo: isoDay.nullable().optional() });
export const variant = z.object({ sku: text(60).toUpperCase(), barcode: z.string().trim().max(40).optional(), name: text(120), volumeMl: count.optional(), packSize: quantity.default(1), mrp: positiveMoney, prices: z.array(priceTier).min(1, 'Add at least one price').max(20) })
  .refine((v) => v.prices.every((p) => Number(p.price) <= Number(v.mrp)), { path: ['prices'], message: 'A price cannot be higher than the MRP' })
  .refine((v) => v.prices.some((p) => p.priceType === 'RETAIL' && p.minQty === 1), { path: ['prices'], message: 'Add a retail price for a quantity of 1' });
export const product = z.object({
  categoryId: uuid, name: text(160), description: optionalText(5000), brand: optionalText(80), productType: z.enum(PRODUCT_TYPES), hsnCode: z.string().regex(/^\d{4,8}$/, 'Enter a 4 to 8 digit HSN code').optional(), gstRate: rate.default('18'),
  isReturnableJar: z.boolean().default(false), jarDeposit: money.default('0'), attributes: z.record(z.string(), z.string()).default({}),
});
export const productCreate = product.extend({ variants: z.array(variant).min(1, 'Add at least one variant').max(50) });
export const prices = z.object({ prices: z.array(priceTier).min(1).max(20) });
export const productImage = z.object({ fileId: uuid.optional(), url: z.url().optional(), altText: text(200), sortOrder: count.default(0) }).refine((v) => v.fileId || v.url, { path: ['fileId'], message: 'Choose an image' });
export const productModeration = z.object({ decision: z.enum(['ACTIVE', 'REJECTED']), reason: optionalText(500) }).refine((v) => v.decision === 'ACTIVE' || v.reason, { path: ['reason'], message: 'Explain why the product was rejected' });
export const productStatus = z.object({ status: z.enum(['ACTIVE', 'INACTIVE']) });
export const productReview = z.object({ orderItemId: uuid, rating: z.coerce.number().int().min(1).max(5), title: optionalText(120), body: optionalText(2000) });
export const reviewStatus = z.object({ status: z.enum(['PUBLISHED', 'HIDDEN']) });
export const catalogueQuery = listQuery.extend({
  category: z.string().max(60).optional(), productType: z.enum(PRODUCT_TYPES).optional(), vendor: z.string().max(80).optional(), postalCode: postalCode.optional(), minPrice: money.optional(), maxPrice: money.optional(),
  inStock: z.enum(['true', 'false']).optional(), order: z.enum(['relevance', 'price_asc', 'price_desc', 'rating', 'newest']).default('relevance'),
});
const window = { startsAt: z.iso.datetime(), endsAt: z.iso.datetime() };
export const promotion = z.object({ name: text(120), description: optionalText(500), ...window, active: z.boolean().default(true) }).refine((v) => v.endsAt > v.startsAt, { path: ['endsAt'], message: 'The end must be after the start' });
export const coupon = z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{3,20}$/, 'Use 3 to 20 letters and numbers'), type: z.enum(['PERCENT', 'FLAT']), value: positiveMoney, maxDiscount: positiveMoney.nullable().optional(), minOrder: money.default('0'), usageLimit: quantity.nullable().optional(), perCustomerLimit: quantity.default(1), promotionId: uuid.nullable().optional(), ...window, active: z.boolean().default(true) })
  .refine((v) => v.type === 'FLAT' || Number(v.value) <= 100, { path: ['value'], message: 'A percentage cannot exceed 100' })
  .refine((v) => v.endsAt > v.startsAt, { path: ['endsAt'], message: 'The end must be after the start' });

export const cartItem = z.object({ variantId: uuid, quantity });
export const cartQuantity = z.object({ quantity: z.coerce.number().int().min(0).max(100_000) });
export const cartCoupon = z.object({ code: z.string().trim().toUpperCase().max(20).nullable() });
export const checkoutQuote = z.object({ postalCode: postalCode.optional() });
export const checkout = z.object({ addressId: uuid, paymentMethod: z.enum(PAYMENT_METHODS), deliverySlot: z.enum(TIME_SLOTS).optional(), notes: optionalText(500), expectedTotal: money });
export const paymentConfirm = z.object({ providerOrderId: text(120), providerPaymentId: text(120), signature: text(300) });
export const devPayment = z.object({ outcome: z.enum(['success', 'failure']).default('success') });
export const walletTopup = z.object({ amount: positiveMoney });
export const vendorOrderReject = z.object({ reason: text(500) });
export const refundRequest = z.object({ paymentId: uuid, amount: positiveMoney, reason: text(500), vendorOrderId: uuid.optional(), toWallet: z.boolean().default(false) });
export const refundDecision = z.object({ decision: z.enum(['APPROVE', 'REJECT']), remarks: optionalText(500) });

export const subscription = z.object({
  addressId: uuid, items: z.array(z.object({ variantId: uuid, quantity: quantity.max(1000) })).min(1, 'Add at least one product').max(20), frequency: z.enum(SUBSCRIPTION_FREQUENCIES), weekdays: z.array(z.number().int().min(0).max(6)).max(7).default([]),
  startDate: isoDay, endDate: isoDay.optional(), slot: z.enum(TIME_SLOTS), skipHolidays: z.boolean().default(true), paymentMethod: z.enum(['COD', 'WALLET', 'CREDIT']),
}).refine((v) => v.frequency !== 'CUSTOM' || v.weekdays.length > 0, { path: ['weekdays'], message: 'Choose at least one day' })
  .refine((v) => !v.endDate || v.endDate >= v.startDate, { path: ['endDate'], message: 'The end date must be after the start date' });
export const subscriptionUpdate = z.object({ items: z.array(z.object({ variantId: uuid, quantity: quantity.max(1000) })).min(1).max(20).optional(), frequency: z.enum(SUBSCRIPTION_FREQUENCIES).optional(), weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(), endDate: isoDay.nullable().optional(), slot: z.enum(TIME_SLOTS).optional(), addressId: uuid.optional(), skipHolidays: z.boolean().optional() });
export const subscriptionPause = z.object({ from: isoDay, until: isoDay.optional() }).refine((v) => !v.until || v.until >= v.from, { path: ['until'], message: 'The end of the pause must be after its start' });
export const subscriptionException = z.object({ date: isoDay, action: z.enum(['SKIP', 'QUANTITY', 'CLEAR']), quantity: quantity.max(1000).optional() }).refine((v) => v.action !== 'QUANTITY' || v.quantity, { path: ['quantity'], message: 'Enter the quantity for this day' });
export const holiday = z.object({ date: isoDay, name: text(100) });
