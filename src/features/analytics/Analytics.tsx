import { Link } from 'react-router';
import { periodInsights, throughToday } from '@/domain/analytics';
import { budgetProgress, spendingByCategory } from '@/domain/budgets';
import { possibleDuplicates } from '@/domain/leaks';
import { PeriodStory } from './PeriodStory';
import { useMemo, useState } from 'react';
import { useFmt, useLedger } from '@/app/ledger';
import { Card, Page, Segmented, Stat } from '@/components/ui';
import { CashFlowChart, TrendChart } from '@/components/LazyChart';
import { CategoryBars } from '@/components/CategoryBars';
import { PeriodPicker, usePeriod } from '@/components/PeriodPicker';
import { lastMonths } from '@/domain/dates';
import { wealthHistory } from '@/domain/history';
import { InsightsCard } from './InsightsCard';
import { SavingsRateCard } from './SavingsRateCard';
import { LeaksCard } from './LeaksCard';
import { InvestmentsCard } from './InvestmentsCard';
import { WhatIfCard } from './WhatIfCard';
import { MonthlyReportCard } from './MonthlyReportCard';
import { reportCurrencies, cashFlowSeries } from '@/domain/reports';

export function Analytics() {
  const L = useLedger();
  const fmt = useFmt();
  const { period, setPeriod } = usePeriod('month');
  const [picked, setPicked] = useState<string | null>(null);
  const currencies = useMemo(() => reportCurrencies(L.state.accounts, L.base), [L.state.accounts, L.base]);
  const base = picked && currencies.includes(picked) ? picked : L.base;
  const [view, setView] = useState<'overview' | 'insights'>('overview');
  const detailed = view === 'insights';
  const report = useMemo(() => periodInsights(L.state, period, L.today, base, L.prefs), [L.state, period, L.today, base, L.prefs]);
  const s = report.summary;
  const rows = (items: typeof report.spending) => items.map(c => ({
    id: c.categoryId, name: L.categoriesById.get(c.categoryId)?.name ?? 'Uncategorized', amountMinor: c.amountMinor,
  }));
  const spend = rows(report.spending), income = rows(report.income);
  const duplicate = useMemo(() => possibleDuplicates(L.state, base, L.today)
    .find(d => d.firstDate >= period.start && d.secondDate <= period.end), [L.state, base, L.today, period]);
  const windowPeriod = report.current;
  const budget = useMemo(() => {
    if (period.kind !== 'month' || period.start > L.today || period.end < L.today) return null;
    const amounts = spendingByCategory(L.state, windowPeriod, base);
    return L.plans.budgets.flatMap(b => {
      if (b.currencyCode !== base || b.period !== 'monthly') return [];
      const progress = budgetProgress(b, L.state, windowPeriod, amounts);
      return progress && progress.status !== 'ok' ? [progress] : [];
    }).sort((a, b) => a.remainingMinor - b.remainingMinor)[0];
  }, [L.today, L.state, L.plans.budgets, base, period, windowPeriod]);
  const m = (value: number) => fmt.money(value, base);
  const flow = useMemo(() => cashFlowSeries(L.state, lastMonths(12, L.today, L.prefs).map(p => throughToday(p, L.today)), base).map((p) => ({
    label: fmt.date(p.period.start, 'monthShort'), fullLabel: fmt.date(p.period.start, 'month'), income: p.income, spending: p.spending,
  })), [L.state, L.today, L.prefs, base, fmt]);
  const wealth = useMemo(() => wealthHistory(L.state, lastMonths(12, L.today, L.prefs), base, L.today).map((p) => ({
    label: fmt.date(p.period.start, 'monthShort'), fullLabel: fmt.date(p.period.start, 'month'), value: p.netWorth,
  })), [L.state, L.today, L.prefs, base, fmt]);
  const hasWorth = L.state.accounts.some((a) => a.currencyCode === base); // net-worth history counts archived accounts too
  const completed = flow.slice(0, -1).filter(p => p.income || p.spending);
  const deficits = completed.filter(p => p.spending > p.income);
  return (
    <Page title="Analytics">
      {currencies.length > 1 && (
        <Segmented label="Currency" value={base} onChange={setPicked} options={currencies.map((c) => ({ value: c, label: c }))} />
      )}
      <Segmented label="Analytics view" value={view} onChange={setView} options={[{ value: 'overview', label: 'Overview' }, { value: 'insights', label: 'Insights' }]} />
      <Card>
        <PeriodPicker period={period} onChange={setPeriod} />
        {report.current.end < period.end && period.start <= L.today && <p className="muted mt-2 text-xs">Through {fmt.date(L.today)}</p>}
        <PeriodStory key={base + period.start + period.end} report={report} detailed={detailed} />
        {!detailed && !!s.entryCount && (
          <>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <Stat label="Income" value={m(s.income)} />
              <Stat label="Net spending" value={m(s.spending)} />
              {s.savingsRate !== null && s.spending >= 0 && <Stat label="Savings rate" value={fmt.pct(s.savingsRate, 1)} />}
              {s.spending < 0 && <Stat label="Net cash flow" value={m(s.netCashFlow)} />}
              {!!s.debtRepayments && <Stat label="Debt principal repaid" value={m(s.debtRepayments)} />}
              {!!s.movedToSavings && <Stat label={s.movedToSavings > 0 ? 'Moved to savings' : 'Moved from savings'} value={m(Math.abs(s.movedToSavings))} />}
            </div>
            {!!(s.interest || s.fees) && <p className="mt-3 text-sm">{[s.interest && m(s.interest) + ' interest', s.fees && m(s.fees) + ' fees'].filter(Boolean).join(' and ')} before refunds. <Link to="/debt" className="underline">Review debts</Link></p>}
            {!!(spend.length || income.length || report.moves.length) && <button className="mt-2 min-h-10 text-sm font-semibold underline" onClick={() => setView('insights')}>See what drove this</button>}
          </>
        )}
      </Card>
      {budget && (
        <Card title={budget.budget.categoryId ? L.categoriesById.get(budget.budget.categoryId)?.name : 'Overall budget'} action={<Link to="/budget" className="text-sm underline">Review budget</Link>}>
          <p>{m(Math.abs(budget.remainingMinor))} {budget.remainingMinor < 0 ? 'over the limit' : 'left'} through {fmt.date(period.end)}. You’ve spent {m(budget.spentMinor)} of {m(budget.amountMinor)}.</p>
        </Card>
      )}
      {detailed ? (
        <>
          {flow.some(p => p.income || p.spending) && <h2 className="h2 px-1">Recent activity · {fmt.date(L.today)}</h2>}
          <LeaksCard currency={base} />
          <InsightsCard currency={base} />
          <MonthlyReportCard key={base} currency={base} />
          <SavingsRateCard currency={base} />
          <WhatIfCard key={base} currency={base} />
        </>
      ) : (
        <>
          {duplicate && <button className="card text-left text-sm" onClick={() => setView('insights')}><strong>Possible double charge</strong> · {duplicate.merchant} · {m(duplicate.amountMinor)} twice {duplicate.firstDate === duplicate.secondDate ? `on ${fmt.date(duplicate.firstDate, 'short')}` : `on ${fmt.date(duplicate.firstDate, 'short')} and ${fmt.date(duplicate.secondDate, 'short')}`}. <span className="underline">Check both</span></button>}
          {spend.length > 0 && <Card title="Spending by category"><CategoryBars rows={spend} currency={base} emptyText="" /></Card>}
          {income.length > 0 && <Card title="Income by category"><CategoryBars rows={income} currency={base} emptyText="" negativeLabel="Net reversal" /></Card>}
          {completed.length > 0 && (
            <Card title="Last 12 months">
              <p className="mb-3 text-sm">{deficits.length ? `Spending exceeded income in ${deficits.length} of ${completed.length} completed months with activity.` : 'Income covered spending in every completed month with activity.'}</p>
              <CashFlowChart data={flow} currency={base} />
            </Card>
          )}
          {hasWorth && <Card title="Net worth, month by month"><TrendChart data={wealth} currency={base} name="Net worth" /></Card>}
          <InvestmentsCard currency={base} />
        </>
      )}
    </Page>
  );
}
