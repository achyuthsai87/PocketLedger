import { groupKeys } from '@/components/groupKeys';
import { Dashboard } from './Dashboard';
import './dashboard.css';
import { Sheet } from '@/components/ui';
import { useUI } from '@/app/ui';
import { useBackDismiss } from '@/app/backDismiss';
import { SpendingAtlas } from './SpendingAtlas';
import { CurrencySwitch } from '@/components/CurrencyTracking';
import { rememberView, useAnalyticsView, useSessionState } from '@/app/sessionState';
import { Link } from 'react-router';
import { periodInsights } from '@/domain/analytics';
import { monthlyBudgetSummary } from '@/domain/healthReport';
import { possibleDuplicates } from '@/domain/leaks';
import { ChangesCard, FlowHero, LongView, RecordsSection, RegularsCard, Story, WeekCard } from './MonthStory';
import { ReportPanel } from './ReportPanel';
import { useMemo, useRef, useState, useLayoutEffect } from 'react';
import { useFmt, useLedger } from '@/app/ledger';
import { Segmented } from '@/components/ui';
import { CategoryBars } from '@/components/CategoryBars';

import { usePeriod } from '@/components/PeriodPicker';
import { InsightFeed, useInsightItems } from './InsightFeed';
import { SavingsRateCard } from './SavingsRateCard';
import { InvestmentsCard } from './InvestmentsCard';
import { WhatIfCard } from './WhatIfCard';
import { reportCurrencies } from '@/domain/reports';
import { diffDays } from '@/domain/dates';

export function Analytics() {
  const L = useLedger();
  const { openSheet } = useUI();
  const [reviewPair, review] = useState(false);
  const fmt = useFmt();

  const { period, setPeriod } = usePeriod('analytics');
  const [picked, setPicked] = useSessionState<string>('analytics.currency', '');
  const currencies = useMemo(() => reportCurrencies(L.state.accounts, L.base), [L.state.accounts, L.base]);
  const base = !L.settings.tracking && picked && currencies.includes(picked) ? picked : L.base;
  const [view, setView] = useAnalyticsView();
  const tabStrip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const strip = tabStrip.current;
    if (!strip) return;
    function measure() {
      if (!strip) return;
      const tab = strip.querySelector<HTMLElement>('[aria-checked=true]');
      if (!tab) return;
      strip.style.setProperty('--tab-x', tab.offsetLeft + 'px');
      strip.style.setProperty('--tab-width', tab.offsetWidth + 'px');
    }
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(strip);
    for (const button of strip.children) observer?.observe(button);
    const selection = new MutationObserver(measure);
    selection.observe(strip, { subtree: true, attributes: true, attributeFilter: ['aria-checked'] });
    measure();
    return () => {
      observer?.disconnect();
      selection.disconnect();
    };
  }, [base]);
  const items = useInsightItems(base);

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
  const income = rows(report.income);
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
  const [extra, choose] = useSessionState<string>('analytics.extra.' + base, '');
  const offset = useRef(0);
  const reports = {
    overview: ['Money flow', 'Income sources', 'Weekdays', 'Records'],
    spending: ['Spending history', 'Frequent merchants'],
    trends: ['Daily activity', 'Cash flow history', 'Savings rate'],
    worth: ['Balance history', 'Investments'],
    insights: ['Patterns', 'What if', 'Savings rate'],
  }[view];
  const selected = reports.includes(extra) ? extra : '';
  function openReport(next: string) {
    const main = document.getElementById('main');
    if (!selected) offset.current = main?.scrollTop ?? 0;
    choose(next);
    requestAnimationFrame(() => main?.scrollTo(0, next ? 0 : offset.current));
  }
  useBackDismiss(!!selected, () => openReport(''));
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
        tabs={(leaveReport, showing) => (
          <div ref={tabStrip} role="radiogroup" onKeyDown={groupKeys} aria-label="Analytics view" className="ana-tabs">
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
                tabIndex={(showing ? id === 'overview' : view === id) ? 0 : -1}
                aria-checked={!showing && view === id}
                onClick={() => {
                  leaveReport();
                  choose('');
                  setView(id);
                  document.getElementById('main')?.scrollTo(0, 0);
                }}
              >
                {label}
                {id === 'insights' && items.length > 0 && (
                  <sup aria-hidden="true" className="ml-0.5 text-accent">
                    {items.length}
                  </sup>
                )}
              </button>
            ))}
          </div>
        )}
      >
        {!selected && (
          <Dashboard
            key={view}
            view={view}
            base={base}
            period={period}
            report={report}
            onWorth={() => {
              setView('worth');
              document.getElementById('main')?.scrollTo(0, 0);
            }}
          />
        )}
        {!selected ? (
          <button className="btn mt-4 w-full" onClick={() => openReport(reports[0]!)}>
            More reports
          </button>
        ) : (
          <div className="report-extras mt-4 flex flex-col gap-4">
            <button className="self-start text-accent min-h-11" onClick={() => openReport('')}>
              ‹ Back to {view === 'worth' ? 'Net worth' : view}
            </button>
            <select
              className="input w-full"
              aria-label="Report"
              value={selected}
              onChange={(e) => openReport(e.target.value)}
            >
              {reports.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
            <div className="flex flex-col gap-4">
              {selected === 'Daily activity' && (
                <SpendingAtlas key={base + period.end} currency={base} asOf={period.end} />
              )}
              {selected.endsWith('history') && (
                <LongView
                  currency={base}
                  asOf={period.end}
                  focus={view === 'worth' ? 'worth' : view === 'trends' ? 'flow' : 'spending'}
                />
              )}
              {selected === 'Investments' && <InvestmentsCard currency={base} />}
              {selected === 'Savings rate' && <SavingsRateCard currency={base} />}
              {selected === 'What if' && <WhatIfCard key={base} currency={base} />}
              {selected === 'Patterns' &&
                (items.length ? (
                  <InsightFeed items={items} currency={base} />
                ) : (
                  <p>No patterns to review yet.</p>
                ))}
              {selected === 'Money flow' && (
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
                          {budget.remainingMinor < 0 ? 'over the limit' : 'left'} through{' '}
                          {fmt.date(period.end)}.
                        </>
                      }
                    >
                      <p className="muted mt-1 text-[15px]">
                        You’ve spent {m(budget.spentMinor)} of {m(budget.amountMinor)}.
                      </p>
                    </Story>
                  )}
                  {duplicate && (
                    <button className="card text-left text-sm" onClick={() => review(true)}>
                      <strong>Possible double charge</strong> · {duplicate.merchant} ·{' '}
                      {m(duplicate.amountMinor)} twice{' '}
                      {duplicate.firstDate === duplicate.secondDate
                        ? `on ${fmt.date(duplicate.firstDate, 'short')}`
                        : `on ${fmt.date(duplicate.firstDate, 'short')} and ${fmt.date(duplicate.secondDate, 'short')}`}
                      . <span className="font-semibold text-accent">Check both</span>
                    </button>
                  )}
                  <ChangesCard
                    key={'c' + base + period.start + period.end}
                    report={report}
                    budgets={budgets}
                  />
                </>
              )}
              {selected === 'Weekdays' &&
                (period.kind === 'month' && period.start <= L.today && L.today <= period.end ? (
                  <WeekCard currency={base} />
                ) : (
                  <p>Choose this month to see weekday patterns.</p>
                ))}
              {selected === 'Frequent merchants' && (
                <div className="flex flex-col">
                  <RegularsCard report={report} />
                  <p className="hidden only:block">No repeat purchases in this period.</p>
                </div>
              )}
              {selected === 'Records' && <RecordsSection report={report} title="Records this period" />}
              {selected === 'Income sources' && (
                <>
                  {income.length > 0 && (
                    <Story eyebrow="Income by category" title={share(income, 'what came in')}>
                      <div className="mt-3">
                        <CategoryBars
                          rows={income}
                          currency={base}
                          emptyText=""
                          negativeLabel="Net reversal"
                        />
                      </div>
                    </Story>
                  )}
                  {!income.length && <p>No income in this period.</p>}
                </>
              )}
              <p className="hidden only:block muted">No data for {selected.toLowerCase()} in this period.</p>
            </div>
          </div>
        )}
      </ReportPanel>
      {reviewPair && duplicate && (
        <Sheet open title="Possible double charge" done onClose={() => review(false)}>
          <p>
            {duplicate.merchant} · {m(duplicate.amountMinor)} each
          </p>
          {[duplicate.firstEntryId, duplicate.secondEntryId].map((id, i) => (
            <button className="btn w-full mt-3" key={id} onClick={() => openSheet({ kind: 'tx', id })}>
              {i ? 'Second' : 'First'} · {fmt.date(i ? duplicate.secondDate : duplicate.firstDate)} ›
            </button>
          ))}
        </Sheet>
      )}
    </div>
  );
}
