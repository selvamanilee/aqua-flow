/** Every business document moves through one of these machines. The API rejects any transition not listed here. */
export interface Machine { name: string; initial: string; transitions: Record<string, readonly string[]> }
const machine = (name: string, initial: string, transitions: Record<string, readonly string[]>): Machine => ({ name, initial, transitions });

export const MACHINES = {
  vendor: machine('Vendor registration', 'DRAFT', {
    DRAFT: ['SUBMITTED'], SUBMITTED: ['UNDER_REVIEW'], UNDER_REVIEW: ['APPROVED', 'CHANGES_REQUESTED', 'REJECTED'], CHANGES_REQUESTED: ['SUBMITTED'],
    REJECTED: ['SUBMITTED'], APPROVED: ['ACTIVE', 'SUSPENDED'], ACTIVE: ['SUSPENDED'], SUSPENDED: ['ACTIVE'],
  }),
  compliance: machine('Compliance document', 'SUBMITTED', { SUBMITTED: ['APPROVED', 'REJECTED', 'SUPERSEDED'], APPROVED: ['EXPIRED', 'SUPERSEDED'], REJECTED: ['SUPERSEDED'], EXPIRED: ['SUPERSEDED'], SUPERSEDED: [] }),
  product: machine('Product', 'DRAFT', { DRAFT: ['PENDING_REVIEW'], PENDING_REVIEW: ['ACTIVE', 'REJECTED'], ACTIVE: ['INACTIVE'], INACTIVE: ['ACTIVE', 'PENDING_REVIEW'], REJECTED: ['PENDING_REVIEW'] }),
  order: machine('Customer order', 'PENDING_PAYMENT', {
    PENDING_PAYMENT: ['CONFIRMED', 'CANCELLED', 'PAYMENT_FAILED'], PAYMENT_FAILED: ['CONFIRMED', 'CANCELLED'], CONFIRMED: ['PROCESSING', 'CANCELLED'],
    PROCESSING: ['PARTIALLY_DELIVERED', 'COMPLETED', 'CANCELLED'], PARTIALLY_DELIVERED: ['COMPLETED'], COMPLETED: [], CANCELLED: [],
  }),
  vendorOrder: machine('Vendor suborder', 'PENDING', {
    PENDING: ['ACCEPTED', 'REJECTED', 'CANCELLED'], ACCEPTED: ['PACKED', 'CANCELLED'], PACKED: ['OUT_FOR_DELIVERY', 'CANCELLED'],
    OUT_FOR_DELIVERY: ['DELIVERED', 'DELIVERY_FAILED'], DELIVERY_FAILED: ['PACKED', 'RETURNED'], DELIVERED: [], REJECTED: [], CANCELLED: [], RETURNED: [],
  }),
  payment: machine('Payment', 'PENDING', { PENDING: ['CAPTURED', 'FAILED', 'CANCELLED'], FAILED: ['CAPTURED'], CAPTURED: ['PARTIALLY_REFUNDED', 'REFUNDED'], PARTIALLY_REFUNDED: ['PARTIALLY_REFUNDED', 'REFUNDED'], REFUNDED: [], CANCELLED: [] }),
  refund: machine('Refund', 'REQUESTED', { REQUESTED: ['PROCESSING', 'REJECTED'], PROCESSING: ['SUCCEEDED', 'FAILED'], FAILED: ['PROCESSING'], SUCCEEDED: [], REJECTED: [] }),
  settlement: machine('Settlement statement', 'PENDING_APPROVAL', {
    PENDING_APPROVAL: ['APPROVED', 'ON_HOLD', 'CANCELLED'], ON_HOLD: ['PENDING_APPROVAL', 'CANCELLED'], APPROVED: ['PROCESSING', 'ON_HOLD'], PROCESSING: ['PAID', 'FAILED'], FAILED: ['PROCESSING', 'ON_HOLD', 'CANCELLED'], PAID: [], CANCELLED: [],
  }),
  payout: machine('Payout', 'PENDING_APPROVAL', {
    PENDING_APPROVAL: ['APPROVED', 'ON_HOLD', 'CANCELLED'], ON_HOLD: ['PENDING_APPROVAL', 'CANCELLED'], APPROVED: ['PROCESSING', 'ON_HOLD'], PROCESSING: ['SUCCEEDED', 'FAILED'], FAILED: ['PROCESSING', 'ON_HOLD', 'CANCELLED'], SUCCEEDED: [], CANCELLED: [],
  }),
  booking: machine('Service booking', 'REQUESTED', { REQUESTED: ['CONFIRMED', 'CANCELLED'], CONFIRMED: ['ASSIGNED', 'CANCELLED'], ASSIGNED: ['IN_PROGRESS', 'CONFIRMED', 'CANCELLED'], IN_PROGRESS: ['COMPLETED', 'CANCELLED'], COMPLETED: [], CANCELLED: [] }),
  ticket: machine('Service ticket', 'OPEN', {
    OPEN: ['ASSIGNED', 'CANCELLED'], ASSIGNED: ['ON_SITE', 'OPEN', 'CANCELLED'], ON_SITE: ['DIAGNOSED', 'CANCELLED'], DIAGNOSED: ['QUOTED', 'WORK_IN_PROGRESS', 'CANCELLED'],
    QUOTED: ['QUOTE_APPROVED', 'QUOTE_REJECTED', 'DIAGNOSED'], QUOTE_REJECTED: ['QUOTED', 'CLOSED'], QUOTE_APPROVED: ['WORK_IN_PROGRESS'], WORK_IN_PROGRESS: ['COMPLETED'], COMPLETED: ['CLOSED'], CLOSED: [], CANCELLED: [],
  }),
  quotation: machine('Service quotation', 'SENT', { SENT: ['APPROVED', 'REJECTED', 'EXPIRED', 'SUPERSEDED'], APPROVED: [], REJECTED: [], EXPIRED: [], SUPERSEDED: [] }),
  workOrder: machine('Work order', 'IN_PROGRESS', { IN_PROGRESS: ['COMPLETED', 'CANCELLED'], COMPLETED: ['VERIFIED'], VERIFIED: [], CANCELLED: [] }),
  technician: machine('Technician', 'PENDING_VERIFICATION', { PENDING_VERIFICATION: ['VERIFIED', 'REJECTED'], VERIFIED: ['SUSPENDED'], SUSPENDED: ['VERIFIED'], REJECTED: ['PENDING_VERIFICATION'] }),
  amc: machine('AMC contract', 'PENDING_PAYMENT', { PENDING_PAYMENT: ['ACTIVE', 'CANCELLED'], ACTIVE: ['EXPIRED', 'RENEWED', 'CANCELLED'], EXPIRED: ['RENEWED'], RENEWED: [], CANCELLED: [] }),
  amcSchedule: machine('AMC visit', 'SCHEDULED', { SCHEDULED: ['REMINDED', 'BOOKED', 'SKIPPED', 'MISSED'], REMINDED: ['BOOKED', 'SKIPPED', 'MISSED'], BOOKED: ['COMPLETED', 'SCHEDULED'], MISSED: ['BOOKED'], COMPLETED: [], SKIPPED: [] }),
  production: machine('Production batch', 'PLANNED', { PLANNED: ['IN_PROGRESS', 'CANCELLED'], IN_PROGRESS: ['QC_PENDING'], QC_PENDING: ['RELEASED', 'QUARANTINED'], QUARANTINED: ['RELEASED', 'REJECTED'], RELEASED: ['QUARANTINED'], REJECTED: [], CANCELLED: [] }),
  transfer: machine('Stock transfer', 'DRAFT', { DRAFT: ['IN_TRANSIT', 'CANCELLED'], IN_TRANSIT: ['RECEIVED'], RECEIVED: [], CANCELLED: [] }),
  distributionOrder: machine('Distribution order', 'SUBMITTED', {
    SUBMITTED: ['APPROVED', 'REJECTED', 'CANCELLED'], APPROVED: ['PARTIALLY_DISPATCHED', 'DISPATCHED', 'CANCELLED'], PARTIALLY_DISPATCHED: ['PARTIALLY_DISPATCHED', 'DISPATCHED'],
    DISPATCHED: ['RECEIVED'], RECEIVED: ['CLOSED'], CLOSED: [], REJECTED: [], CANCELLED: [],
  }),
  dispatch: machine('Dispatch', 'PLANNED', { PLANNED: ['IN_TRANSIT', 'CANCELLED'], IN_TRANSIT: ['DELIVERED'], DELIVERED: ['RECEIVED'], RECEIVED: [], CANCELLED: [] }),
  delivery: machine('Delivery', 'ASSIGNED', {
    ASSIGNED: ['ACCEPTED', 'DECLINED', 'CANCELLED'], ACCEPTED: ['OUT_FOR_DELIVERY', 'CANCELLED'], OUT_FOR_DELIVERY: ['DELIVERED', 'FAILED'], FAILED: ['RETURNED'], DELIVERED: [], DECLINED: [], RETURNED: [], CANCELLED: [],
  }),
  subscription: machine('Subscription', 'ACTIVE', { ACTIVE: ['PAUSED', 'CANCELLED', 'COMPLETED'], PAUSED: ['ACTIVE', 'CANCELLED'], CANCELLED: [], COMPLETED: [] }),
  purchaseOrder: machine('Purchase order', 'DRAFT', { DRAFT: ['SENT', 'CANCELLED'], SENT: ['PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED'], PARTIALLY_RECEIVED: ['PARTIALLY_RECEIVED', 'RECEIVED'], RECEIVED: [], CANCELLED: [] }),
  supportTicket: machine('Support ticket', 'OPEN', { OPEN: ['IN_PROGRESS', 'RESOLVED', 'CLOSED'], IN_PROGRESS: ['WAITING_CUSTOMER', 'RESOLVED'], WAITING_CUSTOMER: ['IN_PROGRESS', 'RESOLVED'], RESOLVED: ['CLOSED', 'IN_PROGRESS'], CLOSED: [] }),
  dispute: machine('Dispute', 'OPEN', { OPEN: ['UNDER_REVIEW', 'WITHDRAWN'], UNDER_REVIEW: ['RESOLVED_REFUND', 'RESOLVED_NO_ACTION'], RESOLVED_REFUND: [], RESOLVED_NO_ACTION: [], WITHDRAWN: [] }),
} as const satisfies Record<string, Machine>;
export type MachineName = keyof typeof MACHINES;

export const statesOf = (name: MachineName): string[] => Object.keys(MACHINES[name].transitions);
export const nextStates = (name: MachineName, from: string): readonly string[] => (MACHINES[name] as Machine).transitions[from] ?? [];
export const canTransition = (name: MachineName, from: string, to: string): boolean => nextStates(name, from).includes(to);
export class InvalidTransitionError extends Error {
  constructor(readonly machine: MachineName, readonly from: string, readonly to: string) {
    super(`${MACHINES[machine].name} cannot move from ${from} to ${to}`);
  }
}
export function assertTransition(name: MachineName, from: string, to: string): void {
  if (!canTransition(name, from, to)) throw new InvalidTransitionError(name, from, to);
}
