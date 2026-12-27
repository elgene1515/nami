// Stage 4 charts on the phone, drawn with react-native-svg and plain views: the
// same shapes, colours and words as the web's (apps/web/src/charts.tsx), from
// the shared design tokens. Every slice or bar also shows its name and amount
// as text, so colour is never the only key.
import { DONUT, ICONS, donutArcs, type IconName } from '@nami/shared/design';
import { WEEK_START_TEXT, monthLabel, monthNet, percent, type DonutView, type LimitLevel, type MonthFlow, type Part } from '@nami/shared';
import { useRef, type ComponentRef, type ReactNode } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Line, Path } from 'react-native-svg';
import { peso } from './format';
import { Button, Card } from './kit';
import { useTheme } from './theme';

/** A line icon; decorative, the button next to it carries the words (accessibilityLabel). */
export function Icon({ name, size = 22, color }: { name: IconName; size?: number; color?: string }) {
  const { c } = useTheme();
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" accessibilityElementsHidden importantForAccessibility="no">
      <Path d={ICONS[name]} fill="none" stroke={color ?? c.text} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

export function ChartCard({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  const { c } = useTheme();
  return (
    <Card style={{ padding: 14 }}>
      <Text style={{ color: c.text, fontSize: 17, fontWeight: '700' }} accessibilityRole="header">
        {title}
      </Text>
      {note ? <Text style={{ color: c.muted, fontSize: 13, marginTop: 2 }}>{note}</Text> : null}
      <View style={{ marginTop: 10 }}>{children}</View>
    </Card>
  );
}

/**
 * The Home donut, "Where your money is": the parts around a ring, a figure in
 * the middle, the legend under it. With switches (2026-12-26): every legend
 * row is a switch (on = shown in the chart), at least 44 points tall, that
 * switches its part off or back on; tapping a slice switches it off too. A
 * part switched off is struck through, its swatch hollow and "(hidden)" is in
 * its spoken label, so colour is never the only sign; it has no slice, and
 * the centre and shares come from the parts still shown
 * (packages/shared/src/donut.ts); Home's top card follows the same switches.
 * After each switch the new centre and net worth are said (queued behind the
 * switch's own "on"/"off" on iOS), and after Show all the screen reader moves
 * to the first row, as the button it was on goes away.
 */
export function ToggleDonut({
  view,
  label,
  onToggle,
  onShowAll,
}: {
  view: DonutView;
  label: string;
  /** Switches a part; returns the new view (its centre is said to screen readers). */
  onToggle: (key: string) => DonutView;
  /** Every part on again; returns the new view. */
  onShowAll: () => DonutView;
}) {
  const { c, chart } = useTheme();
  const firstRow = useRef<ComponentRef<typeof View>>(null);
  const say = (next: DonutView) => AccessibilityInfo.announceForAccessibilityWithOptions(next.spoken, { queue: true });
  const toggle = (key: string) => say(onToggle(key));
  // Focus first, then the sentence, queued behind what the focus reads (iOS), so neither cuts the other off.
  const showAll = () => {
    const next = onShowAll();
    if (firstRow.current) AccessibilityInfo.sendAccessibilityEvent(firstRow.current, 'focus');
    say(next);
  };
  const arcs = donutArcs(view.values, DONUT.size, DONUT.ring, DONUT.gap);
  const shown = view.items.filter((i) => !i.hidden);
  const colour = (slot: number) => chart[slot % chart.length]!;
  const parts = shown.map((p) => `${p.label} ${peso(p.minor)} (${p.share})`).join(', ');
  const summary = view.allHidden ? `${label}: ${view.spoken}` : `${label}: ${view.spoken} ${parts}`;
  return (
    <View style={{ alignItems: 'center', gap: 14 }}>
      <View style={{ width: DONUT.size, height: DONUT.size }} accessible accessibilityRole="image" accessibilityLabel={summary}>
        <Svg width={DONUT.size} height={DONUT.size} viewBox={`0 0 ${DONUT.size} ${DONUT.size}`}>
          {shown.length === 0 ? (
            <Circle cx={DONUT.size / 2} cy={DONUT.size / 2} r={DONUT.size / 2 - DONUT.ring / 2} fill="none" stroke={c.line} strokeWidth={DONUT.ring} />
          ) : null}
          {arcs.map((d, i) => {
            const item = view.items[i]!;
            return d ? <Path key={item.key} d={d} fill={colour(item.slot)} fillRule="evenodd" onPress={() => toggle(item.key)} /> : null;
          })}
        </Svg>
        <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]} pointerEvents="none">
          <Text style={{ color: c.muted, fontSize: 12, maxWidth: 104, textAlign: 'center' }} numberOfLines={2}>
            {view.centerTop}
          </Text>
          {view.centerValue ? <Text style={{ color: c.text, fontSize: 16, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{view.centerValue}</Text> : null}
          {view.centerBottom ? <Text style={{ color: c.muted, fontSize: 11, fontVariant: ['tabular-nums'] }}>{view.centerBottom}</Text> : null}
        </View>
      </View>
      <View style={{ alignSelf: 'stretch' }}>
        {view.items.map((item, i) => (
          <Pressable
            key={item.key}
            ref={i === 0 ? firstRow : undefined}
            onPress={() => toggle(item.key)}
            accessibilityRole="switch"
            accessibilityState={{ checked: !item.hidden }}
            accessibilityLabel={`${item.label}, ${peso(item.minor)}${item.hidden ? ' (hidden)' : `, ${item.share}`}`}
            accessibilityHint={item.hidden ? 'Shows it in the chart again.' : 'Leaves it out of the chart.'}
            style={({ pressed }) => [s.toggleRow, { opacity: pressed ? 0.6 : 1 }]}
          >
            <View style={[s.swatch, item.hidden ? { borderWidth: 2, borderColor: colour(item.slot) } : { backgroundColor: colour(item.slot) }]} />
            <Text style={{ color: item.hidden ? c.muted : c.text, flex: 1, fontSize: 14, textDecorationLine: item.hidden ? 'line-through' : 'none' }} numberOfLines={2}>
              {item.label}
            </Text>
            <Text style={{ color: item.hidden ? c.muted : c.text, fontSize: 14, fontVariant: ['tabular-nums'], textDecorationLine: item.hidden ? 'line-through' : 'none' }}>{peso(item.minor)}</Text>
            <Text style={{ color: c.muted, fontSize: 13, width: 44, textAlign: 'right', fontVariant: ['tabular-nums'] }}>{item.share}</Text>
          </Pressable>
        ))}
      </View>
      {view.hiddenCount ? <Button title="Show all" kind="ghost" onPress={showAll} /> : null}
    </View>
  );
}

export function Legend({ parts, total }: { parts: readonly Part[]; total: number }) {
  const { c, chart } = useTheme();
  return (
    <View style={{ alignSelf: 'stretch', gap: 8 }}>
      {parts.map((p, i) => (
        <View key={p.key} style={s.legendRow}>
          <View style={[s.swatch, { backgroundColor: chart[i % chart.length] }]} />
          <Text style={{ color: c.text, flex: 1, fontSize: 14 }} numberOfLines={2}>
            {p.label}
          </Text>
          <Text style={{ color: c.text, fontSize: 14, fontVariant: ['tabular-nums'] }}>{peso(p.minor)}</Text>
          <Text style={{ color: c.muted, fontSize: 13, width: 44, textAlign: 'right', fontVariant: ['tabular-nums'] }}>{percent(p.minor, total)}</Text>
        </View>
      ))}
    </View>
  );
}

/** Ranked bars in one colour: name, amount and share over each bar. */
export function BarList({ parts, total, empty }: { parts: readonly Part[]; total: number; empty: string }) {
  const { c, chart } = useTheme();
  if (!parts.length) return <Text style={{ color: c.muted, fontSize: 13 }}>{empty}</Text>;
  const max = Math.max(...parts.map((p) => p.minor));
  return (
    <View style={{ gap: 10 }}>
      {parts.map((p) => (
        <View key={p.key} accessible accessibilityLabel={`${p.label}: ${peso(p.minor)}, ${percent(p.minor, total)}`}>
          <View style={s.legendRow}>
            <Text style={{ color: c.text, flex: 1, fontSize: 14 }} numberOfLines={2}>
              {p.label}
            </Text>
            <Text style={{ color: c.text, fontSize: 14, fontVariant: ['tabular-nums'] }}>{peso(p.minor)}</Text>
            <Text style={{ color: c.muted, fontSize: 13, width: 44, textAlign: 'right' }}>{percent(p.minor, total)}</Text>
          </View>
          <View style={[s.track, { backgroundColor: c.panel2, borderColor: c.line }]}>
            <View style={{ width: `${max > 0 ? Math.max(1, (p.minor / max) * 100) : 0}%`, height: '100%', backgroundColor: chart[0], borderTopRightRadius: 4, borderBottomRightRadius: 4 }} />
          </View>
        </View>
      ))}
    </View>
  );
}

/** One whole in a few parts: a thin segmented bar (2px gaps), then the legend. */
export function SegmentBar({ parts, total, label }: { parts: readonly Part[]; total: number; label: string }) {
  const { chart } = useTheme();
  if (!parts.length || total <= 0) return null;
  return (
    <View style={{ gap: 12 }}>
      <View style={s.segbar} accessible accessibilityRole="image" accessibilityLabel={`${label}: ${parts.map((p) => `${p.label} ${percent(p.minor, total)}`).join(', ')}`}>
        {parts.map((p, i) => (
          <View key={p.key} style={{ flexGrow: p.minor, flexBasis: 0, minWidth: 2, backgroundColor: chart[i % chart.length] }} />
        ))}
      </View>
      <Legend parts={parts} total={total} />
    </View>
  );
}

export function Meter({ value, of, label }: { value: number; of: number; label: string }) {
  const { c, chart } = useTheme();
  const pct = of > 0 ? Math.max(0, Math.min(100, Math.round((value / of) * 100))) : 0;
  return (
    <View style={{ marginTop: 8 }} accessible accessibilityRole="progressbar" accessibilityLabel={label} accessibilityValue={{ min: 0, max: 100, now: pct }}>
      <Text style={{ color: c.text, fontSize: 14 }}>{label}</Text>
      <Text style={{ color: c.muted, fontSize: 13 }}>{`${peso(value)} of ${peso(of)} (${percent(value, of)})`}</Text>
      <View style={[s.track, { backgroundColor: c.panel2, borderColor: c.line }]}>
        <View style={{ width: `${pct}%`, height: '100%', backgroundColor: chart[2], borderTopRightRadius: 4, borderBottomRightRadius: 4 }} />
      </View>
    </View>
  );
}

const H = 110;

/**
 * Income, expenses and costs (fees, stage 5) per month: three columns per
 * month, the legend, then the figures as rows.
 */
export function FlowColumns({ months }: { months: readonly MonthFlow[] }) {
  const { c, chart } = useTheme();
  const max = Math.max(1, ...months.flatMap((m) => [m.income_minor, m.expense_minor, m.cost_minor]));
  const groupW = 50;
  const barW = 12;
  const width = months.length * groupW;
  const col = (x: number, v: number, fill: string, key: string) => {
    if (v <= 0) return null;
    const top = H - (v / max) * H;
    const h = H - top;
    const r = Math.min(4, h, barW / 2);
    const d = `M${x} ${H}V${top + r}Q${x} ${top} ${x + r} ${top}H${x + barW - r}Q${x + barW} ${top} ${x + barW} ${top + r}V${H}Z`;
    return <Path key={key} d={d} fill={fill} />;
  };
  return (
    <View>
      <View style={{ flexDirection: 'row', gap: 16, marginBottom: 6 }}>
        <LegendDot color={chart[0]!} text="Income" />
        <LegendDot color={chart[1]!} text="Expenses" />
        <LegendDot color={chart[2]!} text="Costs" />
      </View>
      <View accessible accessibilityRole="image" accessibilityLabel="Income, expenses and costs per month; the figures are listed below.">
        <Svg width="100%" height={H + 2} viewBox={`0 0 ${width} ${H + 2}`} preserveAspectRatio="xMidYMax meet">
          <Line x1={0} x2={width} y1={H + 0.5} y2={H + 0.5} stroke={c.lineStrong} strokeWidth={1} />
          {months.map((m, i) => {
            const x = i * groupW + (groupW - 3 * barW - 4) / 2;
            return [
              col(x, m.income_minor, chart[0]!, `${m.month}-in`),
              col(x + barW + 2, m.expense_minor, chart[1]!, `${m.month}-out`),
              col(x + 2 * barW + 4, m.cost_minor, chart[2]!, `${m.month}-cost`),
            ];
          })}
        </Svg>
        <View style={{ flexDirection: 'row', width: '100%' }}>
          {months.map((m) => (
            <Text key={m.month} style={{ flex: 1, textAlign: 'center', color: c.muted, fontSize: 11 }}>
              {monthLabel(m.month)}
            </Text>
          ))}
        </View>
      </View>
      <View style={{ marginTop: 10 }}>
        <View style={[s.tableRow, { borderBottomColor: c.line }]}>
          {['Month', 'Income', 'Expenses', 'Costs', 'Net'].map((h, i) => (
            <Text key={h} style={[s.cell, { color: c.muted, fontWeight: '600', textAlign: i ? 'right' : 'left' }]}>
              {h}
            </Text>
          ))}
        </View>
        {months.map((m) => {
          let net: number | null;
          try {
            net = monthNet(m);
          } catch {
            net = null;
          }
          return (
            <View key={m.month} style={[s.tableRow, { borderBottomColor: c.line }]}>
              <Text style={[s.cell, { color: c.text }]}>{monthLabel(m.month)}</Text>
              <Text style={[s.cell, s.num, { color: c.text }]}>{peso(m.income_minor)}</Text>
              <Text style={[s.cell, s.num, { color: c.text }]}>{peso(m.expense_minor)}</Text>
              <Text style={[s.cell, s.num, { color: c.text }]}>{peso(m.cost_minor)}</Text>
              <Text style={[s.cell, s.num, { color: net === null ? c.text : net < 0 ? c.neg : net > 0 ? c.pos : c.text }]}>{net === null ? 'Too large' : peso(net)}</Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

/**
 * Stage 5: a spending limit's bar: the accent colour, amber from 80%, red
 * above the limit. The words always say the amount, the share and the level,
 * so the colour is never the only key.
 */
export function LimitBar({
  title,
  detail,
  spent,
  amount,
  percent: pct,
  level,
  onPress,
}: {
  title: string;
  detail: string;
  spent: number;
  amount: number;
  percent: number;
  level: LimitLevel;
  onPress?: () => void;
}) {
  const { c } = useTheme();
  const fill = level === 'over' ? c.neg : level === 'near' ? c.amber : c.accent;
  const status = level === 'over' ? `Over by ${peso(spent - amount)}` : level === 'near' ? 'Near the limit' : `${peso(amount - spent)} left`;
  const body = (
    <View
      style={{ paddingVertical: 8 }}
      accessible
      accessibilityRole={onPress ? 'button' : 'progressbar'}
      accessibilityLabel={`${title}, ${detail}: ${peso(spent)} of ${peso(amount)}, ${pct}%. ${status}.`}
      accessibilityValue={{ min: 0, max: 100, now: Math.min(100, pct) }}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
        <Text style={{ color: c.text, fontSize: 15, fontWeight: '600', flex: 1 }} numberOfLines={1}>
          {title}
        </Text>
        <Text style={{ color: level === 'over' ? c.neg : c.text, fontSize: 14, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{`${pct}%`}</Text>
      </View>
      <Text style={{ color: c.muted, fontSize: 13 }}>{`${peso(spent)} of ${peso(amount)} · ${detail}`}</Text>
      <View style={[s.track, { backgroundColor: c.panel2, borderColor: c.line }]}>
        <View style={{ width: `${Math.min(100, pct)}%`, height: '100%', backgroundColor: fill, borderTopRightRadius: 4, borderBottomRightRadius: 4 }} />
      </View>
      <Text style={{ color: level === 'over' ? c.neg : level === 'near' ? c.warn : c.muted, fontSize: 12, marginTop: 2, fontWeight: level === 'ok' ? '400' : '600' }}>{status}</Text>
    </View>
  );
  if (!onPress) return body;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}>
      {body}
    </Pressable>
  );
}

/** Said under the limit bars and in the limit form. */
export const LIMIT_NOTE = `Spending = expenses plus every cost (fee). ${WEEK_START_TEXT}`;

function LegendDot({ color, text }: { color: string; text: string }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <View style={[s.swatch, { backgroundColor: color }]} />
      <Text style={{ color: c.text, fontSize: 13 }}>{text}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  legendRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingVertical: 4 },
  swatch: { width: 12, height: 12, borderRadius: 3 },
  track: { height: 10, borderRadius: 999, overflow: 'hidden', marginTop: 4, borderWidth: StyleSheet.hairlineWidth },
  segbar: { flexDirection: 'row', gap: 2, height: 14, borderRadius: 4, overflow: 'hidden' },
  tableRow: { flexDirection: 'row', paddingVertical: 5, borderBottomWidth: StyleSheet.hairlineWidth },
  cell: { flex: 1, fontSize: 12 },
  num: { textAlign: 'right', fontVariant: ['tabular-nums'] },
});
