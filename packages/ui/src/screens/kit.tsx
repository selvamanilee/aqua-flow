'use client';
import { statesOf, MachineName } from '@aquaflow/shared';
import type { Permission } from '@aquaflow/types';
import type { ReactNode } from 'react';
import type { z } from 'zod';
import type { Entity, FieldInput, Option } from '../form';
import { join, label } from '../format';
import type { Action, Filter, ScreenContext } from '../resource';

export const platform = (_: unknown, c: ScreenContext): boolean => c.scope === 'platform';
export const tenant = (_: unknown, c: ScreenContext): boolean => c.scope === 'tenant';
export const onPlatform = (c: ScreenContext): boolean => c.scope === 'platform';
export const both = (...tests: ((r: any, c: ScreenContext) => boolean)[]) => (r: any, c: ScreenContext): boolean => tests.every((t) => t(r, c));
export const is = (...states: string[]) => (r: any): boolean => states.includes(r.status);
export const status = (machine: MachineName, name = 'status'): Filter => ({ name, label: 'Status', options: statesOf(machine) });
export const picks = (name: string, text: string, options: readonly (string | Option)[]): Filter => ({ name, label: text, options: [...options] });
export const yesNo = (name: string, text: string, yes = 'Active', no = 'Not active'): Filter => ({ name, label: text, options: [{ value: 'true', label: yes }, { value: 'false', label: no }] });
export const today = (add = 0): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + add * 86_400_000));

type Spec = { schema: z.ZodType; fields: FieldInput[]; can: Permission[] };
export const create = (api: string, text: string, s: Spec, extra: Partial<Action> & { start?: any; draft?: boolean } = {}): Action => { const { start, draft = true, ...rest } = extra; return { key: 'create', label: text, icon: 'pi-plus', can: s.can, path: () => api, form: { schema: s.schema, fields: s.fields, submit: text, defaults: () => start, draft: draft ? `new:${api}` : undefined }, done: 'Saved', ...rest }; };
export const edit = (api: string, s: Spec, extra: Partial<Action> & { map?: (r: any) => any } = {}): Action => { const { map, ...rest } = extra; return { key: 'edit', label: 'Edit', icon: 'pi-pencil', can: s.can, method: 'PATCH', path: (r) => `${api}/${r.id}`, form: { schema: s.schema, fields: s.fields, submit: 'Save changes', editing: true, defaults: (r) => (map ? map(r) : r) }, done: 'Changes saved', ...rest }; };
export const remove = (api: string, noun: string, can: Permission[], extra: Partial<Action> = {}): Action => ({ key: 'delete', label: 'Delete', can, method: 'DELETE', path: (r) => `${api}/${r.id}`, confirm: { title: `Delete this ${noun}?`, body: 'It disappears from every list. Records that already use it keep their copy.', danger: true }, done: `The ${noun} was deleted`, ...rest(extra) });
const rest = <T,>(x: T): T => x;

export async function openFile(ctx: ScreenContext, id: string): Promise<void> {
  const w = window.open('', '_blank'); if (w) w.opener = null;
  try { const { url } = await ctx.client.get<{ url: string }>(`/files/${id}/url`); if (w) w.location.href = url; else window.location.href = url; } catch (e) { w?.close(); throw e; }
}
export const viewFile = (id: (r: any) => string | null | undefined, text = 'Open file'): Action => ({ key: `file-${text}`, label: text, icon: 'pi-file', when: (r) => !!id(r), run: (r, c) => openFile(c, id(r)!), touches: [] });

export const addressText = (a: any): string => (a ? join(a.contactName, a.line1, a.line2, a.landmark, `${a.city ?? ''} ${a.postalCode ?? ''}`.trim(), a.phone) : '–');
export const Address = ({ of: a }: { of: any }): ReactNode => (a ? <address className="not-italic">{a.contactName && <span className="block font-semibold">{a.contactName}</span>}{[a.line1, a.line2, a.landmark, join(a.city, a.state), a.postalCode].filter(Boolean).map((l: string, i: number) => <span key={i} className="block">{l}</span>)}{a.phone && <a className="link" href={`tel:${a.phone}`}>{a.phone}</a>}</address> : null);
export const itemsText = (list: any[] | undefined): string => (list?.length ? list.map((i) => `${i.quantity} × ${i.productName ?? i.name ?? i.description}`).join(', ') : '–');

export const ENTITY = {
  category: { path: '/categories', label: (r: any) => r.name } as Entity,
  serviceCategory: { path: '/service-catalog/categories', label: (r: any) => r.name } as Entity,
  warehouse: { path: '/warehouses', query: { filter_active: true }, label: (r: any) => r.name } as Entity,
  branch: { path: '/branches', query: { filter_active: true }, label: (r: any) => r.name } as Entity,
  rider: { path: '/delivery-partners', query: { filter_status: 'VERIFIED' }, label: (r: any) => r.fullName, hint: (r: any) => label(r.kind) } as Entity,
  vehicle: { path: '/vehicles', query: { filter_status: 'AVAILABLE,IN_USE' }, label: (r: any) => r.registrationNo, hint: (r: any) => r.type } as Entity,
  technician: { path: '/technicians', query: { filter_status: 'VERIFIED' }, label: (r: any) => r.fullName } as Entity,
  supplier: { path: '/suppliers', query: { filter_active: true }, label: (r: any) => r.name } as Entity,
  material: { path: '/production/raw-materials', query: { filter_active: true }, label: (r: any) => r.name, hint: (r: any) => r.uom } as Entity,
  line: { path: '/production/lines', query: { filter_active: true }, label: (r: any) => r.name, hint: (r: any) => r.unit?.name } as Entity,
  unit: { path: '/production/units', query: { filter_active: true }, label: (r: any) => r.name } as Entity,
  jarHolder: { path: '/jars', label: (r: any) => r.customer?.name ?? '–', hint: (r: any) => `${r.outstanding} jars with them`, value: 'customerId', search: true } as Entity,
  corporate: { path: '/corporate-accounts', label: (r: any) => r.name, search: true } as Entity,
  size: { path: '/products/variants', label: (r: any) => `${r.product.name}, ${r.name}`, hint: (r: any) => `${r.sku}, ${r.productInventory?.available ?? 0} in stock`, search: true } as Entity,
  myService: { path: '/service-catalog/mine', query: { filter_active: true }, label: (r: any) => r.name } as Entity,
};
export const ADDRESS_FIELDS = (at = ''): FieldInput[] => [{ name: `${at}line1`, label: 'Street address', wide: true, autoComplete: 'address-line1' }, { name: `${at}line2`, label: 'Area' }, { name: `${at}landmark` }, { name: `${at}city` }, { name: `${at}state` }, { name: `${at}postalCode`, label: 'PIN code', autoComplete: 'postal-code' }];
