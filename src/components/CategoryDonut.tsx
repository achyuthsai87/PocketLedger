import { currencyExponent } from '@/domain/money';
import { fitSize } from './HeroAmount';
import { CategoryGlyph } from './categoryIcons';
import { useEffect, useId, useRef, useState } from 'react';
import { useFmt } from '@/app/ledger';
import { CATEGORY_TONES, type Tone } from './categoryTone';

export interface DonutRow { id: string; iconKey?: string; name: string; amountMinor: number; tone: Tone }

/** Slices drawn in their own colour; any more share one grey "Everything else" slice. */
const SLICES = 12;
/** The ring every slice is a part of. */
const RING = { cx: 140, cy: 140, r: 96, fill: 'none', strokeWidth: 48 } as const;
/** The least room, in percent of the ring, between two icon badges so they never overlap. */
const BADGE_ROOM = 6.5;
// Only needed when there are more categories than colours: every category normally has its own (categoryTones).
const ORDER = CATEGORY_TONES;

/**
 * Give each slice its category's colour, unless a bigger slice already has it: then the next free one.
 * Categories already have colours of their own, so this changes nothing unless there are more categories
 * than colours. Grey stays for "Everything else".
 */
export function sliceTones(rows: { tone: Tone }[]): Tone[] {
  const used = new Set<Tone>();
  return rows.map((r) => {
    const t = r.tone !== 'grey' && !used.has(r.tone) ? r.tone : ORDER.find((o) => !used.has(o)) ?? 'grey';
    used.add(t);
    return t;
  });
}

/**
 * Where spending went, as shares of a ring. Only positive amounts make slices; a category whose refunds
 * outweighed its purchases is listed under the ring with a "net refund" note and no share.
 * The ring spins open each time it appears, then the category icons pop in on its edge (not with Reduce motion).
 * Tapping a slice, its icon or its row picks it out: the slice grows and the middle shows its share.
 */
export function CategoryDonut({ rows, currency, onOpen, compact, income }: { income?: boolean; compact?: boolean; rows: DonutRow[]; currency: string; onOpen?: (categoryId: string) => void }) {
  const fmt = useFmt();
  const mask = useId().replace(/:/g, '');
  // Wait until the ring is on screen, so the animation is seen rather than played below the fold.
  const box = useRef<HTMLDivElement>(null);
  const [play, setPlay] = useState<'wait' | 'play'>(() => (typeof IntersectionObserver === 'undefined' ? 'play' : 'wait'));
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => {
    if (play !== 'wait' || !box.current) return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) setPlay('play'); }, { threshold: 0.4 });
    io.observe(box.current);
    return () => io.disconnect();
  }, [play]);
  const positive = rows.filter((r) => r.amountMinor > 0).sort((a, b) => b.amountMinor - a.amountMinor);
  const refunds = rows.filter((r) => r.amountMinor < 0);
  const total = positive.reduce((s, r) => s + r.amountMinor, 0);
  if (!total && !refunds.length) return null;
  // One category left over is shown as itself: "Everything else" would only hide its name.
  const cut = positive.length > SLICES + 1 ? SLICES : positive.length;
  const top = positive.slice(0, cut);
  const rest = positive.slice(cut);
  const tones = sliceTones(top);
  const restMinor = rest.reduce((s, r) => s + r.amountMinor, 0);
  const slices = [
    ...top.map((r, i) => ({ key: r.id, iconKey: r.iconKey ?? 'tag', name: r.name, amountMinor: r.amountMinor, tone: tones[i]! })),
    ...(restMinor ? [{ key: 'rest', iconKey: 'circle-dot', name: 'Everything else', amountMinor: restMinor, tone: 'grey' as Tone }] : []),
  ];
  // Both circles have a circumference of 100, so a share is its own dash length. The colours
  // run into each other: each slice reaches a hair under the next, so no line of background shows between them.
  const UNDER = 0.25;
  let at = 0;
  const arcs = slices.map((s) => {
    const len = (s.amountMinor / total) * 100;
    const angle = ((at + len / 2) / 100) * 2 * Math.PI;
    const arc = { ...s, start: at, len: Math.min(len + UNDER, 100 - at), mid: at + len / 2, x: Math.sin(angle), y: -Math.cos(angle) };
    at += len;
    return arc;
  });
  // Biggest first: a badge is left out where it would cover one already placed. Its icon is still in the list.
  const placed: number[] = [];
  const badged = new Set(arcs.filter((a) => {
    if (a.key === 'rest' || placed.some((m) => Math.min(Math.abs(m - a.mid), 100 - Math.abs(m - a.mid)) < BADGE_ROOM)) return false;
    placed.push(a.mid);
    return (a.amountMinor / total) >= 0.03;
  }).map((a) => a.key));
  const share = (n: number) => fmt.pct(total ? n / total : 0);
  const label = `${income ? 'Income' : 'Spending'} of ${fmt.money(total, currency)}: ${slices.map((s) => `${s.name} ${share(s.amountMinor)}`).join(', ')}.`;
  const chosen = arcs.find((a) => a.key === picked);
  const pick = (key: string) => setPicked((k) => (k === key ? null : key));
  const middle = chosen?.amountMinor ?? total;
  const amount = fmt.money(middle, currency, { whole: middle >= 10_000 * 10 ** currencyExponent(currency) });
  return (
    <div className={`donut-${play}`}>
      {total > 0 && <div className={compact ? "flex justify-center py-2" : "flex justify-center py-6"}>
        <div ref={box} className={"relative aspect-square w-full "+(compact ? "max-w-[184px]" : "max-w-[290px]")}>
          <svg viewBox="0 0 280 280" className="size-full -rotate-90 overflow-visible" role="img" aria-label={label}>
            {/* Gloss: the ring is shaded like a rounded tube, with light falling from the top (the drawing is turned, so its right is up). */}
            <radialGradient id={`${mask}-round`} gradientUnits="userSpaceOnUse" cx="140" cy="140" r="120">
              <stop offset="0.6" stopColor="#000" stopOpacity="0.2" />
              <stop offset="0.69" stopColor="#000" stopOpacity="0" />
              <stop offset="0.72" stopColor="#fff" stopOpacity="0" />
              <stop offset="0.86" stopColor="#fff" stopOpacity="0.34" />
              <stop offset="0.93" stopColor="#fff" stopOpacity="0" />
              <stop offset="1" stopColor="#000" stopOpacity="0.16" />
            </radialGradient>
            <linearGradient id={`${mask}-light`} gradientUnits="userSpaceOnUse" x1="260" y1="140" x2="20" y2="140">
              <stop offset="0" stopColor="#fff" stopOpacity="0.24" />
              <stop offset="0.5" stopColor="#fff" stopOpacity="0" />
              <stop offset="1" stopColor="#000" stopOpacity="0.12" />
            </linearGradient>
            <mask id={mask} maskUnits="userSpaceOnUse" x="-10" y="-10" width="300" height="300">
              <circle className="donut-reveal" cx="140" cy="140" r="96" fill="none" stroke="#fff" strokeWidth="76" pathLength={100} strokeDasharray="100 100" />
              {/* Once open, this covers the line where the reveal's two ends meet. */}
              <circle className="donut-join" cx="140" cy="140" r="96" fill="none" stroke="#fff" strokeWidth="76" pathLength={100} strokeDasharray="0.4 99.6" transform="rotate(-0.72 140 140)" />
            </mask>
            <g mask={`url(#${mask})`}>
              {/* Under the join at the top, where the last colour meets the first. */}
              {!picked && arcs[0] && <circle className={`tone-${arcs[0].tone}`} {...RING} stroke="var(--tone-dot)" pathLength={100} strokeDasharray="0.4 99.6" transform="rotate(-0.72 140 140)" />}
              {arcs.map((a) => (
                <g key={a.key} className={`donut-slice tone-${a.tone} ${picked === a.key ? 'donut-picked' : ''}`} onClick={() => pick(a.key)}>
                  {['var(--tone-dot)', `url(#${mask}-round)`, `url(#${mask}-light)`].map((stroke) => (
                    <circle key={stroke} {...RING} stroke={stroke} pathLength={100} strokeDasharray={`${a.len} ${100 - a.len}`} strokeDashoffset={-a.start} />
                  ))}
                </g>
              ))}
            </g>
          </svg>
          {!compact && arcs.map((a, i) => (badged.has(a.key) || picked === a.key) && (
            <span key={a.key} aria-hidden onClick={() => pick(a.key)} className={`donut-badge tone-${a.tone} absolute -ml-[22px] -mt-[22px] size-[44px] ${picked === a.key ? 'z-[1]' : ''}`}
              style={{ left: `${50 + a.x * 42}%`, top: `${50 + a.y * 42}%`, animationDelay: badged.has(a.key) ? `${450 + i * 70}ms` : '0ms' }}>
              <span className={`donut-icon shadow-[0_2px_6px_rgb(0_0_0/22%)] grid size-full place-items-center rounded-full border-[2.5px] border-[var(--tone-dot)] bg-[var(--tone-bg)] text-[var(--tone-ink)] ${picked === a.key ? 'donut-picked' : ''}`}><CategoryGlyph iconKey={a.iconKey} className="size-[22px]" /></span>
              {picked === a.key && <span className={`tnum absolute left-1/2 -translate-x-1/2 rounded-md border border-[var(--tone-dot)] bg-card px-2 text-[14px] font-bold leading-5 ${a.y < 0 ? 'bottom-full mb-1.5' : 'top-full mt-1.5'}`}>{share(a.amountMinor)}</span>}
            </span>
          ))}
          <div className="pointer-events-none absolute inset-0 m-auto flex w-[43%] flex-col justify-center text-center" aria-hidden>
            <span className={compact ? "muted truncate text-xs" : "muted line-clamp-2 text-[15px] leading-tight [overflow-wrap:anywhere]"}>{chosen?.name ?? (income ? 'Received' : 'Spent')}</span>
            <span className="fit-box tnum block whitespace-nowrap font-bold leading-tight"><span style={{ fontSize: fitSize(amount, compact ? '18px' : '26px') }}>{amount}</span></span>
          </div>
        </div>
      </div>}
      <ul>
        {slices.map((s, i) => (
          <li key={s.key} className="donut-row border-t border-line first:border-t-0" style={{ animationDelay: `${180 + i * 50}ms` }}>
            <button type="button" aria-pressed={picked === s.key} onClick={() => pick(s.key)} className={`flex min-h-[60px] w-full items-center gap-3 text-left ${picked === s.key ? '-mx-2 !w-[calc(100%+16px)] rounded-[14px] bg-chip px-2' : ''}`}>
              <span className={`tone-${s.tone} grid size-10 flex-none place-items-center rounded-full border-2 border-[var(--tone-dot)] bg-[var(--tone-bg)] text-[var(--tone-ink)]`}><CategoryGlyph iconKey={s.iconKey} className="size-5" /></span>
              <span className="min-w-0 flex-1 text-[17px] leading-tight max-[359px]:text-[15px] [overflow-wrap:break-word]">{s.name}<span className="muted tnum block text-[15px]">{share(s.amountMinor)}{s.key === 'rest' && ` · ${rest.length} more categories`}</span></span>
              <span className="tnum whitespace-nowrap text-[17px] font-semibold max-[359px]:text-[15px]">{fmt.money(s.amountMinor, currency)}</span>
            </button>
            {picked==='rest' && s.key==='rest' && rest.map(r=><div key={r.id} className="flex items-center justify-between gap-2 py-2 pl-4">
              {onOpen?<button className="min-h-11 text-accent" onClick={()=>onOpen(r.id)}>{r.name} ›</button>:r.name}
              <span>{fmt.money(r.amountMinor,currency)}</span>
            </div>)}
            {picked === s.key && s.key !== 'rest'  && onOpen && <button type="button" className="min-h-11 pl-[52px] text-[17px] font-semibold text-accent" onClick={() => onOpen(s.key)}>See purchases</button>}
          </li>
        ))}
        {refunds.map((r) => (
          <li key={r.id} className="flex min-h-[60px] items-center gap-3 border-t border-line">
            <span className="grid size-10 flex-none place-items-center rounded-full border border-line text-ink2"><CategoryGlyph iconKey={r.iconKey ?? 'tag'} className="size-5" /></span>
            <span className="min-w-0 flex-1 text-[17px] leading-tight max-[359px]:text-[15px]">{onOpen?<button className="min-h-11 text-accent" onClick={()=>onOpen(r.id)}>{r.name} ›</button>:r.name}<span className="block text-xs text-transfer">Net refund</span></span>
            <span className="tnum whitespace-nowrap text-[17px] font-semibold max-[359px]:text-[15px]">{fmt.money(r.amountMinor, currency)}</span>
          </li>
        ))}
      </ul>
      {refunds.length > 0 && <p className="muted mt-2 text-[12px]">A net refund means more came back in that category than was spent in it this period. Shares are of spending only.</p>}
    </div>
  );
}
