import { useAnalyticsView, useSessionState } from '@/app/sessionState';
import { Link } from 'react-router';
import { periodInsights, throughToday } from '@/domain/analytics';
import { monthlyBudgetSummary } from '@/domain/healthReport';
import { possibleDuplicates } from '@/domain/leaks';
import { PeriodStory } from './PeriodStory';
import { useMemo } from 'react';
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
import { reportCurrencies, cashFlowSeries } from '@/domain/reports';

export function Analytics() {
  const L = useLedger();
  const fmt = useFmt();
  const { period, setPeriod } = usePeriod('analytics');
  const [picked, setPicked] = useSessionState<string>('analytics.currency', '');
  const currencies = useMemo(() => reportCurrencies(L.state.accounts, L.base), [L.state.accounts, L.base]);
  const base = picked && currencies.includes(picked) ? picked : L.base;
  const [view, setView] = useAnalyticsView();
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
  const budgets = useMemo(() => {
    if (period.kind !== 'month' || period.start > L.today) return null;
    return monthlyBudgetSummary(L.state, L.plans.budgets, windowPeriod, base);
  }, [L.today, L.state, L.plans.budgets, base, period, windowPeriod]);
  const budget = period.end >= L.today ? budgets?.urgent : null;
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
    <Page title="Analytics" avatar>
      {currencies.length > 1 && (
        <Segmented label="Currency" value={base} onChange={setPicked} options={currencies.map((c) => ({ value: c, label: c }))} />
      )}
      <Segmented label="Analytics view" value={view} onChange={setView} options={[{ value: 'overview', label: 'Overview' }, { value: 'insights', label: 'Insights' }]} />
      {detailed ? (
        <div className="flex flex-col gap-4">
          <LeaksCard currency={base} />
          <InsightsCard currency={base} />
          <SavingsRateCard currency={base} />
          <WhatIfCard key={base} currency={base} />
          <p className="muted hidden px-1 text-sm only:block">No patterns to review yet. Check Overview for individual transactions.</p>
        </div>
      ) : (
        <>
          <Card>
            {period.kind === 'month' && <h2 className="h2 mb-2">Monthly report</h2>}
            <PeriodPicker period={period} onChange={setPeriod} />
            {report.current.end < period.end && period.start <= L.today && <p className="muted mt-2 text-xs">Through {fmt.date(L.today)}</p>}
            <PeriodStory key={base + period.start + period.end} report={report} budgets={budgets} />
            {!!s.entryCount && (
              <>
                <div className="mt-4 grid grid-cols-2 gap-3">
                  <Stat label="Income" value={m(s.income)} />
                  <Stat label="Net spending" value={m(s.spending)} />
                  {s.savingsRate !== null && s.spending >= 0 && <Stat label="Savings rate" value={fmt.pct(s.savingsRate, 1)} />}
                  <Stat label="Net cash flow" value={fmt.money(s.netCashFlow, base, { signDisplay: 'exceptZero' })} tone={s.netCashFlow < 0 ? 'bad' : undefined} />
                  {!!s.debtRepayments && <Stat label="Debt principal repaid" value={m(s.debtRepayments)} />}
                  {!!s.movedToSavings && <Stat label={s.movedToSavings > 0 ? 'Moved to savings' : 'Moved from savings'} value={m(Math.abs(s.movedToSavings))} />}
                </div>
                {!!(s.interest || s.fees) && <p className="mt-3 text-sm">{[s.interest && m(s.interest) + ' interest', s.fees && m(s.fees) + ' fees'].filter(Boolean).join(' and ')} before refunds. <Link to="/debt" className="underline">Review debts</Link></p>}
              </>
            )}
          </Card>
          {budget && (
            <Card title={budget.budget.categoryId ? L.categoriesById.get(budget.budget.categoryId)?.name : 'Overall budget'} action={<Link to="/budget" className="text-sm underline">Review budget</Link>}>
              <p>{m(Math.abs(budget.remainingMinor))} {budget.remainingMinor < 0 ? 'over the limit' : 'left'} through {fmt.date(period.end)}. You’ve spent {m(budget.spentMinor)} of {m(budget.amountMinor)}.</p>
            </Card>
          )}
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
