'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { cx, inr, number, shortDate } from './format';

const compact = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 });
const niceMax = (v: number): number => { if (v <= 0) return 4; const p = 10 ** Math.floor(Math.log10(v)); return ([1, 2, 2.5, 4, 5, 10].find((m) => m * p >= v) ?? 10) * p; };

/** One measure over time or by group: thin columns on one axis, a value on hover or focus, and the same numbers as a table. */
export function Columns({ points, kind, title, height = 220 }: { points: { label: string; value: string | number }[]; kind: 'money' | 'int'; title: string; height?: number }) {
  const box = useRef<HTMLDivElement>(null); const [w, setW] = useState(640); const [at, setAt] = useState<number | null>(null); const [asTable, setTable] = useState(false); const id = useId();
  useEffect(() => { if (!box.current) return; const o = new ResizeObserver(([e]) => setW(Math.max(260, e.contentRect.width))); o.observe(box.current); return () => o.disconnect(); }, [asTable]);
  const show = (v: string | number): string => (kind === 'money' ? inr(v) : number(v)); const name = (l: string): string => (/^\d{4}-\d{2}-\d{2}$/.test(l) ? shortDate(l) : l);
  const values = points.map((p) => Number(p.value)); const max = niceMax(Math.max(0, ...values)); const left = 46; const bottom = 24; const top = 10; const plot = height - bottom - top; const band = (w - left) / Math.max(1, points.length); const bar = Math.min(24, Math.max(3, band - Math.max(2, band * 0.3)));
  const y = (v: number): number => top + plot - (v / max) * plot; const every = Math.max(1, Math.ceil(points.length / Math.max(2, Math.floor((w - left) / 84)))); const peak = values.indexOf(Math.max(...values)); const lit = at ?? null;
  const toggle = <button type="button" className="link text-[.9063rem]" onClick={() => setTable(!asTable)}>{asTable ? 'Show chart' : 'Show as table'}</button>;
  return (
    <figure className="grid gap-2" aria-labelledby={id}><figcaption id={id} className="flex flex-wrap items-baseline justify-between gap-2"><span className="text-[1.0625rem] font-semibold">{title}</span>{toggle}</figcaption>
      {asTable ? <div className="max-h-72 overflow-auto"><table className="data"><thead><tr><th scope="col">Period</th><th scope="col" className="end">Value</th></tr></thead><tbody>{points.map((p) => <tr key={p.label}><td>{name(p.label)}</td><td className="end">{show(p.value)}</td></tr>)}</tbody></table></div>
        : <div ref={box} className="relative overflow-hidden" onMouseLeave={() => setAt(null)}><svg width={w} height={height} role="img" aria-label={`${title}. Highest: ${points[peak] ? `${show(points[peak].value)} on ${name(points[peak].label)}` : 'no data'}.`} className="block overflow-visible">
          {[0, 0.5, 1].map((t) => <g key={t}><line x1={left} x2={w} y1={y(max * t)} y2={y(max * t)} stroke={t ? 'var(--line)' : 'var(--line-strong)'} /><text x={left - 8} y={y(max * t) + 4} textAnchor="end" fontSize="12.5" fill="var(--ink-2)" className="num">{max * t >= 10_000 ? compact.format(max * t) : number(max * t)}</text></g>)}
          {points.map((p, i) => { const v = Number(p.value); const x = left + i * band + (band - bar) / 2; const h = Math.max(v > 0 ? 2 : 0, y(0) - y(v)); const r = Math.min(4, bar / 2, h); return <g key={p.label}>{h > 0 && <path d={`M${x} ${y(0)}v${-(h - r)}q0 ${-r} ${r} ${-r}h${bar - 2 * r}q${r} 0 ${r} ${r}v${h - r}z`} fill="var(--chart)" opacity={lit === null || lit === i ? 1 : 0.45} />}<rect x={left + i * band} y={top} width={band} height={plot} fill="transparent" onMouseEnter={() => setAt(i)} onClick={() => setAt(i)} />{i % every === 0 && <text x={left + i * band + band / 2} y={height - 6} textAnchor="middle" fontSize="12.5" fill="var(--ink-2)">{name(p.label).replace(/^\w+, /, '').slice(0, 14)}</text>}</g>; })}
        </svg>{lit !== null && points[lit] && <div role="status" className="pointer-events-none absolute top-0 rounded-md bg-ink px-2.5 py-1.5 text-sm text-page" style={{ left: Math.min(w - 132, Math.max(0, left + lit * band - 40)) }}><span className="num block font-semibold">{show(points[lit].value)}</span><span className="opacity-80">{name(points[lit].label)}</span></div>}
          {values.every((v) => v === 0) && <p className={cx('absolute inset-0 grid place-items-center text-ink-2')}>No values in this period yet</p>}</div>}
    </figure>
  );
}
/** Stock, credit or visits used: how full something is, with the numbers beside it. */
export function Level({ value, max, label, tone = 'water' }: { value: number; max: number; label: string; tone?: 'water' | 'warn' | 'bad' }) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  return <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} className="h-2 w-full overflow-hidden rounded-full bg-sunk"><div className={cx('h-full rounded-full', { water: 'bg-water', warn: 'bg-warn', bad: 'bg-bad' }[tone])} style={{ width: `${pct}%` }} /></div>;
}
