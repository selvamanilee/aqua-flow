import * as v from './index';

describe('validation', () => {
  it('normalises and rejects money', () => {
    expect(v.money.parse('12.5')).toBe('12.5'); expect(v.money.parse(12)).toBe('12.00');
    for (const bad of ['-1', '1.234', '1e3', 'abc', '']) expect(v.money.safeParse(bad).success).toBe(false);
  });
  it('rejects impossible dates', () => { expect(v.isoDay.safeParse('2026-02-30').success).toBe(false); expect(v.isoDay.safeParse('2028-02-29').success).toBe(true); });
  it('validates Indian business identifiers', () => {
    expect(v.organization.safeParse({ legalName: 'Aqua', gstin: '33ABCDE1234F1Z5', pan: 'ABCDE1234F' }).success).toBe(true);
    expect(v.organization.safeParse({ legalName: 'Aqua', gstin: '33ABCDE1234F1X5' }).success).toBe(false);
  });
  it('allows individual registration for small sellers only', () => {
    const base = { businessName: 'A', organization: { legalName: 'A' }, address: { line1: 'x', city: 'Chennai', state: 'TN', postalCode: '600001' }, contactName: 'A', contactPhone: '9876543210', isIndividual: true };
    expect(v.vendorRegistration.safeParse({ ...base, businessType: 'SMALL_SELLER' }).success).toBe(true);
    expect(v.vendorRegistration.safeParse({ ...base, businessType: 'DISTRIBUTOR' }).success).toBe(false);
  });
  it('keeps prices at or below MRP and requires a base retail price', () => {
    const variant = { sku: 'a', name: 'x', mrp: '80', prices: [{ priceType: 'RETAIL', price: '75' }] };
    expect(v.variant.parse(variant).sku).toBe('A');
    expect(v.variant.safeParse({ ...variant, prices: [{ priceType: 'RETAIL', price: '90' }] }).success).toBe(false);
    expect(v.variant.safeParse({ ...variant, prices: [{ priceType: 'WHOLESALE', price: '60' }] }).success).toBe(false);
  });
});
