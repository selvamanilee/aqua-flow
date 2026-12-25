import type { Response } from 'express';

/** Cells starting with a formula character are neutralised so that a spreadsheet never executes exported data. */
const cell = (v: unknown): string => {
  let s = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : typeof v === 'object' && !('toFixed' in (v as object)) ? JSON.stringify(v) : String(v);
  if (/^[=+@\t\r]|^-(?!\d+(\.\d+)?$)/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export function toCsv(rows: Record<string, unknown>[], columns = Object.keys(rows[0] ?? {})): string {
  return '\uFEFF' + [columns.join(','), ...rows.map((r) => columns.map((c) => cell(r[c])).join(','))].join('\r\n') + '\r\n';
}
export function sendCsv(res: Response, name: string, rows: Record<string, unknown>[], columns?: string[]): string {
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name.replace(/[^\w.-]/g, '_')}.csv"`, 'Cache-Control': 'private, no-store' });
  return toCsv(rows, columns);
}
