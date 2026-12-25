import {
  addMonths, allocate, amcVisitDates, assertTransition, backoffMs, canTransition, commissionFor, evaluateInspection, fromMinor, isDeliveryDay, MACHINES, percentOf,
  priceCart, priceExclusive, selectPrice, statesOf, taxIncluded, toMinor, upcomingDeliveries, MachineName,
} from './index';

describe('money', () => {
  it('round-trips amounts and rounds half up', () => {
    expect(toMinor('1234.56')).toBe(123456);
    expect(toMinor('0.005')).toBe(1);
    expect(toMinor(19.99)).toBe(1999);
    expect(fromMinor(-5)).toBe('-0.05');
    expect(() => toMinor('1e5')).toThrow();
    expect(() => toMinor('abc')).toThrow();
  });
  it('avoids binary floating point errors', () => {
    expect(fromMinor(toMinor('0.10') + toMinor('0.20'))).toBe('0.30');
    expect(percentOf(toMinor('1.15'), '50')).toBe(58);
  });
  it('extracts included tax', () => {
    expect(taxIncluded(11800, 18)).toBe(1800);
    expect(taxIncluded(10000, 0)).toBe(0);
  });
  it('allocates without losing a paisa', () => {
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
    const parts = allocate(99_999, [7, 13, 29, 0]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(99_999);
    expect(parts[3]).toBe(0);
    expect(allocate(50, [0, 0])).toEqual([0, 0]);
  });
});

describe('pricing', () => {
  const tiers = [
    { priceType: 'RETAIL' as const, minQty: 1, price: '60.00' },
    { priceType: 'WHOLESALE' as const, minQty: 10, price: '45.00' },
    { priceType: 'WHOLESALE' as const, minQty: 100, price: '40.00' },
  ];
  it('selects tiers by buyer type and quantity', () => {
    expect(selectPrice(tiers, 500, false)?.price).toBe('60.00');
    expect(selectPrice(tiers, 5, true)?.price).toBe('60.00');
    expect(selectPrice(tiers, 10, true)?.price).toBe('45.00');
    expect(selectPrice(tiers, 100, true)?.price).toBe('40.00');
    expect(selectPrice([{ ...tiers[0], validTo: '2020-01-01' }], 1, false)).toBeNull();
  });
  it('totals always reconcile across lines, vendors and the order', () => {
    const cart = priceCart(
      [
        { key: 'a', vendorId: 'v1', quantity: 3, unitPrice: '59.99', gstRate: '18', taxInclusive: true, depositPerUnit: '150' },
        { key: 'b', vendorId: 'v2', quantity: 7, unitPrice: '13.33', gstRate: '5', taxInclusive: false, depositPerUnit: '0' },
      ],
      [{ vendorId: 'v1', deliveryFee: '20' }, { vendorId: 'v2', deliveryFee: '30', freeDeliveryAbove: '50' }],
      { type: 'PERCENT', value: '10', maxDiscount: '25' },
    );
    const sum = (xs: string[]) => xs.reduce((a, x) => a + toMinor(x), 0);
    expect(cart.discount).toBe('25.00');
    expect(sum(cart.lines.map((l) => l.discount))).toBe(2500);
    expect(sum(cart.lines.map((l) => l.total)) + toMinor(cart.delivery)).toBe(toMinor(cart.total));
    expect(sum(cart.vendors.map((v) => v.total))).toBe(toMinor(cart.total));
    expect(cart.delivery).toBe('20.00');
    expect(cart.deposit).toBe('450.00');
  });
  it('restricts vendor coupons and honours minimum order', () => {
    const lines = [{ key: 'a', vendorId: 'v1', quantity: 1, unitPrice: '100', gstRate: '0', taxInclusive: true, depositPerUnit: 0 }];
    const terms = [{ vendorId: 'v1', deliveryFee: 0, minOrderAmount: '150' }];
    expect(priceCart(lines, terms, { type: 'FLAT', value: 20, vendorId: 'v2' }).discount).toBe('0.00');
    expect(priceCart(lines, terms, { type: 'FLAT', value: 20, minOrder: 200 }).discount).toBe('0.00');
    expect(priceCart(lines, terms, { type: 'FLAT', value: 500 }).total).toBe('0.00');
    expect(priceCart(lines, terms).vendors[0].belowMinimum).toBe(true);
  });
  it('prices exclusive documents and commission', () => {
    expect(priceExclusive([{ quantity: 2, unitPrice: '100', gstRate: '18' }], '10')).toMatchObject({ subtotal: '180.00', tax: '32.40', total: '212.40' });
    expect(commissionFor({ subtotal: '118', discount: 0, taxIncludedAmount: '18', rate: '10' })).toEqual({ base: '100.00', amount: '10.00' });
  });
});

describe('state machines', () => {
  it('only reference declared states and never dead-end from the initial state', () => {
    for (const name of Object.keys(MACHINES) as MachineName[]) {
      const states = new Set(statesOf(name));
      expect(states.has(MACHINES[name].initial)).toBe(true);
      for (const targets of Object.values(MACHINES[name].transitions) as string[][]) for (const t of targets) expect(states.has(t)).toBe(true);
      const seen = new Set<string>([MACHINES[name].initial]);
      const queue: string[] = [MACHINES[name].initial];
      while (queue.length) for (const t of (MACHINES[name].transitions as any)[queue.pop()!]) if (!seen.has(t)) { seen.add(t); queue.push(t); }
      expect([...states].filter((s) => !seen.has(s))).toEqual([]);
    }
  });
  it('guards payouts: success is reachable only from PROCESSING', () => {
    expect(statesOf('payout').filter((s) => canTransition('payout', s, 'SUCCEEDED'))).toEqual(['PROCESSING']);
    expect(() => assertTransition('payout', 'APPROVED', 'SUCCEEDED')).toThrow(/cannot move/);
  });
});

describe('schedules', () => {
  it('computes delivery days for each frequency', () => {
    expect(upcomingDeliveries({ frequency: 'ALTERNATE_DAY', startDate: '2026-01-01' }, '2026-01-02', 3)).toEqual(['2026-01-03', '2026-01-05', '2026-01-07']);
    expect(upcomingDeliveries({ frequency: 'CUSTOM', startDate: '2026-01-01', weekdays: [1, 4] }, '2026-01-01', 3)).toEqual(['2026-01-01', '2026-01-05', '2026-01-08']);
    expect(isDeliveryDay({ frequency: 'WEEKLY', startDate: '2026-01-01' }, '2026-01-08')).toBe(true);
    expect(isDeliveryDay({ frequency: 'DAILY', startDate: '2026-01-01', endDate: '2026-01-05' }, '2026-01-06')).toBe(false);
  });
  it('clamps monthly deliveries to short months', () => {
    expect(upcomingDeliveries({ frequency: 'MONTHLY', startDate: '2026-01-31' }, '2026-02-01', 3)).toEqual(['2026-02-28', '2026-03-31', '2026-04-30']);
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
  });
  it('removes holidays, skips and the pause window', () => {
    expect(upcomingDeliveries({ frequency: 'DAILY', startDate: '2026-01-01' }, '2026-01-01', 3, { holidays: new Set(['2026-01-01']), skips: new Set(['2026-01-02']), pausedFrom: '2026-01-04', pausedUntil: '2026-01-06' })).toEqual(['2026-01-03', '2026-01-07', '2026-01-08']);
    expect(upcomingDeliveries({ frequency: 'DAILY', startDate: '2026-01-01' }, '2026-01-01', 3, { pausedFrom: '2026-01-02' })).toEqual(['2026-01-01']);
  });
  it('spreads AMC visits inside the term', () => {
    const visits = amcVisitDates('2026-01-01', '2026-12-31', 3);
    expect(visits).toHaveLength(3);
    expect(visits.every((v) => v > '2026-01-01' && v < '2026-12-31')).toBe(true);
  });
  it('backs off exponentially with a ceiling', () => {
    expect(backoffMs(1, 1000, 60_000, 0.5)).toBe(1000);
    expect(backoffMs(4, 1000, 60_000, 0.5)).toBe(8000);
    expect(backoffMs(20, 1000, 60_000, 0.5)).toBe(60_000);
  });
});

describe('water quality', () => {
  const params = [{ code: 'PH', mandatory: true, minValue: '6.5', maxValue: '8.5' }, { code: 'TDS', mandatory: true, maxValue: 500 }, { code: 'ECOLI', mandatory: true, maxValue: 0 }, { code: 'TURB', mandatory: false, maxValue: 1 }];
  it('requires all mandatory parameters inside limits', () => {
    expect(evaluateInspection(params, [{ code: 'PH', value: 7 }, { code: 'TDS', value: 120 }, { code: 'ECOLI', value: 0 }]).passed).toBe(true);
    expect(evaluateInspection(params, [{ code: 'PH', value: 9 }, { code: 'TDS', value: 120 }])).toEqual({ passed: false, failures: ['PH'], missing: ['ECOLI'] });
  });
});
