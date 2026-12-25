'use client';
import { cx } from '@aquaflow/ui';
import { DAYS } from './often';
export function Weekdays({ value, onChange }: { value: number[]; onChange: (v: number[]) => void }) {
  return <div role="group" aria-label="Weekdays" className="flex flex-wrap gap-2">{[1, 2, 3, 4, 5, 6, 0].map((d) => { const on = value.includes(d); return <button key={d} type="button" aria-pressed={on} aria-label={DAYS[d]} onClick={() => onChange(on ? value.filter((x) => x !== d) : [...value, d])} className={cx('h-11 min-w-14 rounded-md border px-3 font-semibold', on ? 'border-water bg-water text-on-water' : 'border-line-strong hover:bg-sunk')}>{DAYS[d].slice(0, 3)}</button>; })}</div>;
}
