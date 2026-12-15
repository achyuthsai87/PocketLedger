import { useMemo, useState } from 'react';
import { useFmt, useLedger } from '@/app/ledger';
import { Card, Field } from '@/components/ui';
import { monthlyReport, reportableMonths } from '@/domain/healthReport';

/** One month in plain numbers, set beside the month before. */
export function MonthlyReportCard({ currency }: { currency: string }) {
  const L = useLedger();
  const fmt = useFmt();
  const m = (n: number) => fmt.money(n, currency);
  const months = useMemo(() => reportableMonths(L.state, currency, L.today, L.prefs), [L.state, currency, L.today, L.prefs]);
  const [pick, setPick] = useState('');
  const start = months.find((p) => p.start === pick)?.start ?? months[0]?.start;
  const r = useMemo(() => (start ? monthlyReport(L.state, L.plans.budgets, start, L.today, currency, L.prefs) : null), [L.state, L.plans.budgets, start, L.today, currency, L.prefs]);
  if (!r || !start) return null;
  const s = r.summary, p = r.previous;
  const delta = (now: number, before: number) => {
    if (!r.hasPrevious) return '';
    const d = now - before;
    return d === 0 ? 'same as last month' : `${d > 0 ? '+' : '−'}${m(Math.abs(d))} vs last month`;
  };
  const name = (id: string) => L.categoriesById.get(id)?.name ?? 'Category';
  return (
    <Card title="Monthly report">
      <Field label="Month" htmlFor="rep-month">
        <select id="rep-month" className="input" value={start} onChange={(e) => setPick(e.target.value)}>{months.map((x) => <option key={x.start} value={x.start}>{fmt.date(x.start, 'month')}</option>)}</select>
      </Field>
      {r.partial && <p className="muted mt-2 text-[13px]">This month isn’t over, so these numbers are still moving.</p>}
      <dl className="tnum mt-3 space-y-2 text-[15px]">
        <div><div className="flex justify-between gap-3"><dt>Income</dt><dd>{m(s.income)}</dd></div><p className="muted text-right text-[12px]">{delta(s.income, p.income)}</p></div>
        <div><div className="flex justify-between gap-3"><dt>Spending</dt><dd>{m(s.spending)}</dd></div><p className="muted text-right text-[12px]">{delta(s.spending, p.spending)}</p></div>
        <div className="border-t border-line pt-2"><div className="flex justify-between gap-3 font-semibold"><dt>Kept</dt><dd className={s.netCashFlow < 0 ? 'text-bad' : ''}>{s.netCashFlow < 0 ? `−${m(-s.netCashFlow)}` : m(s.netCashFlow)}</dd></div><p className="muted text-right text-[12px]">{s.savingsRate === null ? 'No income recorded' : `${fmt.pct(s.savingsRate)} of income`}</p></div>
      </dl>
      {r.topCategories.length > 0 && (
        <div className="mt-3 border-t border-line pt-3">
          <p className="muted mb-1 text-[13px]">Biggest spending</p>
          <ul className="tnum space-y-1 text-[15px]">
            {r.topCategories.map((c) => (
              <li key={c.categoryId} className="flex justify-between gap-3"><span className="truncate">{name(c.categoryId)}</span><span>{m(c.amountMinor)}{r.hasPrevious && c.changeMinor !== 0 ? <span className="muted text-[12px]"> ({c.changeMinor > 0 ? '+' : '−'}{m(Math.abs(c.changeMinor))})</span> : null}</span></li>
            ))}
          </ul>
        </div>
      )}
      <ul className="tnum mt-3 space-y-1 border-t border-line pt-3 text-[14px]">
        {r.budgets.total > 0 && <li>Budgets: {r.budgets.over} over, {r.budgets.near} near the limit, {r.budgets.total - r.budgets.over - r.budgets.near} on track.</li>}
        {(r.interestMinor > 0 || r.feesMinor > 0) && <li>Interest {m(r.interestMinor)} and fees {m(r.feesMinor)} were part of the spending.</li>}
        {s.debtRepayments > 0 && <li>{m(s.debtRepayments)} went to paying down cards and loans (not counted as spending).</li>}
        {s.movedToSavings > 0 && <li>{m(s.movedToSavings)} was moved to savings (not counted as spending).</li>}
      </ul>
    </Card>
  );
}
