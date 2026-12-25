'use client';
import { ApiError, Query } from '@aquaflow/api-client';
import { useSession } from '@aquaflow/auth';
import type { Page } from '@aquaflow/types';
import { AutoComplete } from 'primereact/autocomplete';
import { createContext, FormEvent, ReactNode, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { z } from 'zod';
import { Button, Notice } from './bits';
import { useAction, useApi, useDraft } from './data';
import { cx, get, label as toLabel, setPath } from './format';
import { smallImage } from './image';

export interface Option { value: string; label: string; hint?: string }
/** Points a field at records of the API: a plain list for short sets, a search box for long ones. */
export interface Entity { path: string | ((v: any) => string | null); query?: Query | ((v: any) => Query); label: (row: any) => string; hint?: (row: any) => string; value?: string; search?: boolean; initial?: (v: any) => string | undefined }
export type FieldType = 'text' | 'textarea' | 'number' | 'money' | 'percent' | 'date' | 'datetime' | 'select' | 'switch' | 'entity' | 'file' | 'tags' | 'multi' | 'rows' | 'fixed' | 'password' | 'email' | 'tel';
export interface Field { name: string; label?: string; type?: FieldType; options?: (string | Option)[]; entity?: Entity; help?: ReactNode; placeholder?: string; show?: (values: any) => boolean; fields?: FieldInput[]; add?: string | false; purpose?: string; accept?: string; wide?: boolean; autoComplete?: string; start?: any; multiple?: boolean }
export type FieldInput = string | Field;

interface Shape { type: FieldType; options?: string[]; required: boolean; item?: any }
/** Works out the control from the same Zod schema the API validates with. */
function describe(json: any, path: string): Shape {
  let node = json; let required = true;
  for (const part of path.split('.')) { required = !!node?.required?.includes(part); node = node?.properties?.[part]; }
  const n = node?.anyOf && !node.anyOf.some((x: any) => x.type === 'string') ? node.anyOf[0] : node;
  if (!n) return { type: 'text', required };
  if (n.enum) return { type: 'select', options: n.enum, required };
  if (n.type === 'boolean') return { type: 'switch', required };
  if (n.type === 'integer' || n.type === 'number') return { type: 'number', required };
  if (n.type === 'array') return { type: n.items?.enum ? 'multi' : n.items?.type === 'object' ? 'rows' : 'tags', options: n.items?.enum, required, item: n.items };
  if (n.anyOf) return { type: 'money', required };
  if (n.pattern?.includes('\\d{4}-\\d{2}-\\d{2}$')) return { type: 'date', required };
  if (n.format === 'date-time') return { type: 'datetime', required };
  return { type: (n.maxLength ?? 0) > 300 ? 'textarea' : 'text', required };
}
const schemaJson = new WeakMap<object, any>();
const jsonOf = (s: z.ZodType): any => { let j = schemaJson.get(s); if (!j) { j = z.toJSONSchema(s, { io: 'input', unrepresentable: 'any' }); schemaJson.set(s, j); } return j; };

interface Ctx { values: any; errors: Record<string, string>; json: any; id: string; change: (path: string, v: unknown) => void; blur: (path: string) => void }
const FormContext = createContext<Ctx | null>(null);
const useForm = (): Ctx => useContext(FormContext)!;
const spec = (f: FieldInput): Field => (typeof f === 'string' ? { name: f } : f);
const nameOf = (f: Field): string => f.label ?? toLabel(f.name.split('.').pop()!.replace(/Id$/, ''));

export function FieldView({ field, prefix = '', json }: { field: FieldInput; prefix?: string; json?: any }) {
  const form = useForm(); const f = spec(field); const path = prefix + f.name; const shape = describe(json ?? form.json, f.name); const type = f.type ?? (f.entity ? 'entity' : shape.type === 'money' && /(rate|pct|share)$/i.test(f.name) ? 'percent' : shape.type);
  if (f.show && !f.show(form.values)) return null;
  const id = `${form.id}-${path.replace(/\./g, '-')}`; const error = form.errors[path]; const value = get(form.values, path); const required = shape.required;
  const aria = { id, 'aria-invalid': !!error, 'aria-describedby': cx(error && `${id}-error`, f.help ? `${id}-help` : '') || undefined, 'aria-required': required || undefined };
  const set = (v: unknown) => form.change(path, v); const blur = () => form.blur(path);
  const options = (f.options ?? shape.options ?? []).map((o) => (typeof o === 'string' ? { value: o, label: toLabel(o) } : o));
  const wide = f.wide || ['textarea', 'rows', 'multi', 'tags', 'file'].includes(type);
  const foot = <>{f.help && <p id={`${id}-help`} className="help">{f.help}</p>}{error && <p id={`${id}-error`} className="error"><i className="pi pi-exclamation-circle text-xs" aria-hidden />{error}</p>}</>;
  const title = <>{nameOf(f)}{!required && type !== 'switch' && type !== 'rows' && <span className="font-normal text-ink-3"> (optional)</span>}</>;

  if (type === 'fixed') return <div className="field sm:col-span-2"><p className="font-medium">{value}</p></div>;
  if (type === 'switch') return <div className="field sm:col-span-2"><label htmlFor={id} className="flex items-start gap-2.5 !font-normal"><input {...aria} type="checkbox" className="check mt-0.5" checked={!!value} onChange={(e) => set(e.target.checked)} /><span><span className="font-medium">{nameOf(f)}</span>{f.help && <span className="help block" id={`${id}-help`}>{f.help}</span>}</span></label>{error && <p className="error">{error}</p>}</div>;
  if (type === 'multi') { const list: string[] = value ?? []; return <fieldset className="field sm:col-span-2"><legend className="label mb-1">{title}</legend><div className="flex flex-wrap gap-x-5 gap-y-2">{options.map((o) => <label key={o.value} className="flex items-center gap-2"><input type="checkbox" className="check" checked={list.includes(o.value)} onChange={(e) => set(e.target.checked ? [...list, o.value] : list.filter((x) => x !== o.value))} />{o.label}</label>)}</div>{foot}</fieldset>; }
  if (type === 'rows') {
    const rows: any[] = value ?? [];
    return <fieldset className="field sm:col-span-2"><legend className="label mb-1.5">{nameOf(f)}</legend>
      <div className="grid gap-3">{rows.map((_row, i) => <div key={i} className="flex items-start gap-2 rounded-lg bg-sunk p-3"><div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-2">{(f.fields ?? []).map((c) => <FieldView key={spec(c).name} field={c} prefix={`${path}.${i}.`} json={shape.item} />)}</div><button type="button" className="icon-btn mt-6 text-ink-2" aria-label={`Remove line ${i + 1}`} onClick={() => set(rows.filter((_, x) => x !== i))}><i className="pi pi-trash" aria-hidden /></button></div>)}</div>
      {f.add !== false && <div><Button size="sm" icon="pi-plus" onClick={() => set([...rows, structuredClone(f.start ?? {})])}>{f.add ?? 'Add a line'}</Button></div>}{foot}</fieldset>;
  }
  const control = ((): ReactNode => {
    switch (type) {
      case 'textarea': return <textarea {...aria} className="input" value={value ?? ''} placeholder={f.placeholder} onChange={(e) => set(e.target.value)} onBlur={blur} />;
      case 'select': return <select {...aria} className="input" value={value ?? ''} onChange={(e) => set(e.target.value)} onBlur={blur}>{(!required || !value) && <option value="">{required ? 'Choose one' : 'None'}</option>}{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>;
      case 'entity': return f.entity!.search ? <EntitySearch id={id} invalid={!!error} entity={f.entity!} value={value} values={form.values} onChange={set} placeholder={f.placeholder} /> : <EntitySelect aria={aria} entity={f.entity!} value={value} values={form.values} required={required} onChange={set} onBlur={blur} />;
      case 'file': return <FileField id={id} value={value} purpose={f.purpose ?? 'OTHER'} accept={f.accept} onChange={set} />;
      case 'tags': return <textarea {...aria} className="input !min-h-16" value={Array.isArray(value) ? value.join(', ') : (value ?? '')} placeholder={f.placeholder} onChange={(e) => set(e.target.value)} onBlur={() => { if (typeof value === 'string') set(splitTags(value)); blur(); }} />;
      case 'money': case 'percent': return <div className="relative"><span aria-hidden className={cx('absolute top-1/2 -translate-y-1/2 text-ink-2', type === 'money' ? 'left-3' : 'right-3')}>{type === 'money' ? '₹' : '%'}</span><input {...aria} className={cx('input num', type === 'money' ? '!pl-7' : '!pr-8')} inputMode="decimal" value={value ?? ''} placeholder={f.placeholder} onChange={(e) => set(e.target.value)} onBlur={blur} /></div>;
      default: return <input {...aria} className={cx('input', type === 'number' && 'num')} type={{ date: 'date', datetime: 'datetime-local', password: 'password', email: 'email', tel: 'tel' }[type as string] ?? 'text'} inputMode={type === 'number' ? 'decimal' : undefined} autoComplete={f.autoComplete ?? 'off'} value={type === 'datetime' && value ? localStamp(value) : (value ?? '')} placeholder={f.placeholder} onChange={(e) => set(type === 'datetime' ? (e.target.value ? new Date(e.target.value).toISOString() : '') : e.target.value)} onBlur={blur} />;
    }
  })();
  return <div className={cx('field', wide && 'sm:col-span-2')}><label htmlFor={id}>{title}</label>{control}{foot}</div>;
}
const localStamp = (iso: string): string => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };
const splitTags = (s: string): string[] => s.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
const pathOf = (e: Entity, values: any): string | null => (typeof e.path === 'function' ? e.path(values) : e.path);
const queryOf = (e: Entity, values: any): Query => (typeof e.query === 'function' ? e.query(values) : e.query ?? {});

function EntitySelect({ aria, entity, value, values, required, onChange, onBlur }: { aria: object; entity: Entity; value: any; values: any; required: boolean; onChange: (v: string) => void; onBlur: () => void }) {
  const { data, loading, error } = useApi<Page<any> | any[]>(pathOf(entity, values), { ...queryOf(entity, values), pageSize: 100 }); const rows = Array.isArray(data) ? data : data?.data ?? []; const key = entity.value ?? 'id';
  useEffect(() => { if (required && !value && rows.length === 1) onChange(get(rows[0], key)); }); // one choice is no choice
  return <select {...aria} className="input" value={value ?? ''} onChange={(e) => onChange(e.target.value)} onBlur={onBlur}><option value="">{loading ? 'Loading…' : error ? 'Could not load the list' : rows.length ? (required ? 'Choose one' : 'None') : 'Nothing to choose from yet'}</option>{rows.map((r) => <option key={get(r, key)} value={get(r, key)}>{entity.label(r)}{entity.hint ? ` (${entity.hint(r)})` : ''}</option>)}</select>;
}
function EntitySearch({ id, invalid, entity, value, values, onChange, placeholder }: { id: string; invalid: boolean; entity: Entity; value: any; values: any; onChange: (v: string) => void; placeholder?: string }) {
  const { client } = useSession(); const box = useRef<AutoComplete>(null); const [rows, setRows] = useState<any[]>([]); const [picked, setPicked] = useState<any>(null); const key = entity.value ?? 'id';
  const shown = value ? (picked && get(picked, key) === value ? picked : entity.initial?.(values) ?? '') : picked ?? '';
  return <AutoComplete ref={box} inputId={id} value={shown} suggestions={rows} delay={250} minLength={0} onFocus={(e) => box.current?.search(e, '', 'dropdown')} showEmptyMessage emptyMessage="No match. Try another word." placeholder={placeholder ?? 'Type to search'} appendTo={typeof document === 'undefined' ? undefined : document.body}
    field="__label" itemTemplate={(r: any) => <span className="block"><span className="block">{entity.label(r)}</span>{entity.hint && <span className="block text-sm text-ink-2">{entity.hint(r)}</span>}</span>}
    completeMethod={async (e) => { const path = pathOf(entity, values); if (!path) { setRows([]); return; } try { const p = await client.get<Page<any> | any[]>(path, { ...queryOf(entity, values), q: e.query || undefined, pageSize: 20 }); setRows((Array.isArray(p) ? p : p.data).map((r) => ({ ...r, __label: entity.label(r) }))); } catch { setRows([]); } }}
    onChange={(e) => { setPicked(e.value); onChange(e.value && typeof e.value === 'object' ? get(e.value, key) : ''); }} pt={{ input: { root: { className: 'input', 'aria-invalid': invalid } as any } }} />;
}
export function FileField({ id, value, purpose, accept = 'image/jpeg,image/png,image/webp,application/pdf', onChange }: { id: string; value?: string; purpose: string; accept?: string; onChange: (id: string) => void }) {
  const { client } = useSession(); const [name, setName] = useState('');
  const up = useAction(async (chosen: File) => { const file = ['PRODUCT_IMAGE', 'LOGO'].includes(purpose) ? await smallImage(chosen) : chosen; if (file.size > 10 * 1024 * 1024) throw new Error('The file is larger than 10 MB. Choose a smaller one.'); const r = await client.upload(file, purpose, file.name); setName(file.name); onChange(r.id); });
  return <div className="grid gap-1.5"><div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-line-strong p-3"><input id={id} type="file" accept={accept} className="max-w-full text-[.9375rem] file:mr-3 file:rounded-md file:border file:border-solid file:border-line-strong file:bg-panel file:px-3 file:py-1.5 file:font-medium file:text-ink" onChange={(e) => { const f = e.target.files?.[0]; if (f) void up.run(f); }} />{up.busy ? <span role="status" className="text-ink-2"><i className="pi pi-spinner mr-1.5 animate-spin" aria-hidden />Uploading</span> : value ? <span className="text-good"><i className="pi pi-check mr-1.5" aria-hidden />{name || 'File attached'}</span> : <span className="text-sm text-ink-2">PDF, JPG, PNG or WebP, up to 10 MB</span>}</div>{up.error && <p className="error text-bad">{up.error.message}</p>}</div>;
}

export interface FormProps { schema: z.ZodType; fields: FieldInput[]; defaults?: any; submit: string; onSubmit: (values: any) => Promise<unknown>; onCancel?: () => void; draft?: string; intro?: ReactNode; children?: (values: any, change: (path: string, v: unknown) => void) => ReactNode; footer?: 'sticky' | 'plain'; editing?: boolean; columns?: 1 | 2 }
/** Validates with the shared schema on blur and on submit, then shows whatever the server still objects to next to the field. */
export function SchemaForm({ schema, fields, defaults, submit, onSubmit, onCancel, draft, intro, children, footer = 'plain', editing, columns = 2 }: FormProps) {
  const id = useId().replace(/:/g, ''); const json = useMemo(() => jsonOf(schema), [schema]); const ref = useRef<HTMLFormElement>(null);
  const start = useMemo(() => { const base: any = { ...(defaults ?? {}) }; for (const [k, p] of Object.entries<any>(json.properties ?? {})) { if (base[k] === undefined && p.default !== undefined) base[k] = p.default; if (typeof base[k] === 'string' && base[k].length > 10 && describe(json, k).type === 'date') base[k] = base[k].slice(0, 10); } return base; }, [defaults, json]);
  const [values, setValues] = useState<any>(start); const [errors, setErrors] = useState<Record<string, string>>({}); const touched = useRef(new Set<string>());
  const saved = useDraft(draft ?? null, values, (v) => setValues((now: any) => ({ ...now, ...(v as any) })));
  const first = useRef(start); useEffect(() => { if (first.current !== start) { first.current = start; setValues(start); } }, [start]);
  const tidy = (v: any): any => { const walk = (x: any, orig: any): any => Array.isArray(x) ? x.map((i) => walk(i, undefined)) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).flatMap(([k, y]) => { if (y === null || y === undefined) return []; if (y === '') return editing && typeof orig?.[k] === 'string' && orig[k] ? [[k, '']] : []; const w = walk(y, orig?.[k]); return w && typeof w === 'object' && !Array.isArray(w) && !Object.keys(w).length ? [] : [[k, w]]; })) : x; return walk(v, start); };
  const prepared = (v: any): any => { let out = tidy(v); for (const f of fields.map(spec)) if ((f.type ?? describe(json, f.name).type) === 'tags' && get(out, f.name) !== undefined) { const v0 = get(out, f.name); const list = typeof v0 === 'string' ? splitTags(v0) : v0; out = setPath(out, f.name, /integer|number/.test(describe(json, f.name).item?.type ?? '') ? list.map(Number) : list); } return out; };
  const check = (v: any): Record<string, string> => { const r = schema.safeParse(prepared(v)); const out: Record<string, string> = {}; if (!r.success) for (const i of r.error.issues) { const p = i.path.join('.'); out[p] ??= i.code === 'invalid_type' && /undefined|nan/i.test(i.message) ? 'This field is required' : /^Invalid (option|input)/.test(i.message) ? (get(prepared(v), p) === undefined ? 'This field is required' : 'Check this value') : i.message; } return out; };
  const action = useAction(async () => {
    const e = check(values); setErrors(e);
    if (Object.keys(e).length) { setTimeout(() => ref.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()); return; }
    try { await onSubmit(schema.parse(prepared(values))); saved.discard(); } catch (x) {
      const list = x instanceof ApiError && Array.isArray(x.details) ? (x.details as { path?: string; message?: string }[]).filter((d) => d.path && d.message) : [];
      if (list.length) { setErrors(Object.fromEntries(list.map((d) => [d.path!, d.message!]))); if (list.every((d) => fields.some((f) => d.path!.startsWith(spec(f).name)))) return; }
      throw x;
    }
  });
  const ctx: Ctx = { values, errors, json, id, change: (p, v) => { touched.current.add(p); setValues((s: any) => setPath(s, p, v)); setErrors((s) => (s[p] ? Object.fromEntries(Object.entries(s).filter(([k]) => k !== p)) : s)); }, blur: (p) => { if (!touched.current.has(p)) return; const m = check(values)[p]; setErrors((s) => (m ? { ...s, [p]: m } : Object.fromEntries(Object.entries(s).filter(([k]) => k !== p)))); } };
  const orphan = Object.entries(errors).filter(([k]) => !fields.some((f) => k === spec(f).name || k.startsWith(`${spec(f).name}.`)));
  return (
    <FormContext.Provider value={ctx}>
      <form ref={ref} method="post" noValidate className="grid gap-5" onSubmit={(e: FormEvent) => { e.preventDefault(); e.stopPropagation(); void action.run(); }}>
        {intro && <div className="text-ink-2">{intro}</div>}
        <div className={cx('grid gap-x-4 gap-y-4', columns === 2 && 'sm:grid-cols-2')}>{fields.map((f) => <FieldView key={spec(f).name} field={f} />)}</div>
        {children?.(values, ctx.change)}
        {orphan.length > 0 && <Notice tone="bad" title="Check these points"><ul>{orphan.map(([k, m]) => <li key={k}>{k ? `${toLabel(k.split('.').pop())}: ` : ''}{m}</li>)}</ul></Notice>}
        {action.error && <Notice tone="bad" title={action.error.message} />}
        <div className={cx('flex flex-wrap justify-end gap-2.5', footer === 'sticky' && 'sticky -bottom-5 -mx-5 border-t border-line bg-panel px-5 py-3.5')}>{onCancel && <Button onClick={onCancel}>Cancel</Button>}<Button type="submit" tone="primary" busy={action.busy} className={columns === 1 && !onCancel && footer !== 'sticky' ? 'flex-1' : undefined}>{submit}</Button></div>
      </form>
    </FormContext.Provider>
  );
}
