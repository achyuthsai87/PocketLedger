import { Dashboard } from './Dashboard';
import './dashboard.css';
import { showCategory } from '../activity/categoryRoute';
import { SpendingAtlas } from './SpendingAtlas';
import { CurrencySwitch } from '@/components/CurrencyTracking';
import { rememberView, useAnalyticsView, useSessionState } from '@/app/sessionState';
import { Link, useNavigate } from 'react-router';
import { periodInsights } from '@/domain/analytics';
import { monthlyBudgetSummary } from '@/domain/healthReport';
import { possibleDuplicates } from '@/domain/leaks';
import { ChangesCard, FlowHero, LongView, RecordsSection, RegularsCard, Story, WeekCard } from './MonthStory';
import { ReportPanel } from './ReportPanel';
import { useMemo } from 'react';
import { useFmt, useLedger } from '@/app/ledger';
import { Segmented } from '@/components/ui';
import { CategoryBars } from '@/components/CategoryBars';
import { CategoryDonut } from '@/components/CategoryDonut';
import { usePeriod } from '@/components/PeriodPicker';
import { InsightFeed, useInsightItems } from './InsightFeed';
import { SavingsRateCard } from './SavingsRateCard';
import { InvestmentsCard } from './InvestmentsCard';
import { WhatIfCard } from './WhatIfCard';
import { reportCurrencies } from '@/domain/reports';
import { diffDays } from '@/domain/dates';

export function Analytics() {
  const L = useLedger();
  const fmt = useFmt();
  const navigate = useNavigate();
  const { period, setPeriod } = usePeriod('analytics');
  const [picked, setPicked] = useSessionState<string>('analytics.currency', '');
  const currencies = useMemo(() => reportCurrencies(L.state.accounts, L.base), [L.state.accounts, L.base]);
  const base = !L.settings.tracking && picked && currencies.includes(picked) ? picked : L.base;
  const [view, setView] = useAnalyticsView();
  const items = useInsightItems(base);
  const detailed = view === 'insights';
  const report = useMemo(
    () => periodInsights(L.state, period, L.today, base, L.prefs),
    [L.state, period, L.today, base, L.prefs],
  );
  const s = report.summary;
  const rows = (items: typeof report.spending) =>
    items.map((c) => ({
      id: c.categoryId,
      iconKey: L.categoriesById.get(c.categoryId)?.iconKey,
      name: L.categoriesById.get(c.categoryId)?.name ?? 'Uncategorized',
      amountMinor: c.amountMinor,
    }));
  const spend = rows(report.spending),
    income = rows(report.income);
  // The biggest share, as the sentence over each breakdown.
  const share = (list: { name: string; amountMinor: number }[], of: string) => {
    const positive = list.filter((r) => r.amountMinor > 0);
    const total = positive.reduce((n, r) => n + r.amountMinor, 0);
    const top = positive.reduce<(typeof positive)[number] | null>(
      (t, r) => (!t || r.amountMinor > t.amountMinor ? r : t),
      null,
    );
    return top && total
      ? `${top.name} was ${Math.round((top.amountMinor * 100) / total)}% of ${of}.`
      : `Nothing ${of === 'what came in' ? 'came in' : 'spent'} yet.`;
  };
  const donut = report.spending.map((c) => ({ ...rows([c])[0]!, tone: L.toneOf(c.categoryId) }));
  const duplicate = useMemo(
    () =>
      possibleDuplicates(L.state, base, L.today, L.settings.notDuplicates).find(
        (d) => d.firstDate >= period.start && d.secondDate <= period.end,
      ),
    [L.state, base, L.today, period, L.settings.notDuplicates],
  );
  const windowPeriod = report.current;
  const budgets = useMemo(() => {
    if (period.kind !== 'month' || period.start > L.today) return null;
    return monthlyBudgetSummary(L.state, L.plans.budgets, windowPeriod, base);
  }, [L.today, L.state, L.plans.budgets, base, period, windowPeriod]);
  const budget = period.end >= L.today ? budgets?.urgent : null;
  const m = (value: number) => fmt.money(value, base);
  const seePurchases = (categoryId: string) => {
    showCategory(categoryId, base, report.current.start, report.current.end);
    navigate('/transactions');
  };
  return (
    <div className="analytics-board">
      <ReportPanel
        key={base}
        currency={base}
        period={period}
        setPeriod={setPeriod}
        controls={
          <>
            <CurrencySwitch />
            {!L.settings.tracking && currencies.length > 1 && (
              <Segmented
                label="Currency"
                value={base}
                onChange={setPicked}
                options={currencies.map((c) => ({ value: c, label: c }))}
              />
            )}
          </>
        }
        tabs={
          <div role="radiogroup" aria-label="Analytics view" className="ana-tabs">
            {(
              [
                ['overview', 'Overview'],
                ['spending', 'Spending'],
                ['worth', 'Net worth'],
                ['trends', 'Trends'],
                ['insights', 'Insights'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={view === id}
                onClick={() => {
                  setView(id);
                  document.getElementById('main')?.scrollTo(0, 0);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        }
      >
        <Dashboard
          key={view + period.start + period.end}
          view={view}
          base={base}
          period={period}
          report={report}
          onWorth={() => {
            setView('worth');
            document.getElementById('main')?.scrollTo(0, 0);
          }}
        />
        <details key={view} className="mt-4">
          <summary className="cursor-pointer py-3">More reports</summary>
          <div className="flex flex-col gap-4">
            {view === 'worth' || view === 'trends' ? (
              <>
                {view === 'trends' && <SpendingAtlas key={base} currency={base} />}
                <LongView currency={base} focus={view === 'worth' ? 'worth' : 'flow'} />
                {view === 'worth' ? <InvestmentsCard currency={base} /> : <SavingsRateCard currency={base} />}
              </>
            ) : view === 'spending' ? (
              <>
                <Story eyebrow="Spending by category" title={share(spend, 'your spending')}>
                  {spend.length > 0 && (
                    <CategoryDonut
                      key={base + period.start + period.end}
                      rows={donut}
                      currency={base}
                      onOpen={seePurchases}
                    />
                  )}
                </Story>
                {period.kind !== 'day' && <RegularsCard report={report} />}
                <LongView currency={base} focus="spending" />
              </>
            ) : detailed ? (
              <div className="flex flex-col gap-4">
                <InsightFeed items={items} currency={base} />
                <SavingsRateCard currency={base} />
                <WhatIfCard key={base} currency={base} />
                <p className="muted hidden px-1 text-sm only:block">
                  No patterns to review yet. Check Overview for individual transactions.
                </p>
              </div>
            ) : (
              <>
                <div>
                  {report.current.end < period.end && period.start <= L.today && (
                    <p className="muted mt-1 text-center text-xs">
                      Day {diffDays(period.start, L.today) + 1} of {diffDays(period.start, period.end) + 1}
                      {report.before
                        ? ` · compared with ${fmt.date(report.previous.start, 'short')} – ${fmt.date(report.previous.end, 'short')}`
                        : ''}
                    </p>
                  )}
                </div>
                <FlowHero
                  key={base + period.start + period.end}
                  report={report}
                  title={period.kind === 'month' ? 'Monthly report' : 'This period'}
                />
                {!!(s.interest || s.fees) && (
                  <p className="card text-sm">
                    {[s.interest && m(s.interest) + ' interest', s.fees && m(s.fees) + ' fees']
                      .filter(Boolean)
                      .join(' and ')}{' '}
                    before refunds.{' '}
                    <Link to="/debt" className="tap-44 font-semibold text-accent">
                      Review debts
                    </Link>
                  </p>
                )}
                {budget && (
                  <Story
                    eyebrow={
                      budget.budget.rules?.name ||
                      (budget.budget.categoryId
                        ? `${L.categoriesById.get(budget.budget.categoryId)?.name ?? 'Category'} budget`
                        : 'Overall budget')
                    }
                    aside={
                      <Link
                        to="/budget"
                        onClick={() => rememberView('budget.tab', 'budgets')}
                        className="text-sm font-semibold text-accent"
                      >
                        Review budget
                      </Link>
                    }
                    title={
                      <>
                        {m(Math.abs(budget.remainingMinor))}{' '}
                        {budget.remainingMinor < 0 ? 'over the limit' : 'left'} through {fmt.date(period.end)}
                        .
                      </>
                    }
                  >
                    <p className="muted mt-1 text-[15px]">
                      You’ve spent {m(budget.spentMinor)} of {m(budget.amountMinor)}.
                    </p>
                  </Story>
                )}
                {duplicate && (
                  <button className="card text-left text-sm" onClick={() => setView('insights')}>
                    <strong>Possible double charge</strong> · {duplicate.merchant} ·{' '}
                    {m(duplicate.amountMinor)} twice{' '}
                    {duplicate.firstDate === duplicate.secondDate
                      ? `on ${fmt.date(duplicate.firstDate, 'short')}`
                      : `on ${fmt.date(duplicate.firstDate, 'short')} and ${fmt.date(duplicate.secondDate, 'short')}`}
                    . <span className="font-semibold text-accent">Check both</span>
                  </button>
                )}
                <ChangesCard key={'c' + base + period.start + period.end} report={report} budgets={budgets} />
                {spend.length > 0 && (
                  <Story eyebrow="Spending by category" title={share(spend, 'your spending')}>
                    <div className="mt-3">
                      <CategoryDonut
                        key={base + period.start + period.end}
                        rows={donut}
                        currency={base}
                        onOpen={seePurchases}
                      />
                    </div>
                  </Story>
                )}
                {period.kind === 'month' && period.start <= L.today && L.today <= period.end && (
                  <WeekCard currency={base} />
                )}
                {period.kind !== 'day' && <RegularsCard report={report} />}
                {period.kind !== 'day' && (
                  <RecordsSection
                    report={report}
                    title={
                      period.kind === 'month'
                        ? `${fmt.date(period.start, 'monthName')}’s records`
                        : 'Records this period'
                    }
                  />
                )}
                {income.length > 0 && (
                  <Story eyebrow="Income by category" title={share(income, 'what came in')}>
                    <div className="mt-3">
                      <CategoryBars rows={income} currency={base} emptyText="" negativeLabel="Net reversal" />
                    </div>
                  </Story>
                )}
              </>
            )}
          </div>
        </details>
      </ReportPanel>
    </div>
  );
}
