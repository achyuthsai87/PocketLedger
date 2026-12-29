import { BudgetPace } from './BudgetPace';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { PiggyBank, Plus } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { rememberView } from '@/app/sessionState';
import { Card, EmptyState, IconTile, ProgressBar, SectionTitle, StatusBadge } from '@/components/ui';
import { DailyAmount } from '@/components/DailyAmount';
import { HeroAmount } from '@/components/HeroAmount';
import { CategoryGlyph } from '@/components/categoryIcons';
import type { BudgetProgress, BudgetTotals } from '@/domain/budgets';
import { budgetOverview, type BudgetAssessment } from '@/domain/budgetOverview';
import { BudgetSheet } from './BudgetSheet';

const TONE = { ok: 'good', near: 'warn', over: 'bad' } as const;
const WORD = { ok: 'On track', near: 'Near the limit', over: 'Over budget',
  bills: 'Likely to exceed', pace: 'Likely to exceed', upcoming: 'Upcoming', ended: 'Ended',
} as const;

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
        <div className="mt-2 flex flex-wrap justify-between gap-x-3 text-[12px] text-hero-muted">
          <span><strong className="tnum whitespace-nowrap text-ink">{m(totals.spentMinor)}</strong> of <span className="whitespace-nowrap">{m(totals.amountMinor)}</span> spent</span>
          <span className="whitespace-nowrap">{totals.daysLeft} {totals.daysLeft === 1 ? 'day' : 'days'} left</span>
        </div>
        {risky.length > 0 && (
          <p className="mt-4 rounded-[16px] bg-warn-t px-4 py-3 text-[15px] text-warn">
            {risky.length === 1 ? `${risky[0]} is` : `${risky.slice(0, -1).join(', ')} and ${risky[risky.length - 1]} are`} expected to end over the limit.
          </p>
        )}
        <p className="mt-3 text-[12px] text-hero-muted">{totals.overall ? '' : 'Your category budgets added up. '}The upright mark shows how far through the month you are: a bar that stops short of it is spending slower than an even pace.</p>
      </div>
    </section>
  );
}

export function Budgets() {
  const L = useLedger();
  const fmt = useFmt();
  const navigate = useNavigate();
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const budgets = L.plans.budgets;
  const { rows, upcoming, ended, risky, needs, fine, monthRows, totals, unbudgeted, history } = useMemo(
    () => budgetOverview(budgets, { state: L.state, recurring: L.recurring }, L.today, L.prefs, L.base),
    [budgets, L.state, L.recurring, L.today, L.prefs, L.base],
  );
  const name = (p: BudgetProgress) => p.budget.rules?.name || (p.budget.categoryId ? L.categoriesById.get(p.budget.categoryId)?.name ?? 'Category' : 'All spending');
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
          {totals && <BudgetHero totals={totals} month={fmt.date(monthRows[0]?.period.start ?? L.today, 'monthName')} risky={risky.map(name)} />}
          <BudgetPace rows={[...needs,...fine].filter(p=>p.budget.currencyCode===L.base)} name={name}/>
          {needs.length > 0 && (
            <>
              <SectionTitle title="Needs attention" aside={<span className="muted text-[13px]">Riskiest first</span>} />
              {needs.map((p) => (
                <section key={p.budget.id} className="card">
                  <BudgetCard p={p} name={name(p)} onEdit={setEditing} expanded />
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
              <Card><ul className="divide-y divide-line">{fine.map((p) => <li key={p.budget.id} className="py-3 first:pt-0 last:pb-0"><BudgetCard p={p} name={name(p)} onEdit={setEditing} /></li>)}</ul></Card>
            </>
          )}
          {([['Upcoming', upcoming], ['Ended', ended]] as const).map(([title, list]) => {
            return list.length > 0 && <Card key={title} title={title}>{list.map(p => <div key={p.budget.id}><BudgetCard p={p} name={name(p)} onEdit={setEditing} /></div>)}</Card>;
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
          <History items={history} />
        </>
      )}
      {editing && <BudgetSheet id={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

/** The last few months for each monthly budget, newest first. */
function History({ items }: { items: ReturnType<typeof budgetOverview>['history'] }) {
  const L = useLedger();
  const fmt = useFmt();
  if (!items.length) return null;
  return (
    <Card title="Earlier months">
      <ul className="divide-y divide-line">
        {items.map(({ b, h }) => (
          <li key={b.id} className="py-3">
            <p className="font-semibold">{b.rules?.name || (b.categoryId ? L.categoriesById.get(b.categoryId)?.name ?? 'Category' : 'All spending')}</p>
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

function Guidance({ p }: { p: BudgetAssessment }) {
  const fmt = useFmt();
  const c = p.budget.currencyCode;
  const { projection: pr, left, bills } = p;
  if (p.reason === 'over') return <>{fmt.money(-p.remainingMinor, c)} over the limit with {left} {left === 1 ? 'day' : 'days'} to go.</>;
  if (p.reason === 'bills') return <>{p.laterMinor > 0 ? 'Payments still to come' : 'Unpaid bills alone'} exceed the remaining budget by {fmt.money(p.shortfall, c)}.</>;
  if (p.reason === 'pace' && pr) return <>On pace to end about <strong className="text-warn">{fmt.money(pr.exceedByMinor, c)} over</strong> (estimate). Keep to {fmt.money(p.dailyMinor, c)} a day{bills ? (p.laterMinor > 0 ? ' after payments still to come' : ' after bills') : ''} to land on budget.</>;
  if (pr) return <>Expected to end near {fmt.money(pr.projectedMinor, c)} (estimate), {left} {left === 1 ? 'day' : 'days'} left.</>;
  return <>{left} {left === 1 ? 'day' : 'days'} left.</>;
}

function BudgetCard({ p, name, onEdit, expanded }: {
  p: BudgetAssessment;
  name: string;
  onEdit: (id: string) => void;
  expanded?: boolean;
}) {
  const L = useLedger();
  const fmt = useFmt();
  const c = p.budget.currencyCode;
  const tone = p.atRisk ? 'warn' : TONE[p.status];
  const label = WORD[p.reason];
  const iconKey = p.budget.categoryId ? L.categoriesById.get(p.budget.categoryId)?.iconKey ?? 'tag' : 'receipt';
  const over = p.remainingMinor < 0;
  return (
    <button type="button" className="w-full text-left" onClick={() => onEdit(p.budget.id)} aria-label={`Edit budget: ${name}`}
      aria-description={`${fmt.date(p.period.start)} – ${fmt.date(p.period.end)}. ${fmt.money(p.spentMinor, c)} of ${fmt.money(p.amountMinor, c)}. ${fmt.money(Math.abs(p.remainingMinor), c)} ${over ? 'over' : 'left'}. ${label}.`}>
      <div className="flex items-center gap-3">
        <IconTile tone={tone}><CategoryGlyph iconKey={iconKey} /></IconTile>
        <span className="min-w-0 flex-1">
          <span className="block text-[17px] font-semibold leading-snug [overflow-wrap:break-word]">{name}</span>
          {p.budget.period === 'custom' && <span className="block text-sm">{fmt.date(p.period.start)} – {fmt.date(p.period.end)}</span>}
        </span>
        <span className="flex-none text-right">
          <span className={`tnum block font-bold ${expanded ? 'text-[20px]' : 'text-[17px]'} ${over ? 'text-bad' : ''}`}>{fmt.money(Math.abs(p.remainingMinor), c)}</span>{' '}
          <span className="muted block text-[12px]">{over ? 'over' : 'left'}</span>
        </span>
      </div>
      <p className="tnum muted mt-2 text-[15px]"><span className="whitespace-nowrap">{fmt.money(p.spentMinor, c)}</span> of <span className="whitespace-nowrap">{fmt.money(p.amountMinor, c)}</span></p>
      <div className="mt-2"><ProgressBar value={p.ratio} tone={tone} label={`${name} used`} marker={p.elapsed} /></div>
      {expanded && <div className="mt-3 flex items-start justify-between gap-3"><p className="text-[15px]"><Guidance p={p} /></p><StatusBadge tone={tone}>{label}</StatusBadge></div>}
      {!expanded && p.reason === 'ok' && <span className="sr-only">{label}</span>}
    </button>
  );
}
