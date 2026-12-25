import { allocate, fromMinor, Minor, percentOf, taxIncluded, toMinor } from './money';

type Num = string | number | { toString(): string };
export interface PriceTier { priceType: 'RETAIL' | 'WHOLESALE'; minQty: number; price: Num; validFrom?: Date | string | null; validTo?: Date | string | null; active?: boolean }
export interface PricingLine { key: string; vendorId: string; quantity: number; unitPrice: Num; gstRate: Num; taxInclusive: boolean; depositPerUnit: Num; /** Jars that need a deposit; empties the customer already holds are exchanged without one. */ depositQty?: number }
export interface VendorTerms { vendorId: string; deliveryFee: Num; freeDeliveryAbove?: Num | null; minOrderAmount?: Num | null }
export interface CouponTerms { type: 'PERCENT' | 'FLAT'; value: Num; maxDiscount?: Num | null; minOrder?: Num | null; vendorId?: string | null }
export interface PricedLine { key: string; vendorId: string; unitPrice: string; gross: string; discount: string; taxable: string; tax: string; deposit: string; total: string }
export interface PricedVendor { vendorId: string; subtotal: string; discount: string; tax: string; deliveryFee: string; deposit: string; total: string; belowMinimum: boolean }
export interface PricedCart { lines: PricedLine[]; vendors: PricedVendor[]; subtotal: string; discount: string; tax: string; delivery: string; deposit: string; total: string }

/** Best applicable tier: wholesale tiers apply only to wholesale buyers; the highest satisfied minQty wins. */
export function selectPrice(tiers: PriceTier[], quantity: number, wholesale: boolean, at = new Date()): PriceTier | null {
  const usable = tiers.filter(
    (t) =>
      t.active !== false && t.minQty <= quantity && (wholesale || t.priceType === 'RETAIL') &&
      (!t.validFrom || new Date(t.validFrom) <= at) && (!t.validTo || new Date(t.validTo) >= at),
  );
  const pool = wholesale && usable.some((t) => t.priceType === 'WHOLESALE') ? usable.filter((t) => t.priceType === 'WHOLESALE') : usable.filter((t) => t.priceType === 'RETAIL');
  return pool.sort((a, b) => b.minQty - a.minQty || toMinor(a.price) - toMinor(b.price))[0] ?? null;
}

/**
 * Prices a multi-vendor cart. Retail prices are GST-inclusive, wholesale prices are GST-exclusive.
 * Discounts are spread over eligible lines before tax. Jar deposits are untaxed and never discounted.
 */
export function priceCart(lines: PricingLine[], vendors: VendorTerms[], coupon?: CouponTerms | null): PricedCart {
  const gross = lines.map((l) => toMinor(l.unitPrice) * l.quantity);
  const eligible = lines.map((l, i) => (!coupon || (coupon.vendorId && coupon.vendorId !== l.vendorId) ? 0 : gross[i]));
  const eligibleTotal = eligible.reduce((a, b) => a + b, 0);
  let discountTotal: Minor = 0;
  if (coupon && eligibleTotal > 0 && eligibleTotal >= toMinor(coupon.minOrder ?? 0)) {
    discountTotal = coupon.type === 'PERCENT' ? percentOf(eligibleTotal, coupon.value) : toMinor(coupon.value);
    if (coupon.maxDiscount !== null && coupon.maxDiscount !== undefined) discountTotal = Math.min(discountTotal, toMinor(coupon.maxDiscount));
    discountTotal = Math.min(discountTotal, eligibleTotal);
  }
  const discounts = allocate(discountTotal, eligible);

  const priced = lines.map((line, i) => {
    const net = gross[i] - discounts[i];
    const tax = line.taxInclusive ? taxIncluded(net, line.gstRate) : percentOf(net, line.gstRate);
    const deposit = toMinor(line.depositPerUnit) * (line.depositQty ?? line.quantity);
    const payable = (line.taxInclusive ? net : net + tax) + deposit;
    return { key: line.key, vendorId: line.vendorId, unit: toMinor(line.unitPrice), gross: gross[i], discount: discounts[i], taxable: line.taxInclusive ? net - tax : net, tax, deposit, total: payable };
  });

  const vendorRows = vendors
    .filter((v) => priced.some((l) => l.vendorId === v.vendorId))
    .map((v) => {
      const own = priced.filter((l) => l.vendorId === v.vendorId);
      const sum = (k: 'gross' | 'discount' | 'tax' | 'deposit' | 'total') => own.reduce((a, l) => a + l[k], 0);
      const goods = sum('gross') - sum('discount');
      const free = v.freeDeliveryAbove !== null && v.freeDeliveryAbove !== undefined && goods >= toMinor(v.freeDeliveryAbove);
      const fee = free ? 0 : toMinor(v.deliveryFee);
      return { vendorId: v.vendorId, subtotal: sum('gross'), discount: sum('discount'), tax: sum('tax'), fee, deposit: sum('deposit'), total: sum('total') + fee, belowMinimum: goods < toMinor(v.minOrderAmount ?? 0) };
    });
  const total = (k: 'subtotal' | 'discount' | 'tax' | 'fee' | 'deposit' | 'total') => fromMinor(vendorRows.reduce((a, v) => a + v[k], 0));
  return {
    lines: priced.map((l) => ({ key: l.key, vendorId: l.vendorId, unitPrice: fromMinor(l.unit), gross: fromMinor(l.gross), discount: fromMinor(l.discount), taxable: fromMinor(l.taxable), tax: fromMinor(l.tax), deposit: fromMinor(l.deposit), total: fromMinor(l.total) })),
    vendors: vendorRows.map((v) => ({ vendorId: v.vendorId, subtotal: fromMinor(v.subtotal), discount: fromMinor(v.discount), tax: fromMinor(v.tax), deliveryFee: fromMinor(v.fee), deposit: fromMinor(v.deposit), total: fromMinor(v.total), belowMinimum: v.belowMinimum })),
    subtotal: total('subtotal'), discount: total('discount'), tax: total('tax'), delivery: total('fee'), deposit: total('deposit'), total: total('total'),
  };
}

/** Lines priced exclusive of tax (quotations, work orders, distribution orders). */
export function priceExclusive(items: { quantity: number; unitPrice: Num; gstRate: Num }[], discountPct: Num = 0) {
  const lines = items.map((i) => {
    const gross = toMinor(i.unitPrice) * i.quantity;
    const taxable = gross - percentOf(gross, discountPct);
    const tax = percentOf(taxable, i.gstRate);
    return { taxable, tax, total: taxable + tax };
  });
  const sum = (k: 'taxable' | 'tax' | 'total') => fromMinor(lines.reduce((a, l) => a + l[k], 0));
  return { lines: lines.map((l) => ({ taxable: fromMinor(l.taxable), tax: fromMinor(l.tax), total: fromMinor(l.total) })), subtotal: sum('taxable'), tax: sum('tax'), total: sum('total') };
}

/** Commission is charged on goods value net of discount and tax; deposits and delivery fees are excluded. */
export function commissionFor(input: { subtotal: Num; discount: Num; taxIncludedAmount: Num; rate: Num }): { base: string; amount: string } {
  const base = Math.max(0, toMinor(input.subtotal) - toMinor(input.discount) - toMinor(input.taxIncludedAmount));
  return { base: fromMinor(base), amount: fromMinor(percentOf(base, input.rate)) };
}
