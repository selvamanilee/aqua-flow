'use client';
import { CSSProperties, useMemo } from 'react';

type Cell = readonly [x: number, y: number];
/** A diamond of dots, the classic doorstep layout: diamond(2) is 1-3-1, diamond(4) is 1-3-5-7-5-3-1. */
export const diamond = (n: number): Cell[] => { const out: Cell[] = []; for (let y = 1 - n; y < n; y++) for (let x = 1 - n + Math.abs(y); x < n - Math.abs(y); x++) out.push([x + n - 1, y + n - 1]); return out; };

/**
 * Draws a sikku kolam: one line that loops around every dot and never touches it. The line travels diagonally through the
 * midpoints of the cell edges and turns back wherever there is no neighbouring dot.
 */
export function kolamPaths(cells: readonly Cell[]): string[] {
  const has = new Set(cells.map(([x, y]) => `${x},${y}`)); const seen = new Set<string>(); const out: string[] = [];
  const cellAt = (x: number, y: number): boolean => has.has(`${(x - 1) / 2},${(y - 1) / 2}`);
  const turn = (x: number, y: number, dx: number, dy: number): [number, number] => (x % 2 === 0 ? (cellAt(x + dx, y) ? [dx, dy] : [-dx, dy]) : cellAt(x, y + dy) ? [dx, dy] : [dx, -dy]);
  const segment = (x: number, y: number, dx: number, dy: number): string => [`${x},${y}`, `${x + dx},${y + dy}`].sort().join('|');
  for (const [cx, cy] of cells) for (const [sx, sy, sdx, sdy] of [[2 * cx, 2 * cy + 1, 1, -1], [2 * cx, 2 * cy + 1, 1, 1], [2 * cx + 2, 2 * cy + 1, -1, -1], [2 * cx + 2, 2 * cy + 1, -1, 1]]) {
    if (seen.has(segment(sx, sy, sdx, sdy))) continue;
    const pts: { x: number; y: number; tx: number; ty: number }[] = []; let [x, y, dx, dy] = [sx, sy, sdx, sdy];
    for (let guard = 0; guard < 10_000; guard++) {
      seen.add(segment(x, y, dx, dy)); const [px, py] = [dx, dy]; x += dx; y += dy; [dx, dy] = turn(x, y, dx, dy);
      const len = Math.hypot(px + dx, py + dy); pts.push({ x, y, tx: (px + dx) / len, ty: (py + dy) / len });
      if (x === sx && y === sy && dx === sdx && dy === sdy) break;
    }
    const k = 0.62; const f = (n: number): string => n.toFixed(2); const last = pts[pts.length - 1];
    out.push(`M${f(last.x)} ${f(last.y)}` + pts.map((p, i) => { const q = pts[(i + pts.length - 1) % pts.length]; return `C${f(q.x + q.tx * k)} ${f(q.y + q.ty * k)} ${f(p.x - p.tx * k)} ${f(p.y - p.ty * k)} ${f(p.x)} ${f(p.y)}`; }).join('') + 'Z');
  }
  return out;
}
export function Kolam({ size = 2, cells, className, stroke = 0.16, dot = 0.2, animate, loop, style, title }: { size?: number; cells?: readonly Cell[]; className?: string; stroke?: number; dot?: number; animate?: boolean; loop?: boolean; style?: CSSProperties; title?: string }) {
  const shape = useMemo(() => cells ?? diamond(size), [cells, size]); const paths = useMemo(() => kolamPaths(shape), [shape]);
  const w = 2 * (Math.max(...shape.map((c) => c[0])) + 1); const h = 2 * (Math.max(...shape.map((c) => c[1])) + 1); const pad = 0.4;
  return (
    <svg viewBox={`${-pad} ${-pad} ${w + 2 * pad} ${h + 2 * pad}`} className={className} style={style} role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true} fill="none">
      {shape.map(([x, y]) => <circle key={`${x},${y}`} cx={2 * x + 1} cy={2 * y + 1} r={dot} fill="var(--turmeric)" />)}
      {paths.map((d, i) => <path key={i} d={d} stroke="currentColor" strokeWidth={stroke} strokeLinejoin="round" pathLength={1} strokeDasharray={animate || loop ? 1.1 : undefined}
        style={animate || loop ? { animation: `draw ${loop ? 1.8 : 2.6}s cubic-bezier(.5,.1,.3,1) ${i * 0.15}s ${loop ? 'infinite' : 'both'}` } : undefined} />)}
    </svg>
  );
}
/** The mark: one line around five drops. */
export const Mark = ({ className = 'h-8 w-8' }: { className?: string }) => <Kolam size={2} className={className} stroke={0.34} dot={0.34} />;
export const Wordmark = ({ product }: { product?: string }) => <span className="inline-flex items-center gap-2.5"><Mark /><span className="text-[1.3125rem] leading-none font-semibold" style={{ fontStretch: '118%' }}>AquaFlow</span>{product && <span className="text-[.9375rem] opacity-80 self-end leading-tight">{product}</span>}</span>;
