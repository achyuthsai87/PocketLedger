import { Link } from 'react-router';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { DailyAmount } from '@/components/DailyAmount';
import { HeroAmount } from '@/components/HeroAmount';
import { DateTile } from '@/components/DateTile';
import { SectionTitle } from '@/components/ui';
import { toInputString } from '@/domain/money';
import { FREQUENCY_LABEL } from '@/domain/recurring';
import { diffDays } from '@/domain/dates';
import type { CashForecast, ForecastEvent, ForecastKind, UsualMonth } from '@/domain/cashForecast';

type Money = (n: number) => string;
const signed = (m: Money, n: number) => (n < 0 ? `−${m(-n)}` : m(n));

/** The plum card: where checking and cash are lowest between now and the end of next month. */
export function LowestPointHero({ f }: { f: CashForecast }) {
  const fmt = useFmt();
  const L = useLedger();
  const m: Money = (n) => fmt.money(n, f.currency);
  const low = f.lowest;
  const short = f.status === 'short';
  const day = fmt.date(low.date, 'short');
  const payday = f.paydays.find((d) => d > low.date) ?? null;
  const beforePayday = payday && diffDays(low.date, payday) === 1;
  const outs = f.events.filter((e) => e.date <= low.date && e.amountMinor !== null && e.amountMinor < 0 && !e.optional && e.kind !== 'pending' && e.kind !== 'recorded')
    .sort((a, b) => (a.amountMinor ?? 0) - (b.amountMinor ?? 0));
  const names = [...new Set(outs.map((e) => e.label))];
  const chip = short ? <span className="hero-chip warn">Tight in {fmt.date(low.date, 'monthName')}</span>
    : f.status === 'cushion' ? <span className="hero-chip warn">Dips into cushion</span>
      : <span className="hero-chip good">Stays above {m(f.cushionMinor)}</span>;
  return (
    <section className="hero" aria-labelledby="low-title">
      <div className="relative z-[1]">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <h2 id="low-title" className="text-[17px] font-semibold text-ink">Lowest point ahead</h2>
          {chip}
        </div>
        <HeroAmount text={signed(m, low.balanceMinor)} currency={f.currency} className="mt-3 text-ink" />
        <p className="mt-3 text-[17px] text-ink">
          {low.date === L.today ? <>Checking and cash <strong className="font-semibold text-ink">today</strong></> : <>Checking and cash on <strong className="font-semibold text-ink">{day}</strong>{beforePayday ? ', the day before payday' : ''}</>}.
          {names.length > 0 && low.date !== L.today && <> {listNames(names)} {names.length === 1 ? 'lands' : 'land'} before {payday && beforePayday ? `the ${fmt.date(payday, 'short')} payday` : 'then'}.</>}
        </p>
        {f.paceMinor !== null && (
          <p className="mt-2 text-[15px] text-ink"><DailyAmount kind="forecast" result={f} /></p>
        )}
        <ForecastChart f={f} />
      </div>
    </section>
  );
}

function listNames(names: string[]): string {
  const shown = names.slice(0, 3);
  const more = names.length - shown.length;
  const all = more > 0 ? [...shown, `${more} more`] : shown;
  return all.length === 1 ? all[0]! : `${all.slice(0, -1).join(', ')} and ${all[all.length - 1]}`;
}

/** The balance line from today to the end of next month, with paydays, the lowest day and zero marked. */
function ForecastChart({ f }: { f: CashForecast }) {
  const fmt = useFmt();
  const W = 300, H = 110, PAD = 6;
  const pts = f.points;
  const values = pts.map((p) => p.balanceMinor);
  // Zero is drawn when the line comes near it; far above it, the line uses the whole height.
  const top = Math.max(...values), bottom = Math.min(...values);
  const showZero = bottom <= 0 || bottom < top * 0.25;
  const max = Math.max(top, showZero ? 0 : top), min = showZero ? Math.min(bottom, 0) : bottom;
  const span = max - min || 1;
  const x = (i: number) => (pts.length > 1 ? (i / (pts.length - 1)) * W : W / 2);
  const y = (v: number) => PAD + ((max - v) / span) * (H - 2 * PAD);
  const path = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.balanceMinor).toFixed(1)}`).join(' ');
  const index = new Map(pts.map((p, i) => [p.date, i]));
  const lowI = index.get(f.lowest.date) ?? 0;
  const paydayIs = f.paydays.map((d) => index.get(d)).filter((i): i is number => i !== undefined);
  const ticks = [0, ...paydayIs.slice(0, 2), pts.length - 1].filter((v, i, a) => a.indexOf(v) === i).sort((a, b) => a - b);
  const desc = `Checking and cash from ${fmt.date(f.from, 'short')} to ${fmt.date(f.to, 'short')}: lowest ${fmt.money(Math.abs(f.lowest.balanceMinor), f.currency)}${f.lowest.balanceMinor < 0 ? ' below zero' : ''} on ${fmt.date(f.lowest.date, 'short')}.`;
  return (
    <figure className="mt-5">
      <svg viewBox={`-4 0 ${W + 8} ${H}`} className="block h-[110px] w-full overflow-visible" role="img" aria-label={desc} preserveAspectRatio="none">
        {showZero && <line x1={0} x2={W} y1={y(0)} y2={y(0)} stroke="var(--ink2)" strokeDasharray="3 4" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
        <path d={path} fill="none" stroke="var(--btn)" strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </svg>
      {/* Dots drawn in HTML so they stay round while the line stretches to the card's width. */}
      <div className="relative -mt-[110px] h-[110px]" aria-hidden>
        {paydayIs.map((i) => <Dot key={i} left={x(i) / W} top={y(pts[i]!.balanceMinor) / H} color="#30d158" />)}
        <Dot left={x(lowI) / W} top={y(f.lowest.balanceMinor) / H} color="#ff9f0a" />
      </div>
      <div className="relative mt-2 h-4 text-[12px] font-semibold text-ink2" aria-hidden>
        {ticks.map((i, k) => (
          <span key={i} className="tnum absolute whitespace-nowrap" style={k === ticks.length - 1 ? { right: 0 } : k === 0 ? { left: 0 } : { left: `${(x(i) / W) * 100}%`, transform: 'translateX(-50%)' }}>
            {fmt.date(pts[i]!.date, 'short')}
          </span>
        ))}
      </div>
      <figcaption className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-ink2">
        {paydayIs.length > 0 && <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-[#30d158]" />Payday</span>}
        <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-[#ff9f0a]" />Lowest</span>
        {showZero && <span className="flex items-center gap-1.5"><span className="w-3 border-t border-dashed border-ink2" />{fmt.money(0, f.currency)}</span>}
      </figcaption>
    </figure>
  );
}

function Dot({ left, top, color }: { left: number; top: number; color: string }) {
  return <span className="absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-card" style={{ left: `${left * 100}%`, top: `${top * 100}%`, background: color }} />;
}

/** Two ways to stay above zero. Buttons only open things, filled in; nothing changes until you save. */
export function StayAboveCard({ f }: { f: CashForecast }) {
  const fmt = useFmt();
  const L = useLedger();
  const { openSheet } = useUI();
  const m: Money = (n) => fmt.money(n, f.currency);
  const ways = f.stayAbove;
  if (!ways) return null;
  const { slowDown, fromSavings } = ways;
  if (!slowDown && !fromSavings) return (
    <>
      <SectionTitle title={`Ways to stay above ${m(0)}`} />
      <section className="card" aria-label={`Ways to stay above ${m(0)}`}>
        <p className="text-[15px]">Spending less won’t cover it on its own, and no savings account holds {m(-f.lowest.balanceMinor)}. Look at what is due before {fmt.date(f.lowest.date, 'short')} in <Link to="/recurring" className="font-semibold text-accent">Bills and subscriptions</Link>, or move what you can from savings.</p>
      </section>
    </>
  );
  const name = (id: string) => L.state.accounts.find((a) => a.id === id)?.name ?? 'savings';
  const until = slowDown ? fmt.date(slowDown.untilDate, 'short') : '';
  const skippedTotal = slowDown ? slowDown.skipped.reduce((s, e) => s - (e.amountMinor ?? 0), 0) : 0;
  return (
    <>
      <SectionTitle title={`Ways to stay above ${m(0)}`} />
      <section className="card divide-y divide-line" aria-label={`Ways to stay above ${m(0)}`}>
        {slowDown && (
          <div className="pb-4">
            <h3 className="text-[17px] font-semibold">{slowDown.skipped.length ? (slowDown.paceMinor < (f.paceMinor ?? 0) ? 'Skip the transfer to savings and slow down' : 'Skip the transfer to savings') : 'Slow down until then'}</h3>
            <p className="muted tnum mt-1 text-[15px]">
              {slowDown.skipped.length > 0 && <>Keep {slowDown.skipped.length === 1 ? `${fmt.date(slowDown.skipped[0]!.date, 'short')}’s ${m(skippedTotal)}` : `the ${m(skippedTotal)} in transfers`} in checking{slowDown.paceMinor < (f.paceMinor ?? 0) ? ', then spend' : '. '}</>}
              {slowDown.paceMinor < (f.paceMinor ?? 0) && <>{slowDown.skipped.length ? ' ' : 'Spend '}about {m(slowDown.paceMinor)} a day until {until}. Your usual is {m(f.paceMinor ?? 0)}. </>}
              Lowest point becomes {slowDown.newLowestMinor > 0 ? '+' : ''}{signed(m, slowDown.newLowestMinor)}.
            </p>
            {slowDown.skipped.length > 0 && <Link to="/recurring" className="btn btn-primary mt-3 w-full">Review the transfer</Link>}
          </div>
        )}
        {fromSavings && (
          <div className={slowDown ? 'pt-4' : ''}>
            <h3 className="text-[17px] font-semibold">Use your savings</h3>
            <p className="muted tnum mt-1 text-[15px]">
              Move {m(fromSavings.amountMinor)} from {name(fromSavings.fromAccountId)} by {fmt.date(fromSavings.byDate, 'short')} and keep your usual pace. {name(fromSavings.fromAccountId)} drops to {m(fromSavings.leftMinor)}{fromSavings.usesGoalMoney ? ', and some of it is money set aside for goals' : ''}.
            </p>
            <button type="button" className="btn mt-3 w-full"
              onClick={() => openSheet({ kind: 'entry', init: { mode: 'transfer', accountId: fromSavings.fromAccountId, toAccountId: fromSavings.toAccountId, amount: toInputString(fromSavings.amountMinor, f.currency) } })}>
              Move {m(fromSavings.amountMinor)} to {name(fromSavings.toAccountId)}
            </button>
          </div>
        )}
      </section>
    </>
  );
}

const KIND_WORD: Record<ForecastKind, string> = {
  pay: 'Payday', income: 'Income', bill: 'Bill', card: 'Card payment', loan: 'Loan payment', saving: 'Transfer · not spending',
  move_in: 'Transfer in', recorded: 'Recorded', pending: 'Pending',
};

/** Everything dated between today and the end of next month, paydays included. */
export function ComingUp({ f }: { f: CashForecast }) {
  const fmt = useFmt();
  const L = useLedger();
  const m: Money = (n) => fmt.money(n, f.currency);
  const sub = (e: ForecastEvent) => {
    if (e.kind === 'pay') return e.estimated ? (e.range ? `Expected · ${m(e.range.lowMinor)} to ${m(e.range.highMinor)}` : e.amountMinor === null ? 'Expected · amount unknown' : 'Expected · from recent pay') : `Payday · ${e.frequency ? FREQUENCY_LABEL[e.frequency].toLowerCase() : 'expected'}`;
    if (e.optional) return `${e.note ?? KIND_WORD[e.kind]} · not counted`;
    const freq = e.frequency && e.kind !== 'saving' ? ` · ${FREQUENCY_LABEL[e.frequency].toLowerCase()}` : '';
    return `${KIND_WORD[e.kind]}${freq}${e.overdue ? ' · overdue' : ''}${e.estimated ? ' · estimated' : ''}`;
  };
  const amount = (e: ForecastEvent) => {
    if (e.amountMinor === null) return '—';
    if (e.optional) return m(-e.amountMinor); // not leaving the balance, so no minus sign
    const typical = e.range && f.pay ? f.pay.typicalMinor : null;
    if (typical !== null) return `~+${m(typical)}`;
    return e.amountMinor > 0 ? `+${m(e.amountMinor)}` : e.kind === 'saving' ? m(-e.amountMinor) : `−${m(-e.amountMinor)}`;
  };
  return (
    <>
      <SectionTitle title="Coming up" aside={<span className="muted tnum text-[13px]">{fmt.date(f.from, 'short')} to {fmt.date(f.to, 'short')}</span>} />
      <section className="card" aria-label="Coming up">
        {f.events.length ? (
          <ul className="divide-y divide-line">
            {f.events.map((e, i) => (
              <li key={`${e.date}-${e.label}-${i}`} className="tnum flex min-h-[68px] items-center gap-3 py-2">
                <DateTile date={e.date} tone={e.overdue ? 'late' : e.date === L.today ? 'today' : 'plain'} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{e.label}</span>
                  <span className="muted block text-[13px]">{sub(e)}</span>
                </span>
                <span className={`font-semibold ${e.amountMinor !== null && e.amountMinor > 0 ? 'text-good' : ''}`}>{amount(e)}</span>
              </li>
            ))}
          </ul>
        ) : <p className="muted text-sm">Nothing is planned before {fmt.date(f.to, 'short')}.</p>}
        <p className="muted mt-2 text-[12px]">Bills and transfers come from your <Link to="/recurring" className="font-semibold text-accent">recurring list</Link>. Paydays come from <Link to="/settings?section=payday" className="font-semibold text-accent">your payday</Link>.</p>
      </section>
    </>
  );
}

/** The last three completed months on average: what comes in against bills, savings and everyday spending. */
export function UsualMonthCard({ u, currency }: { u: UsualMonth; currency: string }) {
  const fmt = useFmt();
  const m: Money = (n) => fmt.money(n, currency);
  const first = u.months[0]!, last = u.months[u.months.length - 1]!;
  const range = u.months.length === 1 ? fmt.date(first.start, 'monthShort') : `${fmt.date(first.start, 'monthShort')} to ${fmt.date(last.start, 'monthShort')}`;
  const out = u.billsMinor + u.goalsMinor + u.everydayMinor;
  const top = Math.max(u.inMinor, out, 1);
  const w = (n: number) => `${(n / top) * 100}%`;
  const rows = [
    { label: 'Money in', value: u.inMinor, color: 'bg-income' },
    { label: 'Bills and loans', value: u.billsMinor, color: 'bg-expense' },
    { label: 'To savings', value: u.goalsMinor, color: 'bg-ink2/40' },
    { label: `Everyday average · ${m(u.everydayPerDayMinor)} a day`, value: u.everydayMinor, color: 'bg-transfer' },
  ];
  return (
    <>
      <SectionTitle title="A usual month" aside={<span className="muted text-[13px]">{range}</span>} />
      <section className="card" aria-label="A usual month">
        <p className="text-[20px] font-bold leading-snug">
          {u.netMinor < 0
            ? <>You spend about <span className="text-warn">{m(-u.netMinor)} more</span> than comes in.</>
            : <>About <span className="text-good">{m(u.netMinor)}</span> is left over.</>}
        </p>
        <div className="mt-4 space-y-1.5" aria-hidden>
          <div className="h-3 rounded-full bg-income" style={{ width: w(u.inMinor) }} />
          <div className="flex h-3 gap-0.5 overflow-hidden rounded-full" style={{ width: w(out) }}>
            {rows.slice(1).filter((r) => r.value > 0).map((r) => <span key={r.label} className={r.color} style={{ flexGrow: r.value }} />)}
          </div>
        </div>
        <dl className="tnum mt-4 space-y-1.5 text-[15px]">
          {rows.map((r) => (
            <div key={r.label} className="flex items-center gap-2.5">
              <span className={`size-2.5 flex-none rounded-[3px] ${r.color}`} aria-hidden />
              <dt className="min-w-0 flex-1">{r.label}</dt>
              <dd className="font-semibold">{m(r.value)}</dd>
            </div>
          ))}
        </dl>
        <p className="muted mt-3 border-t border-line pt-3 text-[13px]">Averaged over {u.months.length === 1 ? 'one completed month' : `${u.months.length} completed months`}. Card spending counts when you spend, not when the card is paid.</p>
      </section>
    </>
  );
}

/** What the forecast leaves out, in words, with the payday link when no payday is set. */
export function ForecastNotes({ f }: { f: CashForecast }) {
  const fmt = useFmt();
  const L = useLedger();
  return (
    <ul className="muted mt-1 space-y-1 px-1 text-[13px]">
      {L.settings.payday == null && <li><Link to="/settings?section=payday" className="font-semibold text-accent">Set your payday</Link> to see your pay in this plan.</li>}
      {f.cardPaymentsUntil && <li>Card and loan payments are only worked out to {fmt.date(f.cardPaymentsUntil, 'short')}. Everyday spending on cards is counted in the daily pace instead.</li>}
      {f.limitations.map((l) => <li key={l}>{fmt.text(l)}</li>)}
      <li>Plan uses your last 3 months. Pay you haven’t set up as a recurring amount shows as a range, and only the low end is counted.</li>
    </ul>
  );
}
