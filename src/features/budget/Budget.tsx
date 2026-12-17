import { useBudgetTab, useSessionState } from '@/app/sessionState';
import { useState } from 'react';
import { PiggyBank, Plus, Target } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { Card, EmptyState, Page, ProgressBar, Segmented, StatusBadge } from '@/components/ui';
import { budgetHistory, budgetPeriod, budgetProgress, daysLeft, projectBudget, spendingByCategory, type BudgetProgress } from '@/domain/budgets';
import { goalProgress } from '@/domain/goals';
import { BudgetSheet } from './BudgetSheet';
import { GoalSheet } from './GoalSheet';
import { Plan } from './Plan';

/** Monthly budgets and savings goals. Both are read against the journal and never write to it. */
export function Budget() {
  const [tab, setTab] = useBudgetTab();
  return (
    <Page title="Budget" avatar>
      <Segmented label="Budget section" value={tab} onChange={setTab} options={[{ value: 'budgets', label: 'Budgets' }, { value: 'goals', label: 'Goals' }, { value: 'plan', label: 'Plan' }]} />
      {tab === 'budgets' ? <Budgets /> : tab === 'goals' ? <Goals /> : <Plan />}
    </Page>
  );
}

const TONE = { ok: 'good', near: 'warn', over: 'bad' } as const;
const WORD = { ok: 'On track', near: 'Near the limit', over: 'Over budget' } as const;

function Budgets() {
  const L = useLedger();
  const fmt = useFmt();
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const budgets = L.plans.budgets;
  const byCurrency = new Map<string, Map<string, number>>();
  const rows = budgets
    .map((b) => {
      const period = budgetPeriod(b, L.today, L.prefs);
      if (!byCurrency.has(b.currencyCode)) byCurrency.set(b.currencyCode, spendingByCategory(L.state, period, b.currencyCode));
      return budgetProgress(b, L.state, period, b.period === 'monthly' ? byCurrency.get(b.currencyCode) : undefined);
    })
    .filter((p): p is BudgetProgress => !!p)
    .sort((a, b) => b.ratio - a.ratio);
  const name = (p: BudgetProgress) => (p.budget.categoryId ? L.categoriesById.get(p.budget.categoryId)?.name ?? 'Category' : 'All spending');
  const add = (
    <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}><Plus className="size-4" aria-hidden /> New budget</button>
  );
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
          <Card title={fmt.date(rows[0]!.period.start, 'month')} action={add}>
            <ul className="divide-y divide-line">
              {rows.map((p) => (
                <li key={p.budget.id}>
                  <button type="button" className="w-full py-3 text-left" onClick={() => setEditing(p.budget.id)} aria-label={`Edit budget: ${name(p)}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">{name(p)}</span>
                      <StatusBadge tone={TONE[p.status]}>{WORD[p.status]}</StatusBadge>
                    </div>
                    <div className="tnum mt-1 flex justify-between text-[15px]">
                      <span>{fmt.money(p.spentMinor, p.budget.currencyCode)} of {fmt.money(p.amountMinor, p.budget.currencyCode)}</span>
                      <span className={p.remainingMinor < 0 ? 'text-bad' : 'muted'}>
                        {p.remainingMinor < 0 ? `${fmt.money(-p.remainingMinor, p.budget.currencyCode)} over` : `${fmt.money(p.remainingMinor, p.budget.currencyCode)} left`}
                      </span>
                    </div>
                    <div className="mt-2"><ProgressBar value={p.ratio} tone={p.status === 'over' ? 'bad' : p.status === 'near' ? 'warn' : 'good'} label={`${name(p)} used`} /></div>
                    <p className="muted mt-1 text-[13px]">{daysLeft(p.period, L.today)} days left{(() => { const pr = projectBudget(p, L.today, { state: L.state, recurring: L.recurring }); return pr ? ` · expected to end near ${fmt.money(pr.projectedMinor, p.budget.currencyCode)}${pr.willExceed ? ', over the limit' : ''} (estimate)` : ''; })()}</p>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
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
                <li key={p.period.start} className="tnum flex justify-between text-[14px]">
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

function Goals() {
  const L = useLedger();
  const fmt = useFmt();
  const [open, setOpen] = useState<string | 'new' | null>(null);
  const [showArchived, setShowArchived] = useSessionState<boolean>('budget.archived', false);
  const all = L.plans.goals.map((g) => goalProgress(g, L.plans.contributions, L.today));
  const active = all.filter((p) => !p.goal.isArchived);
  const archived = all.filter((p) => p.goal.isArchived);
  const add = (
    <button type="button" className="btn btn-primary" onClick={() => setOpen('new')}><Plus className="size-4" aria-hidden /> New goal</button>
  );
  const row = (p: (typeof all)[number]) => (
    <li key={p.goal.id}>
      <button type="button" className="w-full py-3 text-left" onClick={() => setOpen(p.goal.id)} aria-label={`Open goal: ${p.goal.name}`}>
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold">{p.goal.name}</span>
          {p.reached ? <StatusBadge tone="good">Reached</StatusBadge> : p.overdue ? <StatusBadge tone="bad">Past target date</StatusBadge> : null}
        </div>
        <div className="tnum mt-1 flex justify-between text-[15px]">
          <span>{fmt.money(p.savedMinor, p.goal.currencyCode)} of {fmt.money(p.goal.targetMinor, p.goal.currencyCode)}</span>
          <span className="muted">{fmt.pct(Math.min(p.ratio, 1))}</span>
        </div>
        <div className="mt-2"><ProgressBar value={p.ratio} tone={p.reached ? 'good' : 'neutral'} label={`${p.goal.name} progress`} /></div>
        {p.perMonthMinor !== null && (
          <p className="muted mt-1 text-[13px]">About {fmt.money(p.perMonthMinor, p.goal.currencyCode)} a month to finish by {fmt.date(p.goal.targetDate as string)} (estimate)</p>
        )}
      </button>
    </li>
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
        <Card title="Savings goals" action={add}>
          {active.length ? <ul className="divide-y divide-line">{active.map(row)}</ul> : <p className="muted py-2 text-sm">All goals are archived.</p>}
        </Card>
      )}
      {archived.length > 0 && (
        <Card>
          <button type="button" className="btn btn-ghost -mx-2" aria-expanded={showArchived} onClick={() => setShowArchived((v) => !v)}>
            {showArchived ? 'Hide' : 'Show'} archived goals ({archived.length})
          </button>
          {showArchived && <ul className="divide-y divide-line">{archived.map(row)}</ul>}
        </Card>
      )}
      {open && <GoalSheet id={open === 'new' ? undefined : open} onClose={() => setOpen(null)} />}
    </>
  );
}
