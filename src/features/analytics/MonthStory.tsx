import { expenseCharges } from '@/domain/purchases';
import { useUI } from '@/app/ui';
import { useMemo, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { fitSize } from '@/components/HeroAmount';
import { sliceTones } from '@/components/CategoryDonut';
import type { Tone } from '@/components/categoryTone';
import { CashFlowChart, TrendChart } from '@/components/LazyChart';
import { addDays, dayOfWeek, lastMonths } from '@/domain/dates';
import { currencyExponent } from '@/domain/money';
import { moneyFlow, periodRecords, regulars, spendingPace, weekdayPattern, type MoneyFlow } from '@/domain/monthStory';
import { cashFlowSeries } from '@/domain/reports';
import { wealthHistory } from '@/domain/history';
import { throughToday, type periodInsights } from '@/domain/analytics';
import { Drivers, periodHeadline } from './PeriodStory';

type Report = ReturnType<typeof periodInsights>;
type Budgets = { total: number; over: number; near: number } | null;


/** A small heading over a story card: eyebrow, then the sentence it proves. Every Analytics card uses it. */
export function Story({ eyebrow, title, aside, children }: { eyebrow: string; title: ReactNode; aside?: ReactNode; children?: ReactNode }) {
  return (
    <section className="card money-story">
      <div className="flex items-start justify-between gap-3">
        <p className="muted text-[13px] font-semibold">{eyebrow}</p>
        {aside}
      </div>
      <h2 className="mt-1 text-[20px] font-semibold leading-snug">{title}</h2>
      {children}
    </section>
  );
}

/** A labelled figure on the plum card. The label sits directly before the value. */
function HeroStat({ label, value, tone }: { label: string; value: string; tone?: 'good' | 'bad' }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
      <p className="text-[15px] text-hero-muted">{label}</p>
      <p className={`tnum ml-auto whitespace-nowrap text-[15px] font-semibold ${tone === 'good' ? 'text-good' : tone === 'bad' ? 'text-bad' : ''}`}>{value}</p>
    </div>
  );
}

/** Income on the left splitting into what was kept and the largest categories. */
function FlowChart({ flow, label, tone, currency: cur }: { currency: string; flow: MoneyFlow; label: (id: string | null) => string; tone: (id: string | null) => Tone }) {
  const fmt = useFmt();
  const H = 174, GAP = 6, W = 100;
  // Categories show their own colours, as everywhere else. No category can be green: that is Kept's,
  // a soft green band matching its green amount. Grey is "Everything else".
  const tones = sliceTones(flow.parts.map((p) => ({ tone: p.categoryId ? tone(p.categoryId) : 'grey' })));
  const items = [{ key: 'kept', name: 'Kept', amount: flow.keptMinor, tone: null as Tone | null },
    ...flow.parts.map((p, i) => ({ key: p.categoryId ?? 'rest', name: label(p.categoryId), amount: p.amountMinor, tone: p.categoryId ? tones[i]! : 'grey' as Tone }))]
    .filter((i) => i.amount > 0);
  const usable = H - GAP * (items.length - 1);
  let left = 0, right = 0;
  const bands = items.map((it) => {
    const h = Math.max(2, (it.amount / flow.totalMinor) * usable);
    const lh = (it.amount / flow.totalMinor) * H;
    const b = { ...it, l0: left, l1: left + lh, r0: right, r1: right + h };
    left += lh; right += h + GAP;
    return b;
  });
  const over = (flow.overMinor / flow.totalMinor) * H;
  const describe = bands.map((b) => `${b.name} ${fmt.money(b.amount, cur)}`).join(', ');
  return (
    <div className="mt-3 grid grid-cols-[42%_minmax(0,1fr)] items-center gap-2">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="w-full" style={{ height: H }} role="img" aria-label={`${flow.overMinor ? 'Spending' : 'Income'} of ${fmt.money(flow.totalMinor, cur)} went to: ${describe}`}>
        <rect x="0" y="0" width="3" height={H} rx="1.5" fill="currentColor" opacity={0.85} />
        {flow.overMinor > 0 && <rect x="0" y={H - over} width="3" height={over} rx="1.5" fill="var(--bad)" />}
        {bands.map((b) => (
          <g key={b.key} className={b.tone ? `tone-${b.tone}` : undefined}>
            <path d={`M3 ${b.l0} C50 ${b.l0} 50 ${b.r0} 96 ${b.r0} L96 ${b.r1} C50 ${b.r1} 50 ${b.l1} 3 ${b.l1} Z`} fill={b.tone ? 'var(--tone-dot)' : 'var(--good)'} opacity={b.tone ? 0.8 : 0.35} />
            <rect x="96" y={b.r0} width="4" height={b.r1 - b.r0} rx="1.5" fill={b.tone ? 'var(--tone-dot)' : 'var(--good)'} />
          </g>
        ))}
      </svg>
      <ul aria-hidden className="flex flex-col gap-2 text-[12px] leading-tight">
        {bands.map((b) => (
          <li key={b.key} className="flex items-baseline gap-1">
            {b.tone
              ? <span className={`tone-${b.tone} size-2 shrink-0 rounded-full bg-[var(--tone-dot)]`} />
              : <span className="size-2 shrink-0 rounded-full bg-[var(--good)]" />}
            <span className="flex min-w-0 flex-1 flex-wrap justify-between gap-x-1 [overflow-wrap:anywhere]">
              <span>{b.name}</span>
              <span className={`tnum font-semibold ${b.key === 'kept' ? 'text-good' : ''}`}>{fmt.money(b.amount, cur)}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function FlowHero({ report, title }: { report: Report; title: ReactNode }) {
  const L = useLedger();
  const fmt = useFmt();
  const { summary: s, before } = report;
  const cur = s.currency;
  const m = (n: number) => fmt.money(n, cur);
  const monthly = report.current.kind === 'month';
  const flow = useMemo(() => moneyFlow(s, report.spending), [s, report.spending]);
  const hundred = 100 * 10 ** currencyExponent(cur);
  const name = (id: string | null) => (id ? L.categoriesById.get(id)?.name ?? 'Uncategorized' : 'Everything else');
  return (
    <section className="hero" aria-labelledby="flow-title">
      <div className="relative z-[1]">
        <p className="text-[13px] font-semibold text-hero-muted">{title}</p>
        <h2 id="flow-title" className="mt-1 text-[20px] font-semibold leading-snug">
          {flow && !flow.overMinor
            ? <>Of every {fmt.money(hundred, cur, { whole: true })} that came in, you kept <span className="text-good">{fmt.money(flow.keptPerHundred * 10 ** currencyExponent(cur), cur, { whole: true })}</span>.</>
            : periodHeadline(report, L.today, m)}
        </h2>
        {!monthly && flow && !flow.overMinor && <p className="mt-1 text-[15px] text-hero-muted">{periodHeadline(report, L.today, m)}</p>}
        {flow && <FlowChart currency={cur} flow={flow} label={name} tone={L.toneOf} />}
        {!!flow?.overMinor && flow.incomeMinor > 0 && <p className="mt-2 text-[12px] text-hero-muted">The red part of the bar is spending beyond what came in.</p>}
        {!!s.entryCount && (
          <div className="mt-3 space-y-2 border-t border-line pt-3">
            <HeroStat label="Income" value={m(s.income)} />
            <HeroStat label="Net spending" value={m(s.spending)} />
            {!monthly && s.savingsRate !== null && s.spending >= 0 && <HeroStat label="Savings rate" value={fmt.pct(s.savingsRate, 1)} />}
            {!monthly && <HeroStat label="Net cash flow" value={fmt.money(s.netCashFlow, cur, { signDisplay: 'exceptZero' })} tone={s.netCashFlow < 0 ? 'bad' : undefined} />}
            {!!s.debtRepayments && <HeroStat label="Debt principal repaid" value={m(s.debtRepayments)} />}
            {!!s.movedToSavings && <HeroStat label={s.movedToSavings > 0 ? 'Moved to savings' : 'Moved from savings'} value={m(Math.abs(s.movedToSavings))} />}
          </div>
        )}
        {before && <p className="mt-3 text-[12px] text-hero-muted">{fmt.date(report.previous.start, 'short')} – {fmt.date(report.previous.end, 'short')}: <span className="whitespace-nowrap">{m(before.income)} in</span>, <span className="whitespace-nowrap">{m(before.spending)} out</span>, <span className="whitespace-nowrap">{fmt.money(before.netCashFlow, cur, { signDisplay: 'exceptZero' })} net</span>.</p>}
      </div>
    </section>
  );
}

/** Spending changes by category against the same point last period, with the entries behind them. */
export function ChangesCard({ report, budgets }: { report: Report; budgets: Budgets }) {
  const L = useLedger();
  const fmt = useFmt();
  const [open, setOpen] = useState(false);
  const { summary: s, before, moves, previous } = report;
  const cur = s.currency;
  const spendMoves = moves.filter((r) => r.kind === 'expense').slice(0, 6);
  const hasRows = moves.length > 0 || report.spending.length > 0 || report.income.length > 0;
  if (!hasRows) return null;
  const delta = before ? s.spending - before.spending : 0;
  const since = report.current.start.slice(8) === '01' || L.prefs.monthStartDay !== 1 ? fmt.date(previous.start, 'monthName') : 'the previous period';
  const max = Math.max(1, ...spendMoves.map((r) => Math.abs(r.delta)));
  // Every row's amount column is as wide as the longest one, so the bars line up.
  const longest = Math.max(7, ...spendMoves.map((r) => fmt.money(r.delta, cur, { signDisplay: 'exceptZero', whole: true }).length));
  const cols = `minmax(0,1fr) minmax(0,1fr) ${longest * 9}px`;
  const title = !before ? 'Behind the totals'
    : delta === 0 ? `Spending matched ${since}.`
    : `${fmt.money(Math.abs(delta), cur)} ${delta > 0 ? 'more' : 'less'} spent than ${since}.`;
  return (
    <Story eyebrow={before ? `What changed since ${since}` : 'By category'} title={title}>
      {before && spendMoves.length > 0 && (
        <div className="mt-4">
          <div className="muted mb-1 grid gap-2 text-[11px]" style={{ gridTemplateColumns: cols }}><span /><span className="flex justify-between px-1"><span>Less</span><span>More</span></span><span /></div>
          <ul>
            {spendMoves.map((r) => {
              const w = (Math.abs(r.delta) / max) * 50;
              return (
                <li key={r.id} className="grid min-h-8 items-center gap-2 text-[15px]" style={{ gridTemplateColumns: cols }}>
                  <span className="truncate font-medium">{L.categoriesById.get(r.id)?.name ?? 'Uncategorized'}</span>
                  <span className="relative h-2.5" aria-hidden>
                    <span className="absolute inset-y-[-6px] left-1/2 w-px bg-line" />
                    <span className={`absolute inset-y-0 rounded-full ${r.delta > 0 ? 'left-1/2 bg-[var(--warn)]' : 'right-1/2 bg-[var(--good)]'}`} style={{ width: `${w}%`, opacity: 0.4 + 0.6 * (Math.abs(r.delta) / max) }} />
                  </span>
                  <span className={`tnum whitespace-nowrap text-right font-semibold ${r.delta > 0 ? 'text-warn' : 'text-good'}`}>{fmt.money(r.delta, cur, { signDisplay: 'exceptZero', whole: true })}</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <button type="button" className="mt-4 flex min-h-11 w-full items-center justify-between rounded-[14px] bg-chip px-4 text-[15px] font-semibold" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {open ? 'Hide the purchases behind it' : 'See the purchases behind it'}<ChevronDown className={`size-4 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {open && <div className="mt-2"><Drivers report={report} budgets={budgets} /></div>}
    </Story>
  );
}

/** Average spending by weekday over the last eight weeks. */
export function WeekCard({ currency }: { currency: string }) {
  const L = useLedger();
  const fmt = useFmt();
  const w = useMemo(() => weekdayPattern(L.state, currency, L.today), [L.state, currency, L.today]);
  if (!w) return null;
  // A date for each weekday, Sunday first, to name it in the user's language.
  const dayDate = (i: number) => addDays(L.today, ((i - dayOfWeek(L.today)) + 7) % 7 - 7);
  const max = Math.max(1, ...w.averages);
  const m = (n: number) => fmt.money(n, currency, { whole: true });
  const order = [0, 1, 2, 3, 4, 5, 6].map((i) => (i + L.prefs.weekStartsOn) % 7);
  return (
    <Story eyebrow={`Your week · last ${w.weeks} weeks`}
      title={<>{fmt.date(dayDate(w.top), 'weekdayName')} is your most expensive day: {m(w.averages[w.top]!)} on average, against {m(w.othersMinor)} on other days.</>}>
      {w.leftOut > 0 && <p className="muted mt-1 text-[13px]">Leaves out {w.leftOut === 1 ? 'one large payment' : `${w.leftOut} large payments`}, each over a quarter of these weeks’ spending, so bills and one-offs don’t hide your everyday pattern.</p>}
      <div className="mt-4 grid grid-cols-7 items-end gap-1.5" role="img" aria-label={order.map((i) => `${fmt.date(dayDate(i), 'weekdayShort')} ${m(w.averages[i]!)}`).join(', ')}>
        {order.map((i) => (
          <div key={i} className="flex min-w-0 flex-col items-center gap-1" aria-hidden>
            <span className={`tnum text-[10px] ${i === w.top ? 'font-bold' : 'muted'}`}>{m(w.averages[i]!)}</span>
            <span className={`w-full rounded-[8px] ${i === w.top ? 'bg-btn' : 'bg-accent-t'}`} style={{ height: `${Math.max(6, (w.averages[i]! / max) * 110)}px` }} />
            <span className={`text-[11px] ${i === w.top ? 'font-bold' : 'muted'}`}>{fmt.date(dayDate(i), 'weekdayShort')}</span>
          </div>
        ))}
      </div>
    </Story>
  );
}

/** Merchants visited at least twice in the period. */
export function RegularsCard({ report }: { report: Report }) {
  const L = useLedger();
  const fmt = useFmt();
  const cur = report.summary.currency;
  const current = report.current;
  const rows = useMemo(() => regulars(L.state, cur, current), [L.state, cur, current]);
  const [expanded, setExpanded] = useState('');
  const { openSheet } = useUI();
  const purchases = useMemo(() => expanded ? expenseCharges(L.state, cur, current.end)
    .filter(c => c.date >= current.start && c.merchant.toLocaleLowerCase() === expanded.toLocaleLowerCase())
    .sort((a,b) => b.date.localeCompare(a.date)) : [], [expanded, L.state, cur, current]);
  const top = rows[0];
  if (!top) return null;
  const ongoing = report.current.end >= L.today;
  return (
    <Story eyebrow="Your regulars" title={`${top.count} visits to ${top.merchant}${ongoing ? ' so far' : ''}, about ${fmt.money(top.averageMinor, cur)} each.`}>
      <ul className="mt-3 divide-y divide-line">
        {rows.map((r) => (
          <li key={r.merchant}>
            <button type="button" aria-expanded={expanded === r.merchant}
              onClick={() => setExpanded(expanded === r.merchant ? '' : r.merchant)}
              className="flex w-full min-h-[64px] items-center gap-3 text-left">
            <span aria-hidden className="grid size-10 flex-none place-items-center rounded-full bg-accent-t text-[15px] font-bold text-ink2">{r.merchant.slice(0, 1).toLocaleUpperCase()}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{r.merchant}</span>
              <span className="muted block text-[13px]">{r.count} visits · {fmt.money(r.averageMinor, cur)} each</span>
            </span>
            <span className="tnum font-semibold">{fmt.money(r.totalMinor, cur)}</span>
            <ChevronDown aria-hidden size={16} className="expand-icon shrink-0"/>
            </button>
            {expanded === r.merchant && <div className="purchase-breakdown">
              {purchases.map(c => <button type="button" key={c.entryId}
                className="flex min-h-11 w-full flex-wrap items-center justify-between gap-x-2 text-sm"
                onClick={() => openSheet({kind:'tx',id:c.entryId})}>
                <span>{fmt.date(c.date,'short')}</span>
                <strong className="tnum">{fmt.money(c.netMinor,cur)}{c.netMinor !== c.amountMinor && ' after refund'} ›</strong>
              </button>)}
            </div>}
          </li>
        ))}
      </ul>
    </Story>
  );
}

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'good' }) {
  return (
    <div className="card min-w-0 !p-4">
      <p className="muted text-[12px]">{label}</p>
      <p className={`tnum fit-box whitespace-nowrap font-extrabold leading-tight ${tone === 'good' ? 'text-good' : ''}`}><span style={{ fontSize: fitSize(value, '24px') }}>{value}</span></p>
      {sub && <p className="muted line-clamp-2 [overflow-wrap:anywhere] text-[12px]">{sub}</p>}
    </div>
  );
}

/** Day-level records for the period so far. */
export function RecordsSection({ report, title }: { report: Report; title: string }) {
  const L = useLedger();
  const fmt = useFmt();
  const cur = report.summary.currency;
  const { current, previous, before } = report;
  const now = useMemo(() => periodRecords(L.state, cur, current, L.today), [L.state, cur, current, L.today]);
  const then = useMemo(() => (before ? periodRecords(L.state, cur, previous, L.today) : null), [L.state, cur, before, previous, L.today]);
  const largestCategory = now.largest && L.categoriesById.get(L.state.postings.find((p) => p.entryId === now.largest!.entryId && p.ledgerKind === 'category')?.ledgerId ?? '')?.name;
  if (!now.biggestDay && report.summary.grossSpending === 0) return null;
  const m = (n: number) => fmt.money(n, cur);
  const nos = now.noSpendDays;
  return (
    <section aria-labelledby="records-title">
      <h2 id="records-title" className="muted mb-2 px-1 text-[13px] font-semibold">{title}</h2>
      <div className="grid grid-cols-2 gap-3">
        {now.biggestDay && <Tile label="Biggest day" value={m(now.biggestDay.amountMinor)} sub={fmt.date(now.biggestDay.date, 'weekday')} />}
        <Tile label="Average day" value={now.averageDayMinor === null ? '—' : m(now.averageDayMinor)}
          sub={now.averageDayMinor === null ? 'After today ends' : then?.averageDayMinor != null ? `Last period ${m(then.averageDayMinor)}` : `Over ${now.days} ${now.days === 1 ? 'day' : 'days'}`} />
        {now.biggestDay && <Tile label="No-spend days" value={String(nos.length)} tone={nos.length ? 'good' : undefined}
          sub={nos.length === 0 ? 'Every day had spending' : nos.length <= 2 ? nos.map((d) => fmt.date(d, 'short')).join(' and ') : `Latest ${fmt.date(nos[nos.length - 1]!, 'short')}`} />}
        {now.largest && <Tile label="Largest purchase" value={m(now.largest.netMinor)} sub={`${now.largest.merchant || largestCategory || 'No merchant'}, ${fmt.date(now.largest.date, 'short')}`} />}
      </div>
    </section>
  );
}

type LongMode = 'spending' | 'flow' | 'worth';

/** Twelve months of spending with this month's pace, cash flow, or net worth. */
export function LongView({ currency, focus }: { currency: string; focus: LongMode }) {
  const L = useLedger();
  const fmt = useFmt();
  const pace = useMemo(() => spendingPace(L.state, currency, L.today, L.prefs), [L.state, currency, L.today, L.prefs]);
  const flow = useMemo(() => cashFlowSeries(L.state, lastMonths(12, L.today, L.prefs).map((p) => throughToday(p, L.today)), currency).map((p) => ({
    label: fmt.date(p.period.start, 'monthShort'), fullLabel: fmt.date(p.period.start, 'month'), income: p.income, spending: p.spending,
  })), [L.state, L.today, L.prefs, currency, fmt]);
  const wealth = useMemo(() => wealthHistory(L.state, lastMonths(12, L.today, L.prefs), currency, L.today).map((p) => ({
    label: fmt.date(p.period.start, 'monthShort'), fullLabel: fmt.date(p.period.start, 'month'), value: p.netWorth,
  })), [L.state, L.today, L.prefs, currency, fmt]);
  const hasWorth = L.state.accounts.some((a) => a.currencyCode === currency);
  const completed = flow.slice(0, -1).filter((p) => p.income || p.spending);
  const deficits = completed.filter((p) => p.spending > p.income);
  const anySpending = pace.months.some((x) => x.spending > 0);
  if (!anySpending && !completed.length && !hasWorth) return null;
  const m = (n: number) => fmt.money(n, currency, { whole: true });
  // Totals in sentences keep cents, so they match the same totals elsewhere on the screen; bar labels round.
  const full = (n: number) => fmt.money(n, currency);
  const month = fmt.date(pace.months[pace.months.length - 1]!.period.start, 'monthName');
  const max = Math.max(1, ...pace.months.map((x) => x.spending), pace.averageMinor ?? 0);
  if (focus === 'worth' && !hasWorth) return <p>Add an account to track net worth.</p>;
  const shown = focus;
  return (
    <section className="card" aria-label="The long view">
      <p className="muted mb-2 text-[13px] font-semibold">The long view</p>
      {shown === 'spending' && (
        <>
          <h2 className="mt-4 text-[20px] font-semibold leading-snug">
            {pace.typicalSoFarMinor !== null && pace.soFarMinor > 0
              ? `${full(pace.soFarMinor)} spent in ${month} so far, ${pace.soFarMinor > pace.typicalSoFarMinor ? 'more than' : pace.soFarMinor < pace.typicalSoFarMinor ? 'less than' : 'the same as'} the ${full(pace.typicalSoFarMinor)} you usually spend by this point.`
              : 'Net spending, month by month.'}
          </h2>
          <div className="relative mt-4 grid h-[120px] grid-cols-12 items-end gap-1.5" role="img"
            aria-label={pace.months.map((x) => `${fmt.date(x.period.start, 'month')} ${m(x.spending)}`).join(', ')}>
            {pace.averageMinor !== null && <span aria-hidden className="absolute inset-x-0 border-t border-dashed border-ink2/40" style={{ bottom: `${(pace.averageMinor / max) * 100}%` }} />}
            {pace.months.map((x, i) => {
              const last = i === pace.months.length - 1;
              return (
                <span key={x.period.start} aria-hidden className="relative flex h-full flex-col justify-end">
                  <span className={`rounded-[6px] ${last ? 'bg-btn' : 'bg-accent-t'}`} style={{ height: `${Math.max(2, (Math.max(0, x.spending) / max) * 100)}%` }} />
                </span>
              );
            })}
          </div>
          <div aria-hidden className="muted mt-1.5 grid grid-cols-12 gap-1.5 text-center text-[10px]">
            {pace.months.map((x, i) => <span key={x.period.start} className={i === pace.months.length - 1 ? 'font-bold text-ink' : ''}>{fmt.date(x.period.start, 'monthShort').slice(0, 1)}</span>)}
          </div>
          {pace.averageMinor !== null && <p className="muted mt-3 text-[12px]">The dashed line is your average month, {full(pace.averageMinor)}, over completed months with spending. {month} is still in progress.</p>}
        </>
      )}
      {shown === 'flow' && completed.length > 0 && (
        <>
          <h2 className="mt-4 mb-3 text-[17px] font-bold">Last 12 months</h2>
          <p className="mb-3 text-sm">{deficits.length ? `Spending exceeded income in ${deficits.length} of ${completed.length} completed months with activity.` : 'Income covered spending in every completed month with activity.'}</p>
          <CashFlowChart data={flow} currency={currency} />
        </>
      )}
      {shown === 'flow' && !completed.length && <p className="muted mt-4 text-sm">Cash flow appears once a month is complete.</p>}
      {shown === 'worth' && <><h2 className="mt-4 mb-3 text-[17px] font-bold">Net worth, month by month</h2><TrendChart data={wealth} currency={currency} name="Net worth" /></>}
    </section>
  );
}

