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
import { reportCurrencies, cashFlowSeries, categoryTotals, periodSummary } from '@/domain/reports';

export function Analytics() {
  const L = useLedger();
  const fmt = useFmt();
  const { period, setPeriod } = usePeriod('month');
  const [picked, setPicked] = useState<string | null>(null);
  const currencies = useMemo(() => reportCurrencies(L.state.accounts, L.base), [L.state.accounts, L.base]);
  const base = picked && currencies.includes(picked) ? picked : L.base;
  const s = useMemo(() => periodSummary(L.state, period, base), [L.state, period, base]);
  const spend = useMemo(() => categoryTotals(L.state, period, base, 'expense').map((c) => ({ id: c.categoryId, name: L.categoriesById.get(c.categoryId)?.name ?? 'Uncategorized', amountMinor: c.amountMinor })), [L.state, L.categoriesById, period, base]);
  const income = useMemo(() => categoryTotals(L.state, period, base, 'income').map((c) => ({ id: c.categoryId, name: L.categoriesById.get(c.categoryId)?.name ?? 'Uncategorized', amountMinor: c.amountMinor })), [L.state, L.categoriesById, period, base]);
  const flow = useMemo(() => cashFlowSeries(L.state, lastMonths(12, L.today, L.prefs), base).map((p) => ({
    label: fmt.date(p.period.start, 'monthShort'), fullLabel: fmt.date(p.period.start, 'month'), income: p.income, spending: p.spending,
  })), [L.state, L.today, L.prefs, base, fmt]);
  const wealth = useMemo(() => wealthHistory(L.state, lastMonths(12, L.today, L.prefs), base, L.today).map((p) => ({
    label: fmt.date(p.period.start, 'monthShort'), fullLabel: fmt.date(p.period.start, 'month'), value: p.netWorth,
  })), [L.state, L.today, L.prefs, base, fmt]);
  const hasWorth = L.state.accounts.some((a) => a.currencyCode === base); // net-worth history counts archived accounts too
  return (
    <Page title="Analytics">
      {currencies.length > 1 && (
        <Segmented label="Currency" value={base} onChange={setPicked} options={currencies.map((c) => ({ value: c, label: c }))} />
      )}
      <Card>
        <PeriodPicker period={period} onChange={setPeriod} />
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Income" value={fmt.money(s.income, base)} />
          <Stat label="Spending" value={fmt.money(s.spending, base)} />
          <Stat label="Net cash flow" value={fmt.money(s.netCashFlow, base, { signDisplay: 'exceptZero' })} tone={s.netCashFlow < 0 ? 'bad' : undefined} />
          <Stat label="Savings rate" value={fmt.pct(s.savingsRate, 1)} sub="(income − spending) ÷ income" />
          <Stat label="Interest paid" value={fmt.money(s.interest, base)} />
          <Stat label="Fees paid" value={fmt.money(s.fees, base)} />
          <Stat label="Debt principal repaid" value={fmt.money(s.debtRepayments, base)} />
          <Stat label="Moved to savings" value={fmt.money(s.movedToSavings, base)} />
        </div>
      </Card>
      <InsightsCard currency={base} />
      <MonthlyReportCard currency={base} />
      <SavingsRateCard currency={base} />
      <LeaksCard currency={base} />
      <InvestmentsCard currency={base} />
      <Card title="Spending by category"><CategoryBars rows={spend} currency={base} emptyText="No spending in this period." /></Card>
      <Card title="Income by category"><CategoryBars rows={income} currency={base} emptyText="No income in this period." negativeLabel="Net reversal" /></Card>
      <Card title="Last 12 months"><CashFlowChart data={flow} currency={base} /></Card>
      {hasWorth && <Card title="Net worth, month by month"><TrendChart data={wealth} currency={base} name="Net worth" /><p className="muted mt-2 text-[12px]">Calculated from your recorded entries at the end of each month; pending entries and accounts that didn’t exist yet aren’t included.</p></Card>}
      <WhatIfCard currency={base} />
      <p className="muted px-1 text-[13px]">Refunds reduce the category they were recorded in. Transfers, card and loan payments and balance adjustments are excluded. Each currency is reported on its own; amounts are never converted or added across currencies.</p>
    </Page>
  );
}
