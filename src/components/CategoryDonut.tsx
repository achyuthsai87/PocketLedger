import { currencyExponent } from '@/domain/money';
import { CategoryGlyph } from './categoryIcons';
import { useEffect, useId, useRef, useState } from 'react';
import { useFmt } from '@/app/ledger';
import type { Tone } from './categoryTone';

export interface DonutRow { id: string; iconKey?: string; name: string; amountMinor: number; tone: Tone }

/**
 * The ring sweeps in once per app launch: the first time it scrolls into view. Kept in memory only,
 * so moving between screens or months doesn't replay it, and closing and reopening the app does.
 */
let sweptThisLaunch = false;
/** For tests: behave as a fresh launch. */
export function forgetDonutSweep() { sweptThisLaunch = false; }

/** Slices drawn in their own colour; the rest share one grey "Everything else" slice. */
const SLICES = 5;
// Green comes last: it is the colour of money kept and earned, so a borrowed colour picks it only when nothing else is free.
const ORDER: Tone[] = ['violet', 'rose', 'gold', 'blue', 'peach', 'mint'];

/**
 * Give each slice its category's colour, unless a bigger slice already has it: then the next free one.
 * Five slices and six colours, so no two slices ever match, and grey stays for "Everything else".
 * `reserved` colours are never given out, so a chart can keep one for itself (the money flow keeps green for Kept).
 */
export function sliceTones(rows: { tone: Tone }[], reserved: Tone[] = []): Tone[] {
  const used = new Set<Tone>(reserved);
  return rows.map((r) => {
    const t = r.tone !== 'grey' && !used.has(r.tone) ? r.tone : ORDER.find((o) => !used.has(o)) ?? 'grey';
    used.add(t);
    return t;
  });
}

/**
 * Where spending went, as shares of a ring. Only positive amounts make slices; a category whose refunds
 * outweighed its purchases is listed under the ring with a "net refund" note and no share.
 * The ring sweeps in once when the card first appears (not with Reduce motion).
 */
export function CategoryDonut({ rows, currency }: { rows: DonutRow[]; currency: string }) {
  const fmt = useFmt();
  const mask = useId().replace(/:/g, '');
  // Wait until the ring is on screen, so the sweep is seen rather than played below the fold.
  const box = useRef<HTMLDivElement>(null);
  const [play, setPlay] = useState<'wait' | 'play' | 'done'>(() => (sweptThisLaunch || typeof IntersectionObserver === 'undefined' ? 'done' : 'wait'));
  useEffect(() => {
    if (play !== 'wait' || !box.current) return;
    const io = new IntersectionObserver((es) => {
      if (!es.some((e) => e.isIntersecting) || sweptThisLaunch) return;
      sweptThisLaunch = true;
      setPlay('play');
    }, { threshold: 0.35 });
    io.observe(box.current);
    return () => io.disconnect();
  }, [play]);
  const positive = rows.filter((r) => r.amountMinor > 0).sort((a, b) => b.amountMinor - a.amountMinor);
  const refunds = rows.filter((r) => r.amountMinor < 0);
  const total = positive.reduce((s, r) => s + r.amountMinor, 0);
  if (!total && !refunds.length) return null;
  const top = positive.slice(0, SLICES);
  const rest = positive.slice(SLICES);
  const tones = sliceTones(top);
  const restMinor = rest.reduce((s, r) => s + r.amountMinor, 0);
  const slices = [
    ...top.map((r, i) => ({ key: r.id, iconKey: r.iconKey, name: r.name, amountMinor: r.amountMinor, tone: tones[i]! })),
    ...(restMinor ? [{ key: 'rest', iconKey: undefined, name: 'Everything else', amountMinor: restMinor, tone: 'grey' as Tone }] : []),
  ];
  // A ring of circumference 100, so a share is its own dash length. A small gap separates slices.
  const R = 15.9155, GAP = slices.length > 1 ? 0.8 : 0;
  let at = 0;
  const arcs = slices.map((s) => {
    const len = (s.amountMinor / total) * 100;
    const arc = { ...s, start: at, len: Math.max(len - GAP, 0.3) };
    at += len;
    return arc;
  });
  const share = (n: number) => fmt.pct(total ? n / total : 0);
  const label = `Spending of ${fmt.money(total, currency)}: ${slices.map((s) => `${s.name} ${share(s.amountMinor)}`).join(', ')}.`;
  return (
    <div ref={box} className={`donut-${play}`}>
      {total > 0 && <div className="flex justify-center py-1">
        <div className="relative size-[176px]">
          <svg viewBox="0 0 42 42" className="size-full -rotate-90" role="img" aria-label={label}>
            <mask id={mask}>
              <circle className="donut-reveal" cx="21" cy="21" r={R} fill="none" stroke="#fff" strokeWidth="7" pathLength={100} strokeDasharray="100 100" />
            </mask>
            <circle cx="21" cy="21" r={R} fill="none" stroke="var(--line)" strokeWidth="5.4" opacity={0.6} />
            <g mask={`url(#${mask})`}>
              {arcs.map((a) => (
                <circle key={a.key} className={`tone-${a.tone}`} cx="21" cy="21" r={R} fill="none" stroke="var(--tone-dot)" strokeWidth="5.4"
                  strokeDasharray={`${a.len} ${100 - a.len}`} strokeDashoffset={-a.start} />
              ))}
            </g>
          </svg>
          <div className="pointer-events-none absolute inset-0 grid place-content-center text-center" aria-hidden>
            <span className="muted text-[12px]">Spent</span>
            <span className="tnum text-[20px] font-bold leading-tight">{fmt.money(total, currency, { whole: total >= 10_000 * 10 ** currencyExponent(currency) })}</span>
          </div>
        </div>
      </div>}
      <ul className={`flex flex-col ${total > 0 ? 'mt-3' : ''}`}>
        {slices.map((s, i) => (
          <li key={s.key} className="donut-row flex min-h-10 items-center gap-3 border-t border-line first:border-t-0" style={{ animationDelay: `${180 + i * 50}ms` }}>
            <span className={`tone-${s.tone} size-3 flex-none rounded-full bg-[var(--tone-dot)]`} aria-hidden />
            <span className="min-w-0 flex-1 text-[15px] leading-tight">{s.iconKey && <CategoryGlyph iconKey={s.iconKey} className="mr-1.5 inline size-4" />}{s.name}{s.key === 'rest' && <span className="muted block text-[12px]">{rest.length} more categor{rest.length === 1 ? 'y' : 'ies'}</span>}</span>
            <span className="tnum text-[15px] font-semibold">{fmt.money(s.amountMinor, currency)}</span>
            <span className="muted tnum w-10 text-right text-[13px]">{share(s.amountMinor)}</span>
          </li>
        ))}
        {refunds.map((r) => (
          <li key={r.id} className="flex min-h-10 items-center gap-3 border-t border-line">
            <span className="size-3 flex-none rounded-full border border-line" aria-hidden />
            <span className="min-w-0 flex-1 text-[15px]">{r.iconKey && <CategoryGlyph iconKey={r.iconKey} className="mr-1.5 inline size-4" />}{r.name}<span className="ml-1.5 text-xs text-transfer">Net refund</span></span>
            <span className="tnum text-[15px] font-semibold">{fmt.money(r.amountMinor, currency)}</span>
            <span className="w-10" />
          </li>
        ))}
      </ul>
      {refunds.length > 0 && <p className="muted mt-2 text-[12px]">A net refund means more came back in that category than was spent in it this period. Shares are of spending only.</p>}
    </div>
  );
}
