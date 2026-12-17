import { useState } from 'react';
import { Text, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Line, Path, Stop } from 'react-native-svg';

import { C, T } from '@/lib/theme';

export type Point = { x: number; y: number };

// Line chart over time with a soft fill. x is a timestamp in ms.
export function LineChart({
  points,
  height = 160,
  color = C.volt,
  format = (n: number) => String(Math.round(n)),
  xLabel,
}: {
  points: Point[];
  height?: number;
  color?: string;
  format?: (n: number) => string;
  xLabel?: (x: number) => string;
}) {
  const [w, setW] = useState(0);
  const onLayout = (e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width);
  if (points.length === 0) return <View style={{ height }} onLayout={onLayout} />;
  const padL = 36;
  const padB = xLabel ? 18 : 4;
  const padT = 8;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  let minY = Math.min(...ys);
  let maxY = Math.max(...ys);
  if (minY === maxY) {
    minY -= 1;
    maxY += 1;
  }
  const span = maxY - minY;
  minY -= span * 0.1;
  maxY += span * 0.1;
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs) === minX ? minX + 1 : Math.max(...xs);
  const iw = Math.max(1, w - padL - 6);
  const ih = height - padB - padT;
  const sx = (x: number) => padL + ((x - minX) / (maxX - minX)) * iw;
  const sy = (y: number) => padT + (1 - (y - minY) / (maxY - minY)) * ih;
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join(' ');
  const area = `${d} L${sx(points[points.length - 1].x)},${padT + ih} L${sx(points[0].x)},${padT + ih} Z`;
  const ticks = [maxY - span * 0.1, (maxY + minY) / 2, minY + span * 0.1];
  const last = points[points.length - 1];
  return (
    <View style={{ height }} onLayout={onLayout}>
      {w > 0 ? (
        <Svg width={w} height={height}>
          <Defs>
            <LinearGradient id="fill" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={color} stopOpacity={0.25} />
              <Stop offset="1" stopColor={color} stopOpacity={0} />
            </LinearGradient>
          </Defs>
          {ticks.map((t, i) => (
            <Line key={i} x1={padL} x2={w} y1={sy(t)} y2={sy(t)} stroke={C.border} strokeDasharray="3 4" />
          ))}
          <Path d={area} fill="url(#fill)" />
          <Path d={d} stroke={color} strokeWidth={2.5} fill="none" strokeLinejoin="round" strokeLinecap="round" />
          {points.length < 40 ? points.map((p, i) => <Circle key={i} cx={sx(p.x)} cy={sy(p.y)} r={2.5} fill={color} />) : null}
          <Circle cx={sx(last.x)} cy={sy(last.y)} r={5} fill={color} stroke={C.bg} strokeWidth={2} />
        </Svg>
      ) : null}
      {w > 0
        ? ticks.map((t, i) => (
            <Text key={i} style={[T.small, T.num, { position: 'absolute', left: 0, top: sy(t) - 8, fontSize: 10, color: C.textFaint }]}>
              {format(t)}
            </Text>
          ))
        : null}
      {w > 0 && xLabel ? (
        <>
          <Text style={[T.small, { position: 'absolute', left: padL, bottom: 0, fontSize: 10, color: C.textFaint }]}>{xLabel(minX)}</Text>
          <Text style={[T.small, { position: 'absolute', right: 0, bottom: 0, fontSize: 10, color: C.textFaint }]}>{xLabel(maxX)}</Text>
        </>
      ) : null}
    </View>
  );
}

// Vertical bars, e.g. workouts per week.
export function ColumnChart({ values, labels, height = 90, highlightLast = true }: { values: number[]; labels?: string[]; height?: number; highlightLast?: boolean }) {
  const max = Math.max(1, ...values);
  return (
    <View style={{ gap: 6 }}>
      <View style={{ height, flexDirection: 'row', alignItems: 'flex-end', gap: 5 }}>
        {values.map((v, i) => (
          <View key={i} style={{ flex: 1, alignItems: 'center', justifyContent: 'flex-end', height }}>
            {v ? <Text style={[T.num, { fontSize: 10, color: C.textDim, marginBottom: 3 }]}>{v}</Text> : null}
            <View
              style={{
                width: '100%',
                height: Math.max(3, (v / max) * (height - 16)),
                borderRadius: 4,
                backgroundColor: v === 0 ? C.surface3 : highlightLast && i === values.length - 1 ? C.volt : 'rgba(200,245,96,0.45)',
              }}
            />
          </View>
        ))}
      </View>
      {labels && labels.length ? (
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          {[labels[0], labels[Math.floor(labels.length / 2)], labels[labels.length - 1]].map((l, i) => (
            <Text key={i} style={{ fontSize: 10, color: C.textFaint }}>
              {l}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

// Horizontal bars with labels, e.g. sets per muscle.
export function BarList({ items, max, color = C.volt, format = (n: number) => String(n) }: { items: { label: string; value: number; sub?: string }[]; max?: number; color?: string; format?: (n: number) => string }) {
  const m = max ?? Math.max(1, ...items.map((i) => i.value));
  return (
    <View style={{ gap: 10 }}>
      {items.map((it) => (
        <View key={it.label} style={{ gap: 5 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={[T.body, { fontSize: 14 }]}>{it.label}</Text>
            <Text style={[T.num, { fontSize: 14, color: C.text, fontWeight: '700' }]}>{format(it.value)}</Text>
          </View>
          <View style={{ height: 8, borderRadius: 4, backgroundColor: C.surface3, overflow: 'hidden' }}>
            <View style={{ width: `${Math.min(100, (it.value / m) * 100)}%`, height: 8, borderRadius: 4, backgroundColor: color }} />
          </View>
        </View>
      ))}
    </View>
  );
}
