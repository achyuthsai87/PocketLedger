import { useMemo, useState } from 'react';
import { ArrowLeftRight, Plus, Target } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { useSessionState } from '@/app/sessionState';
import { Card, EmptyState, IconTile, ProgressBar, SectionTitle, StatusBadge } from '@/components/ui';
import { HeroAmount } from '@/components/HeroAmount';
import { frequencies } from '@/domain/goalSchedule';
import type { GoalRow } from '@/domain/goals';
import { goalOverview } from '@/domain/goalOverview';
import { GoalSheet } from './GoalSheet';

const GOAL_COLORS = ['#bf5af2', '#ff9f0a', '#0a84ff', '#30d158', '#ff375f'];

export function Goals() {
  const L = useLedger();
  const fmt = useFmt();
  const [open, setOpen] = useState<string | 'new' | null>(null);
  const [showArchived, setShowArchived] = useSessionState<boolean>('budget.archived', false);
  const { goals, contributions } = L.plans;
  const { count, archived, late, going, reached, totals, homeCount, homeLate, monthly } = useMemo(
    () => goalOverview(goals, contributions, L.base, L.today, L.prefs),
    [goals, contributions, L.base, L.today, L.prefs],
  );
  const add = (
    <button type="button" className="btn btn-primary" onClick={() => setOpen('new')}><Plus className="size-4" aria-hidden /> New goal</button>
  );
  const group = (title: string, list: GoalRow[]) => list.length > 0 && (
    <>
      <SectionTitle title={title} />
      <ul className="flex flex-col gap-3">{list.map(p => <GoalCard key={p.goal.id} p={p} onOpen={setOpen} />)}</ul>
    </>
  );
  return (
    <>
      {count === 0 && archived.length === 0 ? (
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
                  {homeLate > 0 && <span className="hero-chip warn">{homeLate} past date</span>}
                </div>
                <HeroAmount text={fmt.money(totals.savedMinor, L.base)} currency={L.base} />
                <p className="mt-2 text-[15px] text-hero-muted">Across {homeCount} {L.base} {homeCount === 1 ? 'goal' : 'goals'}, {fmt.money(totals.targetMinor, L.base)} targeted in all.</p>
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
          {count === 0 && <p className="muted px-1 text-sm">All goals are archived.</p>}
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
          {showArchived && <ul className="mt-2 flex flex-col gap-3">{archived.map(p => <GoalCard key={p.goal.id} p={p} onOpen={setOpen} />)}</ul>}
        </Card>
      )}
      {open && <GoalSheet id={open === 'new' ? undefined : open} onClose={() => setOpen(null)} />}
    </>
  );
}

function GoalCard({ p, onOpen }: { p: GoalRow; onOpen: (id: string) => void }) {
  const L = useLedger();
  const fmt = useFmt();
  const c = p.goal.currencyCode;
  const { plan, deadline } = p;
  const account = p.goal.accountId ? L.accountsById.get(p.goal.accountId)?.name : undefined;
  return (
    <li className="card">
      <button type="button" className="w-full text-left" onClick={() => onOpen(p.goal.id)} aria-label={`Open goal: ${p.goal.name}`}
        aria-description={`${fmt.money(p.savedMinor, c)} of ${fmt.money(p.goal.targetMinor, c)} saved. ${deadline ? fmt.date(deadline) : 'No deadline'}.`}>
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
          <p className="mt-3 text-[15px]"><strong>{fmt.money(p.perMonthMinor, c)} a month</strong> gets you there by {fmt.date(p.goal.targetDate)} (estimate).</p>
        )}
        {p.overdue && <p className="mt-3 text-[15px]">{fmt.money(p.remainingMinor, c)} still to go. Open the goal to set a new date.</p>}
        {!deadline && !p.goal.savingsPlan?.paused && !p.reached && <p className="muted mt-3 text-[15px]">{fmt.money(p.remainingMinor, c)} to go. Add a date to see a monthly amount.</p>}
      </button>
    </li>
  );
}
