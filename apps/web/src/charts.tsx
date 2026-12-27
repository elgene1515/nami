// Stage 4 charts, hand-drawn SVG and plain HTML (no chart package). Colours
// come from the CSS variables --chart-1 to --chart-8 (the shared design
// tokens), always in that order. Every slice or bar also shows its name and
// amount as text, so colour is never the only key; hovering a mark shows the
// same figures (an SVG <title>).
import { DONUT, ICONS, donutArcs, type IconName } from '@nami/shared/design';
import { EVERYTHING_HIDDEN, WEEK_START_TEXT, monthLabel, monthNet, percent, statusLine, type DonutView, type LimitLevel, type MonthFlow, type Part } from '@nami/shared';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { peso } from './lib/format';
import { ScrollX } from './ui';

const slot = (i: number) => `var(--chart-${(i % 8) + 1})`;

/** A line icon (decorative: the button or link next to it carries the words). */
export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg className="icon-svg" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={ICONS[name]} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** A chart card: a title, an optional note, the chart. */
export function ChartCard({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="chart-card">
      <h2>{title}</h2>
      {note ? <p className="muted small">{note}</p> : null}
      {children}
    </section>
  );
}

/**
 * The Home donut, "Where your money is": the parts around a ring, a figure in
 * the middle, a legend with every name and amount beside it. With switches
 * (2026-12-26): every legend item is a button (aria-pressed = shown in the
 * chart) that switches its part off or back on; clicking a slice switches it
 * off too (the legend is the keyboard way). A part switched off is struck
 * through, its swatch hollow and "(hidden)" is said to screen readers, so
 * colour is never the only sign; it has no slice, and the centre and shares
 * come from the parts still shown (packages/shared/src/donut.ts). The centre
 * and the new net worth are said after each switch (role=status); Home's hero
 * follows the same switches.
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
  const firstToggle = useRef<HTMLButtonElement>(null);
  // Said only after the user switches something, never when the data reloads
  // (a new amount alone is not announced): the status line holds what a switch
  // led to while the chart still says it (statusLine), and is emptied for good
  // once the chart says something else.
  const [said, setSaid] = useState('');
  useEffect(() => {
    if (said && !statusLine(said, view.spoken)) setSaid('');
  }, [said, view.spoken]);
  const arcs = donutArcs(view.values, DONUT.size, DONUT.ring, DONUT.gap);
  const shown = view.items.filter((i) => !i.hidden);
  const summary = view.allHidden
    ? `${label}: ${EVERYTHING_HIDDEN.toLowerCase()}`
    : `${label}${view.hiddenCount ? `, ${view.centerTop}` : ''}: ${shown.map((p) => `${p.label} ${peso(p.minor)} (${p.share})`).join(', ')}`;
  return (
    <div className="donut-wrap">
      <div className="donut" style={{ width: DONUT.size, height: DONUT.size }}>
        <svg width={DONUT.size} height={DONUT.size} viewBox={`0 0 ${DONUT.size} ${DONUT.size}`} role="img" aria-label={summary}>
          {shown.length === 0 ? (
            <circle cx={DONUT.size / 2} cy={DONUT.size / 2} r={DONUT.size / 2 - DONUT.ring / 2} fill="none" stroke="var(--line)" strokeWidth={DONUT.ring} />
          ) : null}
          {arcs.map((d, i) => {
            const item = view.items[i]!;
            return d ? (
              <path key={item.key} d={d} fill={slot(item.slot)} fillRule="evenodd" className="donut-slice switchable" onClick={() => setSaid(onToggle(item.key).spoken)}>
                <title>{`${item.label}: ${peso(item.minor)} (${item.share}). Click to hide it.`}</title>
              </path>
            ) : null;
          })}
        </svg>
        <div className="donut-center">
          <span className="center-top">{view.centerTop}</span>
          {view.centerValue ? <span className="money">{view.centerValue}</span> : null}
          {view.centerBottom ? <span className="center-of">{view.centerBottom}</span> : null}
        </div>
      </div>
      <div className="legend-box">
        <ul className="legend toggles" aria-label={`${label}: click a part to hide or show it`}>
          {view.items.map((item, i) => (
            <li key={item.key}>
              <button type="button" ref={i === 0 ? firstToggle : undefined} className="legend-toggle" aria-pressed={!item.hidden} onClick={() => setSaid(onToggle(item.key).spoken)}>
                <span
                  className="swatch"
                  aria-hidden="true"
                  style={item.hidden ? { background: 'transparent', boxShadow: `inset 0 0 0 2px ${slot(item.slot)}` } : { background: slot(item.slot) }}
                />
                <span className="legend-label">
                  {item.label}
                  {item.hidden ? <span className="visually-hidden"> (hidden)</span> : null}
                </span>
                <span className="money">{peso(item.minor)}</span>
                <span className="muted legend-share">{item.share}</span>
              </button>
            </li>
          ))}
        </ul>
        {view.hiddenCount ? (
          <button
            type="button"
            className="link show-all"
            onClick={() => {
              setSaid(onShowAll().spoken);
              // The button goes away; keep the keyboard in the legend.
              firstToggle.current?.focus();
            }}
          >
            Show all
          </button>
        ) : null}
        <p className="visually-hidden" role="status">
          {statusLine(said, view.spoken)}
        </p>
      </div>
    </div>
  );
}

/** Name, amount and share of each part, with its colour swatch. */
export function Legend({ parts, total }: { parts: readonly Part[]; total: number }) {
  if (!parts.length) return null;
  return (
    <ul className="legend">
      {parts.map((p, i) => (
        <li key={p.key}>
          <span className="swatch" style={{ background: slot(i) }} />
          <span className="legend-label">{p.label}</span>
          <span className="money">{peso(p.minor)}</span>
          <span className="muted legend-share">{percent(p.minor, total)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Ranked bars in one colour (compare parts with each other): name and amount above each bar. */
export function BarList({ parts, total, empty }: { parts: readonly Part[]; total: number; empty: string }) {
  if (!parts.length) return <p className="muted small">{empty}</p>;
  const max = Math.max(...parts.map((p) => p.minor));
  return (
    <ul className="barlist">
      {parts.map((p) => (
        <li key={p.key} title={`${p.label}: ${peso(p.minor)} (${percent(p.minor, total)})`}>
          <div className="barlist-text">
            <span className="barlist-label">{p.label}</span>
            <span className="money">{peso(p.minor)}</span>
            <span className="muted legend-share">{percent(p.minor, total)}</span>
          </div>
          <div className="barlist-track" aria-hidden="true">
            <div style={{ width: `${max > 0 ? Math.max(1, (p.minor / max) * 100) : 0}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** One whole split into a few parts: a thin segmented bar, then the legend with every figure. */
export function SegmentBar({ parts, total, label }: { parts: readonly Part[]; total: number; label: string }) {
  if (!parts.length || total <= 0) return null;
  return (
    <div>
      <div className="segbar" role="img" aria-label={`${label}: ${parts.map((p) => `${p.label} ${percent(p.minor, total)}`).join(', ')}`}>
        {parts.map((p, i) => (
          <div key={p.key} style={{ flexGrow: p.minor, background: slot(i) }} title={`${p.label}: ${peso(p.minor)} (${percent(p.minor, total)})`} />
        ))}
      </div>
      <Legend parts={parts} total={total} />
    </div>
  );
}

/** A figure against a whole ("₱3,000 of ₱10,000 settled"), as a bar with the words beside it. */
export function Meter({ value, of, label }: { value: number; of: number; label: string }) {
  const pct = of > 0 ? Math.max(0, Math.min(100, Math.round((value / of) * 100))) : 0;
  return (
    <div className="meter">
      <div className="meter-text">
        <span>{label}</span>
        <span className="muted">{`${peso(value)} of ${peso(of)} (${percent(value, of)})`}</span>
      </div>
      <div className="meter-track" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
        <div style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

const H = 120; // plot height

/**
 * Income, expenses and (stage 5) costs per month: three columns per month on
 * one baseline, a legend, and the figures in a table under it. On a narrow
 * screen (2026-12-26) the chart and the table each scroll sideways inside the
 * card (ScrollX); the chart starts with the newest month in view, and the
 * table's Month column stays in place.
 */
export function FlowColumns({ months }: { months: readonly MonthFlow[] }) {
  const max = Math.max(1, ...months.flatMap((m) => [m.income_minor, m.expense_minor, m.cost_minor]));
  const groupW = 50;
  const barW = 12;
  const width = months.length * groupW;
  const y = (v: number) => H - (v / max) * H;
  const col = (x: number, v: number, fill: string, label: string) => {
    if (v <= 0) return null;
    const top = y(v);
    const h = H - top;
    const r = Math.min(4, h, barW / 2);
    // Rounded at the data end (top), square at the baseline.
    const d = `M${x} ${H}V${top + r}Q${x} ${top} ${x + r} ${top}H${x + barW - r}Q${x + barW} ${top} ${x + barW} ${top + r}V${H}Z`;
    return (
      <path d={d} fill={fill}>
        <title>{label}</title>
      </path>
    );
  };
  return (
    <div className="flow">
      <div className="flow-legend small">
        <span>
          <span className="swatch" style={{ background: slot(0) }} /> Income
        </span>
        <span>
          <span className="swatch" style={{ background: slot(1) }} /> Expenses
        </span>
        <span>
          <span className="swatch" style={{ background: slot(2) }} /> Costs
        </span>
      </div>
      {/* Narrow screens: the chart keeps a readable width and scrolls sideways, the newest month in view first. */}
      <ScrollX label="Income, expenses and costs chart" startAtEnd>
        <svg className="flow-chart" viewBox={`0 0 ${width} ${H + 18}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label="Income, expenses and costs per month; the figures are in the table below.">
          <line x1={0} x2={width} y1={H + 0.5} y2={H + 0.5} stroke="var(--line-strong)" strokeWidth={1} />
          {months.map((m, i) => {
            const x = i * groupW + (groupW - 3 * barW - 4) / 2;
            return (
              <g key={m.month}>
                {col(x, m.income_minor, slot(0), `${monthLabel(m.month, true)} income: ${peso(m.income_minor)}`)}
                {col(x + barW + 2, m.expense_minor, slot(1), `${monthLabel(m.month, true)} expenses: ${peso(m.expense_minor)}`)}
                {col(x + 2 * barW + 4, m.cost_minor, slot(2), `${monthLabel(m.month, true)} costs: ${peso(m.cost_minor)}`)}
                <text x={i * groupW + groupW / 2} y={H + 14} textAnchor="middle" className="flow-axis">
                  {monthLabel(m.month)}
                </text>
              </g>
            );
          })}
        </svg>
      </ScrollX>
      <ScrollX label="Income, expenses and costs table">
        <table className="flow-table small">
          <thead>
            <tr>
              <th scope="col">Month</th>
              <th scope="col">Income</th>
              <th scope="col">Expenses</th>
              <th scope="col">Costs</th>
              <th scope="col">Net</th>
            </tr>
          </thead>
          <tbody>
            {months.map((m) => {
              const net = monthNet(m);
              return (
                <tr key={m.month}>
                  <th scope="row">{monthLabel(m.month, true)}</th>
                  <td className="money">{peso(m.income_minor)}</td>
                  <td className="money">{peso(m.expense_minor)}</td>
                  <td className="money">{peso(m.cost_minor)}</td>
                  <td className={`money ${net < 0 ? 'neg' : net > 0 ? 'pos' : ''}`}>{Number.isSafeInteger(net) ? peso(net) : 'Too large'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </ScrollX>
    </div>
  );
}

/** Stage 5: said under the limit bars and in the limit form. */
export const LIMIT_NOTE = `Spending = expenses plus every cost (fee). ${WEEK_START_TEXT}`;

/**
 * Stage 5: one spending limit's progress. Normal colour, amber from 80%,
 * red over 100%; never colour only: the % and the amounts are always written,
 * with a status line ("₱500.00 left", "Near the limit", "Over by ₱20.00").
 */
export function LimitBar({
  title,
  detail,
  spent,
  amount,
  percent: pct,
  level,
  onOpen,
}: {
  title: string;
  detail: string;
  spent: number;
  amount: number;
  percent: number;
  level: LimitLevel;
  onOpen?: () => void;
}) {
  const status = level === 'over' ? `Over by ${peso(spent - amount)}` : level === 'near' ? 'Near the limit' : `${peso(amount - spent)} left`;
  const label = `${title}, ${detail}: ${peso(spent)} of ${peso(amount)}, ${pct}%. ${status}.`;
  const inner = (
    <>
      <div className="limit-head">
        <span className="limit-title">{title}</span>
        <span className={`limit-pct ${level === 'over' ? 'neg' : ''}`}>{`${pct}%`}</span>
      </div>
      <div className="muted small">{`${peso(spent)} of ${peso(amount)} · ${detail}`}</div>
      <div className={`limit-track ${level}`} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, pct)}>
        <div style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
      <div className={`limit-status small ${level}`}>{status}</div>
    </>
  );
  if (!onOpen) return <div className="limit">{inner}</div>;
  return (
    <button type="button" className="limit limit-button" onClick={onOpen} aria-label={`Edit limit: ${label}`}>
      {inner}
    </button>
  );
}
