import { z } from 'zod';

export const uuid = z.uuid();
export const money = z.union([z.string(), z.number()]).transform((v) => (typeof v === 'number' ? v.toFixed(2) : v.trim())).pipe(z.string().regex(/^\d{1,11}(\.\d{1,2})?$/, 'Enter an amount such as 250 or 249.50'));
export const positiveMoney = money.refine((v) => Number(v) > 0, 'Enter an amount greater than zero');
export const rate = z.union([z.string(), z.number()]).transform(String).pipe(z.string().regex(/^\d{1,3}(\.\d{1,2})?$/, 'Enter a percentage')).refine((v) => Number(v) <= 100, 'A percentage cannot exceed 100');
export const quantity = z.coerce.number().int('Enter a whole number').min(1, 'Enter at least 1').max(1_000_000);
export const count = z.coerce.number().int('Enter a whole number').min(0).max(10_000_000);
export const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD').refine((v) => { const d = new Date(`${v}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v); }, 'Enter a valid date');
export const text = (max = 200) => z.string().trim().min(1, 'This field is required').max(max, `Keep this under ${max} characters`);
export const optionalText = (max = 1000) => z.string().trim().max(max, `Keep this under ${max} characters`).optional();
export const phone = z.string().trim().transform((v) => v.replace(/[\s()-]/g, '')).pipe(z.string().regex(/^\+?[1-9]\d{9,14}$/, 'Enter a valid phone number'));
export const email = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address'));
export const postalCode = z.string().trim().regex(/^[1-9]\d{5}$/, 'Enter a 6-digit PIN code');
export const latitude = z.coerce.number().min(-90).max(90);
export const longitude = z.coerce.number().min(-180).max(180);
export const reason = z.object({ reason: text(500) });
export const optionalReason = z.object({ reason: optionalText(500) });
export const active = z.boolean();

export const address = z.object({
  line1: text(200), line2: optionalText(200), landmark: optionalText(200), city: text(100), state: text(100), postalCode, country: z.string().length(2).default('IN'),
  latitude: latitude.optional(), longitude: longitude.optional(),
});
export const contactAddress = address.extend({ contactName: text(120), phone });

/** Query strings: `?page=1&pageSize=20&sort=-createdAt&q=text&filter_status=ACTIVE,DRAFT&from=2026-01-01&to=2026-01-31` */
export const listQuery = z.looseObject({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  sort: z.string().regex(/^-?[a-zA-Z]+$/).optional(),
  q: z.string().trim().max(100).optional(),
  from: isoDay.optional(),
  to: isoDay.optional(),
});
export type ListQuery = z.infer<typeof listQuery>;
export const dateRange = z.object({ from: isoDay.optional(), to: isoDay.optional() });
