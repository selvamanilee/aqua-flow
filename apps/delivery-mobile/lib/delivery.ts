import { expectedDelivery, LocalAction } from '@aquaflow/mobile';

export interface Address { contactName?: string; phone?: string; line1: string; line2?: string | null; landmark?: string | null; city: string; postalCode: string; latitude?: string | null; longitude?: string | null }
export interface Delivery {
  id: string; assignmentNo: string; status: string; scheduledDate: string; slot: string | null; sequence: number; codAmount: string; jarsCollected: number; completedAt?: string | null; failureReason?: string | null;
  vehicle?: { registrationNo: string; type: string } | null;
  deliveryStops: { id: string; kind: 'PICKUP' | 'DROP'; address: (Address & { name?: string }) | null; completedAt?: string | null }[];
  vendorOrder: { vendorOrderNo: string; warehouse?: { name: string } | null; orderItems: { productName: string; variantName: string; quantity: number; isReturnableJar: boolean }[]; order: { shippingAddress: Address; notes?: string | null; paymentMethod: string; customer: { name: string; phone?: string | null } } };
}
export const OPEN_QUERY = { pageSize: 100, filter_status: 'ASSIGNED,ACCEPTED,OUT_FOR_DELIVERY' };
export const OVER = ['DELIVERED', 'FAILED', 'RETURNED', 'DECLINED', 'CANCELLED'];

export const withSteps = (d: Delivery, actions: readonly LocalAction[]) => { const e = expectedDelivery(d, actions); return { ...d, status: e.status, waiting: e.waiting, problem: e.problem }; };
export type Stop = ReturnType<typeof withSteps>;
const RANK: Record<string, number> = { OUT_FOR_DELIVERY: 0, ACCEPTED: 1, ASSIGNED: 2 };
/** What is on the road comes first, then the plan of the day in the dispatcher's order. */
export const inOrder = (a: Stop, b: Stop): number => (RANK[a.status] === 0 ? 0 : 1) - (RANK[b.status] === 0 ? 0 : 1) || a.scheduledDate.localeCompare(b.scheduledDate) || (a.slot ?? '').localeCompare(b.slot ?? '') || a.sequence - b.sequence;
export const itemsOf = (d: Delivery): string => d.vendorOrder.orderItems.map((i) => `${i.quantity} × ${i.productName}`).join(', ');
export const jarsOf = (d: Delivery): number => d.vendorOrder.orderItems.reduce((n, i) => n + (i.isReturnableJar ? i.quantity : 0), 0);
export const statusText = (s: Stop): string | undefined => (s.waiting ? { ACCEPTED: 'Accepted, not sent yet', OUT_FOR_DELIVERY: 'On the way, not sent yet', DELIVERED: 'Handed over, not confirmed', FAILED: 'Not delivered, not sent yet' }[s.status] : { ASSIGNED: 'New', OUT_FOR_DELIVERY: 'On the way', FAILED: 'Not delivered' }[s.status]);
