import type { Page } from '@aquaflow/types';
import type { ListQuery } from '@aquaflow/validation';

interface Delegate { findMany(args: any): Promise<any[]>; count(args: any): Promise<number> }
export interface ListOptions { where?: any; search?: string[]; filters?: string[]; sort?: string[]; orderBy?: any; include?: any; select?: any; omit?: any; dateField?: string; map?: (row: any) => any }

const nest = (path: string, leaf: unknown): any => path.split('.').reverse().reduce((acc, key) => ({ [key]: acc }), leaf as any);
const coerce = (v: string): unknown => (v === 'true' ? true : v === 'false' ? false : v === 'null' ? null : v);
const PG_INVALID = /invalid input value|Invalid value for argument|Expected|Unknown argument/;

/** Shared pagination, search, filter and sort. Only whitelisted fields can be filtered or sorted. */
export async function paginate<T = any>(delegate: Delegate, q: ListQuery, o: ListOptions = {}): Promise<Page<T>> {
  const and: any[] = o.where ? [o.where] : [];
  if (q.q && o.search?.length) and.push({ OR: o.search.map((f) => nest(f, { contains: q.q, mode: 'insensitive' })) });
  for (const field of o.filters ?? []) {
    const raw = (q as any)[`filter_${field}`];
    if (typeof raw !== 'string' || raw === '') continue;
    const values = raw.split(',').slice(0, 50).map(coerce);
    and.push(nest(field, values.length === 1 ? values[0] : { in: values }));
  }
  const dateField = o.dateField ?? 'createdAt';
  if (q.from || q.to) and.push({ [dateField]: { ...(q.from && { gte: new Date(`${q.from}T00:00:00Z`) }), ...(q.to && { lte: new Date(`${q.to}T23:59:59.999Z`) }) } });
  const where = and.length ? { AND: and } : {};
  const desc = q.sort?.startsWith('-');
  const field = q.sort?.replace(/^-/, '');
  const orderBy = field && [...(o.sort ?? []), 'createdAt'].includes(field) ? [{ [field]: desc ? 'desc' : 'asc' }, { id: 'asc' }] : (o.orderBy ?? [{ createdAt: 'desc' }, { id: 'asc' }]);
  const shape = o.select ? { select: o.select } : { ...(o.include && { include: o.include }), ...(o.omit && { omit: o.omit }) };
  try {
    const [rows, total] = await Promise.all([delegate.findMany({ where, orderBy, skip: (q.page - 1) * q.pageSize, take: q.pageSize, ...shape }), delegate.count({ where })]);
    return { data: o.map ? rows.map(o.map) : rows, meta: { page: q.page, pageSize: q.pageSize, total, totalPages: Math.max(1, Math.ceil(total / q.pageSize)) } };
  } catch (error: any) {
    // An unknown filter value (e.g. a status that does not exist) matches nothing.
    if (PG_INVALID.test(String(error?.message)) && Object.keys(q).some((k) => k.startsWith('filter_'))) return { data: [], meta: { page: q.page, pageSize: q.pageSize, total: 0, totalPages: 1 } };
    throw error;
  }
}
