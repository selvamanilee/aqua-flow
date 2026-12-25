import type { LocalAction } from './expected';
import { expectedDelivery, expectedJob } from './expected';

let n = 0;
const act = (path: string, body?: unknown, more: Partial<LocalAction> = {}): LocalAction => ({ id: String(++n), label: path, method: 'POST', path, body, idempotencyKey: `k-${n}`, createdAt: 0, attempts: 0, nextAttemptAt: 0, status: 'PENDING', ...more });

describe('a delivery with steps that were not sent yet', () => {
  const d = { id: 'd1', status: 'ACCEPTED' };
  it('offers the next step but stays unconfirmed', () => { expect(expectedDelivery(d, [act('/deliveries/d1/start')])).toMatchObject({ status: 'OUT_FOR_DELIVERY', waiting: true }); });
  it('ignores other deliveries and position reports', () => { expect(expectedDelivery(d, [act('/deliveries/d2/start'), act('/deliveries/d1/tracking')])).toMatchObject({ status: 'ACCEPTED', waiting: false }); });
  it('falls back to what the server knows when a step was refused', () => {
    const r = expectedDelivery({ id: 'd1', status: 'OUT_FOR_DELIVERY' }, [act('/deliveries/d1/complete', {}, { status: 'CONFLICT', lastError: 'This code is not correct' })]);
    expect(r).toMatchObject({ status: 'OUT_FOR_DELIVERY', waiting: false }); expect(r.problem?.lastError).toBe('This code is not correct');
  });
  it('is no longer waiting once the server accepted it', () => { expect(expectedDelivery(d, [act('/deliveries/d1/start', {}, { syncedAt: 5 })])).toMatchObject({ status: 'OUT_FOR_DELIVERY', waiting: false }); });
});

describe('a job worked without a network', () => {
  const j = { id: 't1', status: 'ASSIGNED', assignmentId: 'a1', assignmentStatus: 'ASSIGNED' };
  it('follows the whole visit through the ids the phone chose', () => {
    const steps = [act('/service-assignments/a1/accept'), act('/service-visits', { id: 'v1', assignmentId: 'a1' }), act('/service-visits/v1/diagnosis', {}), act('/work-orders', { id: 'w1', ticketId: 't1' }), act('/work-orders/w1/parts', { variantId: 'p', quantity: 2 }), act('/service-tickets/t1/photos', { kind: 'AFTER' }, { attachment: { uri: 'x.jpg', name: 'x.jpg', type: 'image/jpeg', purpose: 'SERVICE_PHOTO', field: 'fileId' } }), act('/work-orders/w1/complete', {})];
    expect(steps.map((_, i) => expectedJob(j, steps.slice(0, i + 1)).status)).toEqual(['ASSIGNED', 'ON_SITE', 'DIAGNOSED', 'WORK_IN_PROGRESS', 'WORK_IN_PROGRESS', 'WORK_IN_PROGRESS', 'COMPLETED']);
    expect(expectedJob(j, steps).extra).toEqual({ visitId: 'v1', workId: 'w1', accepted: true, parts: [{ variantId: 'p', quantity: 2 }], photos: [{ kind: 'AFTER', uri: 'x.jpg' }] });
  });
  it('does not count another job with the same technician', () => { expect(expectedJob(j, [act('/service-visits', { id: 'v9', assignmentId: 'a9' }), act('/work-orders', { id: 'w9', ticketId: 't9' })])).toMatchObject({ status: 'ASSIGNED', waiting: false }); });
});
