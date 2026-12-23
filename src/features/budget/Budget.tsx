import { CurrencySwitch } from '@/components/CurrencyTracking';
import { rememberView, useBudgetTab, useSessionState } from '@/app/sessionState';
import { useNavigate } from 'react-router';
import { useState } from 'react';
import { ArrowLeftRight, PiggyBank, Plus, Target } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { Card, EmptyState, IconTile, Page, ProgressBar, SectionTitle, Segmented, StatusBadge } from '@/components/ui';
import { DailyAmount } from '@/components/DailyAmount';
import { HeroAmount } from '@/components/HeroAmount';
import { categoryIcon } from '@/features/transactions/EntryPickers';
import { budgetHistory, budgetRows, budgetBillsDue, dailyBudget, budgetTotals, daysLeft, elapsedShare, projectBudget, unbudgetedSpending, type BudgetProgress, type BudgetTotals } from '@/domain/budgets';
import { frequencies, goalSchedule } from '@/domain/goalSchedule';
import { sinkingFunds } from '@/domain/planning';
import { goalProgress, goalTotals } from '@/domain/goals';
import { BudgetSheet } from './BudgetSheet';
import { GoalSheet } from './GoalSheet';
import { Plan } from './Plan';

/** Monthly budgets and savings goals. Both are read against the journal and never write to it. */
export function Budget() {
  const [tab, setTab] = useBudgetTab();
  const { base } = useLedger();
  return (
    <Page title="Budget" avatar action={<CurrencySwitch />}>
      <Segmented label="Budget section" value={tab} onChange={setTab} options={[{ value: 'budgets', label: 'Budgets' }, { value: 'goals', label: 'Goals' }, { value: 'plan', label: 'Plan' }]} />
      {tab === 'budgets' ? <Budgets /> : tab === 'goals' ? <Goals /> : <Plan key={base} />}
    </Page>
  );
}

const TONE = { ok: 'good', near: 'warn', over: 'bad' } as const;
const WORD = { ok: 'On track', near: 'Near the limit', over: 'Over budget' } as const;

/** The month's budgets in one figure, with an even-pace mark. */
function BudgetHero({ totals, month, risky }: { totals: BudgetTotals; month: string; risky: string[] }) {
  const fmt = useFmt();
  const m = (n: number) => fmt.money(n, totals.currency);
  const over = totals.remainingMinor < 0;
  const share = totals.amountMinor > 0 ? Math.max(0, Math.min(1, totals.spentMinor / totals.amountMinor)) : 0;
  return (
    <section className={`hero ${over ? 'short' : ''}`} aria-labelledby="budget-hero">
      <div className="relative z-[1]">
        <p id="budget-hero" className="text-[13px] font-semibold text-hero-muted">{over ? `Over budget in ${month}` : `Budget left in ${month}`}</p>
        <HeroAmount text={m(Math.abs(totals.remainingMinor))} currency={totals.currency} />
        {totals.perDayMinor !== null && (
          <p className="mt-3 text-[15px] text-ink"><DailyAmount kind="budget" result={totals} /></p>
        )}
        <div className="relative mt-4">
          <div className="h-2.5 overflow-hidden rounded-full bg-[var(--hero-track)]" aria-hidden><div className={`h-full rounded-full ${over ? 'bg-[#ff453a]' : 'bg-btn'}`} style={{ width: `${share * 100}%` }} /></div>
          <span aria-hidden className="absolute -top-1 h-[18px] w-[2px] -translate-x-1/2 rounded-full bg-ink" style={{ left: `${totals.elapsedShare * 100}%` }} />
        </div>
        <div className="mt-2 flex justify-between text-[12px] text-hero-muted">
          <span><strong className="tnum text-ink">{m(totals.spentMinor)}</strong> of {m(totals.amountMinor)} spent</span>
          <span className="whitespace-nowrap">{totals.daysLeft} {totals.daysLeft === 1 ? 'day' : 'days'} left</span>
        </div>
        {risky.length > 0 && (
          <p className="mt-4 rounded-[16px] bg-warn-t px-4 py-3 text-[15px] text-warn">
            {risky.length === 1 ? `${risky[0]} is` : `${risky.slice(0, -1).join(', ')} and ${risky[risky.length - 1]} are`} expected to end over the limit at the usual pace.
          </p>
        )}
        <p className="mt-3 text-[12px] text-hero-muted">{totals.overall ? '' : 'Your category budgets added up. '}The upright mark shows how far through the month you are: a bar that stops short of it is spending slower than an even pace.</p>
      </div>
    </section>
  );
}

function Budgets() {
  const L = useLedger();
  const fmt = useFmt();
  const navigate = useNavigate();
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const budgets = L.plans.budgets;
  const { rows, monthlySpending } = budgetRows(budgets, L.state, L.today, L.prefs);
  const context = { state: L.state, recurring: L.recurring };
  const due = new Map(rows.map(p => [p.budget.id, budgetBillsDue(p, context)]));
  const name = (p: BudgetProgress) => (p.budget.categoryId ? L.categoriesById.get(p.budget.categoryId)?.name ?? 'Category' : 'All spending');
  const projections = new Map(rows.map((p) => [p.budget.id, projectBudget(p, L.today, context, due.get(p.budget.id))]));
  const active = (p: BudgetProgress) => p.period.start <= L.today && L.today <= p.period.end;
  const warning = (p: BudgetProgress) => projections.get(p.budget.id)?.willExceed || (due.get(p.budget.id) ?? 0) > p.remainingMinor;
  const needs = rows.filter((p) => active(p) && (p.status !== 'ok' || warning(p)));
  const fine = rows.filter((p) => active(p) && !needs.includes(p));
  const totals = budgetTotals(rows, L.base, L.today, due);
  const monthRows = rows.filter((p) => p.budget.period === 'monthly' && p.budget.currencyCode === L.base);
  const unbudgeted = monthRows[0] ? unbudgetedSpending(monthlySpending.get(L.base) ?? new Map(), budgets, L.base) : null;
  const seePurchases = ({ budget, period }: BudgetProgress) => {
    const categoryId = budget.categoryId ?? '';
    for (const key of ['accountId', 'q', 'min', 'max']) rememberView('activity.' + key, '');
    rememberView('activity.type', 'all');
    rememberView('activity.from', period.start);
    rememberView('activity.to', period.end);
    rememberView('activity.currency', budget.currencyCode);
    rememberView('activity.categoryId', categoryId);
    navigate('/transactions');
  };
  const add = (
    <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}><Plus className="size-4" aria-hidden /> New budget</button>
  );
  const sentence = (p: BudgetProgress) => {
    const c = p.budget.currencyCode;
    const pr = projections.get(p.budget.id);
    const left = daysLeft(p.period, L.today);
    if (p.remainingMinor < 0) return <>{fmt.money(-p.remainingMinor, c)} over the limit with {left} {left === 1 ? 'day' : 'days'} to go.</>;
    const bills = due.get(p.budget.id) ?? 0;
    if (bills > p.remainingMinor) return <>Unpaid bills alone exceed the remaining budget by {fmt.money(bills - p.remainingMinor, c)}.</>;
    if (pr?.willExceed) return <>On pace to end about <strong className="text-warn">{fmt.money(pr.exceedByMinor, c)} over</strong> (estimate). Keep to {fmt.money(dailyBudget(p.remainingMinor, bills, left), c)} a day{bills ? ' after bills' : ''} to land on budget.</>;
    if (pr) return <>Expected to end near {fmt.money(pr.projectedMinor, c)} (estimate), {left} {left === 1 ? 'day' : 'days'} left.</>;
    return <>{left} {left === 1 ? 'day' : 'days'} left.</>;
  };
  const head = (p: BudgetProgress, big: boolean) => {
    const c = p.budget.currencyCode;
    const risk = active(p) && warning(p) && p.status !== 'over';
    const tone = risk ? 'warn' : TONE[p.status];
    const label = !active(p) ? (p.period.start > L.today ? 'Upcoming' : 'Ended') : risk ? 'Likely to exceed' : WORD[p.status];
    const Icon = categoryIcon(p.budget.categoryId ? L.categoriesById.get(p.budget.categoryId)?.iconKey : 'receipt');
    const over = p.remainingMinor < 0;
    return (
      <button type="button" className="w-full text-left" onClick={() => setEditing(p.budget.id)} aria-label={`Edit budget: ${name(p)}`}>
        <div className="flex items-center gap-3">
          <IconTile tone={tone}><Icon className="size-5" aria-hidden /></IconTile>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[17px] font-semibold">{name(p)}</span>
            {p.budget.period === 'custom' && <span className="block text-sm">{fmt.date(p.period.start)} – {fmt.date(p.period.end)}</span>}
            <span className="tnum muted block text-[15px]">{fmt.money(p.spentMinor, c)} of {fmt.money(p.amountMinor, c)}</span>
          </span>
          <span className="text-right">
            <span className={`tnum block font-bold ${big ? 'text-[20px]' : 'text-[17px]'} ${over ? 'text-bad' : ''}`}>{fmt.money(Math.abs(p.remainingMinor), c)}</span>{' '}
            <span className="muted block text-[12px]">{over ? 'over' : 'left'}</span>
          </span>
        </div>
        <div className="mt-3"><ProgressBar value={p.ratio} tone={p.status === 'over' ? 'bad' : risk || p.status === 'near' ? 'warn' : 'good'} label={`${name(p)} used`} marker={elapsedShare(p.period, L.today)} /></div>
        {big && <div className="mt-3 flex items-start justify-between gap-3"><p className="text-[15px]">{sentence(p)}</p><StatusBadge tone={tone}>{label}</StatusBadge></div>}
        {!big && active(p) && <span className="sr-only">{label}</span>}
      </button>
    );
  };
  return (
    <>
      {rows.length === 0 ? (
        <Card>
          <EmptyState icon={<PiggyBank className="size-6" aria-hidden />} title="No budgets yet" action={add}>
            Set a monthly limit for a category, or for all spending. Refunds count against what you spent; transfers and card payments never do.
          </EmptyState>
        </Card>
      ) : (
        <>
          {totals && <BudgetHero totals={totals} month={fmt.date(monthRows[0]?.period.start ?? L.today, 'monthName')} risky={monthRows.filter((p) => warning(p) && p.remainingMinor >= 0).map(name)} />}
          {needs.length > 0 && (
            <>
              <SectionTitle title="Needs attention" aside={<span className="muted text-[13px]">Riskiest first</span>} />
              {needs.map((p) => (
                <section key={p.budget.id} className="card">
                  {head(p, true)}
                  {p.budget.categoryId && (
                    <div className="mt-4 grid grid-cols-2 gap-2">
                      <button type="button" className="btn btn-primary" onClick={() => setEditing(p.budget.id)}>Adjust budget</button>
                      <button type="button" className="btn" onClick={() => seePurchases(p)}>See purchases</button>
                    </div>
                  )}
                </section>
              ))}
            </>
          )}
          {fine.length > 0 && (
            <>
              <SectionTitle title="On track" aside={<span className="muted text-[13px]">{fine.length} {fine.length === 1 ? 'budget' : 'budgets'}</span>} />
              <Card><ul className="divide-y divide-line">{fine.map((p) => <li key={p.budget.id} className="py-3 first:pt-0 last:pb-0">{head(p, false)}</li>)}</ul></Card>
            </>
          )}
          {['Upcoming', 'Ended'].map(title => {
            const list = rows.filter(p => title === 'Upcoming' ? p.period.start > L.today : p.period.end < L.today);
            return list.length > 0 && <Card key={title} title={title}>{list.map(p => <div key={p.budget.id}>{head(p, false)}</div>)}</Card>;
          })}
          {unbudgeted && (
            <section className="card flex items-center gap-3 border border-dashed border-chip-line !bg-transparent">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{fmt.money(unbudgeted.totalMinor, L.base)} isn’t in any budget</p>
                <p className="muted text-[13px]">{unbudgeted.categories.slice(0, 3).map((c) => `${L.categoriesById.get(c.categoryId)?.name ?? 'Category'} ${fmt.money(c.amountMinor, L.base, { whole: true })}`).join(' · ')}</p>
              </div>
              <button type="button" className="min-h-11 flex-none font-semibold text-accent" onClick={() => setEditing('new')}>Add budget</button>
            </section>
          )}
          <div className="flex justify-center">{add}</div>
          <History />
        </>
      )}
      {editing && <BudgetSheet id={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

/** The last few months for each monthly budget, newest first. */
function History() {
  const L = useLedger();
  const fmt = useFmt();
  const monthly = L.plans.budgets.filter((b) => b.period === 'monthly');
  const items = monthly.map((b) => ({ b, h: budgetHistory(b, L.state, L.today, L.prefs, 6).slice(1) })).filter((x) => x.h.length);
  if (!items.length) return null;
  return (
    <Card title="Earlier months">
      <ul className="divide-y divide-line">
        {items.map(({ b, h }) => (
          <li key={b.id} className="py-3">
            <p className="font-semibold">{b.categoryId ? L.categoriesById.get(b.categoryId)?.name ?? 'Category' : 'All spending'}</p>
            <ul className="mt-1 space-y-1">
              {h.map((p) => (
                <li key={p.period.start} className="tnum flex justify-between text-[15px]">
                  <span className="muted">{fmt.date(p.period.start, 'month')}</span>
                  <span className={p.status === 'over' ? 'text-bad' : ''}>{fmt.money(p.spentMinor, b.currencyCode)} / {fmt.money(p.amountMinor, b.currencyCode)}</span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </Card>
  );
}

const GOAL_COLORS = ['#bf5af2', '#ff9f0a', '#0a84ff', '#30d158', '#ff375f'];

function Goals() {
  const L = useLedger();
  const fmt = useFmt();
  const [open, setOpen] = useState<string | 'new' | null>(null);
  const [showArchived, setShowArchived] = useSessionState<boolean>('budget.archived', false);
  const all = L.plans.goals.map((g) => goalProgress(g, L.plans.contributions, L.today));
  const rank = { high: 0, normal: 1, low: 2 };
  const active = all.filter((p) => !p.goal.isArchived).sort((a, b) =>
    rank[a.goal.savingsPlan?.priority ?? 'normal'] - rank[b.goal.savingsPlan?.priority ?? 'normal']);
  const monthly = sinkingFunds(L.plans.goals, L.plans.contributions, L.base, L.today, L.prefs);
  const archived = all.filter((p) => p.goal.isArchived);
  const totals = goalTotals(all, L.base);
  const late = active.filter((p) => p.overdue);
  const going = active.filter((p) => !p.overdue && !p.reached);
  const reached = active.filter((p) => p.reached);
  const add = (
    <button type="button" className="btn btn-primary" onClick={() => setOpen('new')}><Plus className="size-4" aria-hidden /> New goal</button>
  );
  const card = (p: (typeof all)[number]) => {
    const c = p.goal.currencyCode;
    const plan = goalSchedule(p.goal, L.plans.contributions, L.today);
    const deadline = plan?.target ?? p.goal.targetDate;
    const account = p.goal.accountId ? L.accountsById.get(p.goal.accountId)?.name : undefined;
    return (
      <li key={p.goal.id} className="card">
        <button type="button" className="w-full text-left" onClick={() => setOpen(p.goal.id)} aria-label={`Open goal: ${p.goal.name}`}>
          <div className="flex items-center gap-3">
            <IconTile tone={p.reached ? 'good' : p.overdue ? 'bad' : 'accent'}><Target className="size-5" aria-hidden /></IconTile>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[17px] font-semibold">{p.goal.name}</span>
              <span className="muted block truncate text-[15px]">{deadline ? `By ${fmt.date(deadline)}` : 'No date'}{account ? ` · ${account}` : ''}</span>
            </span>
            {p.reached ? <StatusBadge tone="good">Reached</StatusBadge> : p.overdue ? <StatusBadge tone="bad">Past target date</StatusBadge> : p.goal.savingsPlan?.paused ? <StatusBadge tone="neutral">Paused</StatusBadge> : plan ? <StatusBadge tone={plan.status === 'Behind' ? 'warn' : 'good'}>{plan.status}</StatusBadge> : !deadline ? <StatusBadge tone="neutral">No date</StatusBadge> : null}
          </div>
          <div className="tnum mt-4 flex items-baseline justify-between gap-2">
            <span className="text-[24px] font-extrabold">{fmt.money(p.savedMinor, c)}</span>
            <span className="muted text-[15px]">of {fmt.money(p.goal.targetMinor, c)}</span>
          </div>
          <div className="mt-2"><ProgressBar value={p.ratio} tone={p.reached ? 'good' : 'neutral'} label={`${p.goal.name} progress`} /></div>
          {plan && (
            <div className="mt-3 rounded-2xl bg-chip p-3">
              <p className="text-[15px] font-semibold">{frequencies[plan.frequency]} · {fmt.money(plan.nextAmount, c)} by {fmt.date(plan.next, 'short')}</p>
              <p className="muted mt-1 text-sm">{fmt.money(plan.remaining, c)} left · {plan.days} days to go{!p.goal.savingsPlan?.reserve ? ' · Safe to Spend off' : c !== L.base ? ' · Outside home currency' : ' · Safe to Spend on'}</p>
            </div>
          )}
          {!plan && p.perMonthMinor !== null && p.goal.targetDate && !p.reached && (
            <p className="mt-3 text-[15px]"><strong>{fmt.money(p.perMonthMinor, c)} a month</strong> gets you there by {fmt.date(p.goal.targetDate as string)} (estimate).</p>
          )}
          {p.overdue && <p className="mt-3 text-[15px]">{fmt.money(p.remainingMinor, c)} still to go. Open the goal to set a new date.</p>}
          {!deadline && !p.goal.savingsPlan?.paused && !p.reached && <p className="muted mt-3 text-[15px]">{fmt.money(p.remainingMinor, c)} to go. Add a date to see a monthly amount.</p>}
        </button>
      </li>
    );
  };
  const group = (title: string, list: typeof all) => list.length > 0 && (
    <>
      <SectionTitle title={title} />
      <ul className="flex flex-col gap-3">{list.map(card)}</ul>
    </>
  );
  return (
    <>
      {active.length === 0 && archived.length === 0 ? (
        <Card>
          <EmptyState icon={<Target className="size-6" aria-hidden />} title="No savings goals yet" action={add}>
            A goal is a label on money you already have. Setting money aside never changes your balances, income or spending.
          </EmptyState>
        </Card>
      ) : (
        <>
          {totals && (
            <section className="hero" aria-labelledby="goals-hero">
              <div className="relative z-[1]">
                <div className="flex items-start justify-between gap-3">
                  <p id="goals-hero" className="text-[13px] font-semibold text-hero-muted">Saved for goals</p>
                  {late.length > 0 && <span className="hero-chip warn">{late.length} past date</span>}
                </div>
                <HeroAmount text={fmt.money(totals.savedMinor, L.base)} currency={L.base} />
                <p className="mt-2 text-[15px] text-hero-muted">Across {active.length} {active.length === 1 ? 'goal' : 'goals'}, {fmt.money(totals.targetMinor, L.base)} targeted in all.</p>
                {totals.parts.length > 0 && (
                  <>
                    <div className="mt-4 flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-[var(--hero-track)]" aria-hidden>
                      {totals.parts.map((g, i) => <span key={g.goalId} style={{ width: `${(g.savedMinor / Math.max(totals.targetMinor, totals.savedMinor)) * 100}%`, background: GOAL_COLORS[i % GOAL_COLORS.length] }} />)}
                    </div>
                    <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-hero-muted">
                      {totals.parts.map((g, i) => <li key={g.goalId} className="flex items-center gap-1.5"><i aria-hidden className="size-2 rounded-sm" style={{ background: GOAL_COLORS[i % GOAL_COLORS.length] }} />{g.name}</li>)}
                    </ul>
                  </>
                )}
              </div>
            </section>
          )}
          {monthly.funds.length > 0 && <div className="card flex flex-wrap items-center justify-between gap-2">
            <span className="text-[15px]">Left to set aside this month</span>
            <strong className="tnum text-lg">{fmt.money(monthly.totalStillMinor, L.base)}</strong>
          </div>}
          {active.length === 0 && <p className="muted px-1 text-sm">All goals are archived.</p>}
          {group('Needs attention', late)}
          {group('In progress', going)}
          {group('Reached', reached)}
          <p className="muted flex gap-2 px-1 text-[13px]"><ArrowLeftRight className="mt-0.5 size-4 flex-none" aria-hidden />A goal is a label on money you already have. Setting money aside never changes your balances, income or spending.</p>
          <button type="button" className="flex min-h-14 items-center gap-2 rounded-[20px] border border-dashed border-chip-line px-5 font-semibold" onClick={() => setOpen('new')}><Plus className="size-5 text-accent" aria-hidden />New goal</button>
        </>
      )}
      {archived.length > 0 && (
        <Card>
          <button type="button" className="btn btn-ghost -mx-2" aria-expanded={showArchived} onClick={() => setShowArchived((v) => !v)}>
            {showArchived ? 'Hide' : 'Show'} archived goals ({archived.length})
          </button>
          {showArchived && <ul className="mt-2 flex flex-col gap-3">{archived.map(card)}</ul>}
        </Card>
      )}
      {open && <GoalSheet id={open === 'new' ? undefined : open} onClose={() => setOpen(null)} />}
    </>
  );
}
