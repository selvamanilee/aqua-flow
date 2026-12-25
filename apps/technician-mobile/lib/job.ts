import { expectedJob, LocalAction } from '@aquaflow/mobile';
import { priceExclusive } from '@aquaflow/shared';

export interface QuoteLine { id: string; variantId: string | null; kind: 'LABOUR' | 'PART' | 'OTHER'; description: string; quantity: number; unitPrice: string; gstRate: string; lineTotal: string }
export interface Quotation { id: string; quotationNo: string; status: string; subtotal: string; taxTotal: string; total: string; validUntil: string; decisionNote?: string | null; serviceQuotationItems: QuoteLine[] }
export interface Ticket {
  id: string; ticketNo: string; priority: string; status: string;
  booking: {
    id: string; bookingNo: string; status: string; scheduledDate: string; slot: string; notes?: string | null; assetDetails?: { brand?: string; model?: string; ageYears?: number } | null; totalAmount: string; amountPaid: string; amcScheduleId?: string | null; warrantyId?: string | null;
    address: { contactName?: string; phone?: string; line1: string; line2?: string | null; landmark?: string | null; city: string; postalCode: string; latitude?: string | null; longitude?: string | null };
    serviceProduct: { name: string; serviceType: string; durationMins: number; basePrice: string; visitCharge: string; gstRate: string }; customer: { name: string; phone?: string | null };
  };
  serviceAssignments: { id: string; status: string; scheduledDate: string; slot: string; declineReason?: string | null }[];
  serviceVisits?: { id: string; endedAt?: string | null }[]; serviceDiagnosises?: { id: string; inputTds?: string | null; outputTds?: string | null; ph?: string | null; pressurePsi?: string | null; findings: string; recommendation: string }[];
  serviceQuotations?: Quotation[]; servicePhotos?: { id: string; kind: string; fileId: string }[];
  serviceWorkOrders?: { id: string; workOrderNo: string; status: string; total: string; servicePartUsages: { id: string; variantId: string; quantity: number; variant: { name: string; product: { name: string } } }[] }[];
}
export interface Part { id: string; sku: string; name: string; productName: string; gstRate: string; available: number; unitPrice: string | null }

export const OPEN = 'ASSIGNED,ON_SITE,DIAGNOSED,QUOTED,QUOTE_APPROVED,QUOTE_REJECTED,WORK_IN_PROGRESS'; export const OPEN_QUERY = { pageSize: 100, filter_status: OPEN };
export const OVER = ['COMPLETED', 'CLOSED', 'CANCELLED'];
const latest = <X,>(rows?: X[]): X | undefined => rows?.[0];
/** The ticket as the technician may continue with it: what the server knows plus the steps that still wait on this phone. */
export function withSteps(t: Ticket, actions: readonly LocalAction[]) {
  const a = latest(t.serviceAssignments); const work = t.serviceWorkOrders?.find((w) => w.status === 'IN_PROGRESS') ?? latest(t.serviceWorkOrders); const visit = t.serviceVisits?.find((v) => !v.endedAt) ?? latest(t.serviceVisits);
  const e = expectedJob({ id: t.id, status: t.status, assignmentId: a?.id, assignmentStatus: a?.status, visitId: visit?.id, workId: work?.id }, actions);
  return { ...t, ...e.extra, status: e.status, waiting: e.waiting, problem: e.problem, assignment: a, work, date: (a?.scheduledDate ?? t.booking.scheduledDate).slice(0, 10), slot: a?.slot ?? t.booking.slot, covered: !!t.booking.amcScheduleId || !!t.booking.warrantyId };
}
export type Job = ReturnType<typeof withSteps>;
/** Many products have one size only and already carry it in their name. */
export const partName = (v: { name: string; product: { name: string } }): string => (v.product.name.includes(v.name) ? v.product.name : `${v.product.name}, ${v.name}`);
const started = (j: Job): number => (['ASSIGNED', ...OVER].includes(j.status) ? 1 : 0);
export const inOrder = (a: Job, b: Job): number => started(a) - started(b) || a.date.localeCompare(b.date) || a.slot.localeCompare(b.slot);
export const statusText = (j: Job): string => {
  const say = { ASSIGNED: j.accepted ? 'Accepted' : 'New', ON_SITE: 'On site', DIAGNOSED: 'Findings recorded', QUOTED: 'Waiting for the customer', QUOTE_APPROVED: 'Price accepted', QUOTE_REJECTED: 'Price declined', WORK_IN_PROGRESS: 'Working', COMPLETED: 'Finished', CLOSED: 'Closed', CANCELLED: 'Cancelled' }[j.status] ?? j.status;
  return j.waiting ? `${say}, not sent yet` : say;
};
export interface DraftLine { kind: 'LABOUR' | 'PART' | 'OTHER'; variantId?: string; description: string; quantity: number; unitPrice: string; gstRate: string }
/** The same calculation as on the server, in whole paise. The server still has the last word. */
export const totalOf = (lines: DraftLine[]): { subtotal: string; tax: string; total: string } => { const p = priceExclusive(lines.filter((l) => /^\d+(\.\d{1,2})?$/.test(l.unitPrice))); return { subtotal: p.subtotal, tax: p.tax, total: p.total }; };
