// The Home hero (2026-12-26, approved by the user 14:18): Net worth, Have and
// Owe, and this month's in, out and costs. While a part of "Where your money
// is" is switched off, the label says so ("Net worth · without Lent out"),
// Net worth and Have follow the donut (heroFigures in
// packages/shared/src/donut.ts), and a Show all here brings every part back,
// in the card too (one memory). Owe and this month's figures stay real. Below
// 0 the net worth keeps its minus sign (Money adds the neg style), so colour
// is never the only sign. With nothing off it looks exactly as before.
import { statusLine, type HeroFigures } from '@nami/shared';
import { useEffect, useId, useRef, useState } from 'react';
import { peso } from '../lib/format';
import { Money } from '../ui';

export interface MonthFigures {
  income_minor: number;
  expense_minor: number;
  cost_minor: number;
}

export function HomeHero({
  hero,
  monthName,
  flow,
  onShowAll,
}: {
  hero: HeroFigures;
  /** "December 2026" (the month of `flow`). */
  monthName: string;
  /** This month's figures, always the real ones; null when a total is too large. */
  flow: MonthFigures | null;
  /** Every part on again (the same memory as the card's Show all); returns the hero's new figures. */
  onShowAll: () => HeroFigures;
}) {
  const box = useRef<HTMLDivElement>(null);
  // The group is named by its visible label (garp R3: not a copy of it, which could be read twice).
  const labelId = useId();
  // Said only after this Show all, never when the figures reload (as in the donut).
  const [said, setSaid] = useState('');
  useEffect(() => {
    if (said && !statusLine(said, hero.spoken)) setSaid('');
  }, [said, hero.spoken]);
  return (
    <div className={`hero span-2${hero.filtered ? ' filtered' : ''}`} ref={box} tabIndex={-1} role="group" aria-labelledby={labelId}>
      <span className="hero-label" id={labelId}>
        {hero.label}
      </span>
      <Money minor={hero.net_minor} className="big" />
      <div className="hero-row">
        <span>
          Have <strong>{peso(hero.have_minor)}</strong>
        </span>
        <span>
          Owe <strong>{peso(hero.owe_minor)}</strong>
        </span>
        {flow ? (
          <>
            <span>
              {monthName}: in <strong>{peso(flow.income_minor)}</strong>
            </span>
            <span>
              out <strong>{peso(flow.expense_minor)}</strong>
            </span>
            <span>
              costs <strong>{peso(flow.cost_minor)}</strong>
            </span>
          </>
        ) : null}
      </div>
      {hero.filtered ? (
        <button
          type="button"
          className="link hero-show-all"
          onClick={() => {
            setSaid(onShowAll().spoken);
            // The button goes away; the keyboard stays on the hero.
            box.current?.focus();
          }}
        >
          Show all
        </button>
      ) : null}
      <p className="visually-hidden" role="status">
        {statusLine(said, hero.spoken)}
      </p>
    </div>
  );
}
