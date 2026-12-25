import { useState } from 'react';
import { View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { useColors } from './theme';

export type Bead = 'done' | 'now' | 'next';
/** Two strands that cross between the dots and close around the first and the last one, like the border of a kolam. */
export function strandPaths(count: number, w: number, h: number): string[] {
  const mid = h / 2; const lift = h / 2 - 3; const f = (n: number) => n.toFixed(1); const cells: string[] = [];
  for (let i = 0; i < count; i++) {
    const [l, c, r] = [i * w + 3, i * w + w / 2, (i + 1) * w - 3]; const [start, end] = [i === 0 ? l : i * w, i === count - 1 ? r : (i + 1) * w]; const both: string[] = [];
    for (const s of [-1, 1]) both.push(`M${f(start)} ${f(mid)}C${i === 0 ? `${f(start)} ${f(mid + s * lift * 0.62)}` : `${f(start + w * 0.12)} ${f(mid + s * lift * 0.6)}`} ${f(c - w * 0.22)} ${f(mid + s * lift)} ${f(c)} ${f(mid + s * lift)}`
      + `C${f(c + w * 0.22)} ${f(mid + s * lift)} ${i === count - 1 ? `${f(end)} ${f(mid + s * lift * 0.62)}` : `${f(end - w * 0.12)} ${f(mid + s * lift * 0.6)}`} ${f(end)} ${f(mid)}`);
    cells.push(both.join(''));
  }
  return cells;
}
/** The day as one kolam border: the line is drawn as far as the work is done, and turmeric marks the stop you are on. */
export function Strand({ beads, label }: { beads: Bead[]; label: string }) {
  const c = useColors(); const [width, setWidth] = useState(0); const shown = beads.slice(0, 14); const w = Math.min(64, width / Math.max(1, shown.length)); const h = Math.min(44, w * 0.9);
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={label} style={{ height: 44, justifyContent: 'center' }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {width > 0 && shown.length > 0 && (
        <Svg width={w * shown.length} height={h}>
          {strandPaths(shown.length, w, h).map((d, i) => <Path key={i} d={d} fill="none" stroke={shown[i] === 'next' ? c.kolamDim : c.kolam} strokeOpacity={shown[i] === 'next' ? 0.6 : 1} strokeWidth={shown[i] === 'next' ? 1.5 : 2.5} strokeLinecap="round" />)}
          {shown.map((b, i) => <Circle key={i} cx={i * w + w / 2} cy={h / 2} r={b === 'now' ? 6 : b === 'done' ? 3.5 : 3} fill={b === 'now' ? c.turmeric : b === 'done' ? c.kolam : c.kolamDim} />)}
        </Svg>
      )}
    </View>
  );
}
