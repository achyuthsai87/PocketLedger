import { useMemo } from 'react';
import { useFmt, useLedger } from '@/app/ledger';
import { Card } from '@/components/ui';
import { savingsRateHistory, savingsRateSummary } from '@/domain/planning';

/** The share of income you kept each month. A month with no income shows N/A rather than 0%. */
export function SavingsRateCard({ currency }: { currency: string }) {
  const L = useLedger();
  const fmt = useFmt();
  const pts = useMemo(() => savingsRateHistory(L.state, currency, L.today, L.prefs, 12), [L.state, currency, L.today, L.prefs]);
  if (!pts.some((p) => p.incomeMinor > 0 || p.spendingMinor > 0)) return null;
  const sum = savingsRateSummary(pts);
  const max = Math.max(...pts.map((p) => Math.abs(p.rate ?? 0)), 0.01);
  return (
    <Card title="Savings rate">
      {sum.weightedRate === null ? (
        <p className="muted text-sm">No completed month with income yet.</p>
      ) : (
        <div>
          <p className="tnum text-[26px] font-bold leading-tight">{fmt.pct(sum.weightedRate, 1)}</p>
          <p className="muted text-sm">Overall: {fmt.money(Math.abs(sum.keptMinor), currency)}{sum.keptMinor < 0 ? ' more spent than earned' : ' kept'} out of {fmt.money(sum.incomeMinor, currency)} earned, over {sum.months} completed {sum.months === 1 ? 'month' : 'months'} (total kept ÷ total income).</p>
          {sum.averageOfMonthlyRates !== null && <p className="muted text-[13px]">Average of the monthly rates: {fmt.pct(sum.averageOfMonthlyRates, 1)}. This treats every month equally, so a small-income month counts as much as a large one.</p>}
          {sum.monthsWithoutIncome > 0 && <p className="muted text-[13px]">{sum.monthsWithoutIncome} {sum.monthsWithoutIncome === 1 ? 'month had' : 'months had'} no income. {sum.monthsWithoutIncome === 1 ? 'Its' : 'Their'} spending is in the overall figure but not in the average.</p>}
        </div>
      )}
      <ul className="mt-2 space-y-1.5">
        {[...pts].reverse().map((p) => (
          <li key={p.period.start} className="tnum text-[14px]">
            <div className="flex justify-between gap-2"><span className="muted">{fmt.date(p.period.start, 'month')}{p.partial ? ' (so far)' : ''}</span><span className={p.keptMinor < 0 ? 'text-bad' : ''}>{p.rate === null ? 'N/A' : fmt.pct(p.rate)} · {p.keptMinor < 0 ? '−' : ''}{fmt.money(Math.abs(p.keptMinor), currency)}</span></div>
            {p.rate !== null && <div className="mt-0.5 h-1.5 rounded-full bg-chip" aria-hidden><div className={`h-full rounded-full ${p.rate < 0 ? 'bg-bad' : 'bg-good'}`} style={{ width: `${Math.min(Math.abs(p.rate) / max, 1) * 100}%` }} /></div>}
          </li>
        ))}
      </ul>
      <p className="muted mt-3 text-[12px]">Income minus spending, from recorded entries. Moving money to savings or paying a card isn’t counted as spending.</p>
    </Card>
  );
}
