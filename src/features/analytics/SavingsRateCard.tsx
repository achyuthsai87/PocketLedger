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
  if (!sum.months) return null;
  return (
    <Card title="Savings rate">
      {sum.weightedRate === null ? (
        <p className="muted text-sm">No completed month with income yet.</p>
      ) : (
        <div>
          <p className="tnum text-[26px] font-bold leading-tight">{fmt.pct(sum.weightedRate, 1)}</p>
          <p className="muted text-sm">Overall: {fmt.money(Math.abs(sum.keptMinor), currency)}{sum.keptMinor < 0 ? ' more spent than earned' : ' kept'} out of {fmt.money(sum.incomeMinor, currency)} earned, over {sum.months} completed {sum.months === 1 ? 'month' : 'months'} (total kept ÷ total income).</p>
        </div>
      )}
      <details><summary className="mt-2 cursor-pointer py-2 text-sm font-semibold">Monthly breakdown</summary>
      <ul className="mt-2 space-y-1.5">
        {[...pts].reverse().map((p) => (
          <li key={p.period.start} className="tnum text-[15px]">
            <div className="flex justify-between gap-2"><span className="muted">{fmt.date(p.period.start, 'month')}{p.partial ? ' (so far)' : ''}</span><span className={p.keptMinor < 0 ? 'text-bad' : ''}>{p.rate === null ? 'N/A' : fmt.pct(p.rate)} · {p.keptMinor < 0 ? '−' : ''}{fmt.money(Math.abs(p.keptMinor), currency)}</span></div>
            {p.rate !== null && <div className="mt-1 h-2 overflow-hidden rounded-full bg-chip" aria-hidden><div className={`h-full rounded-full ${p.rate < 0 ? 'bg-bad' : 'bg-good'}`} style={{ width: `${Math.min(Math.abs(p.rate), 1) * 100}%`, minWidth: p.rate ? 8 : 0 }} /></div>}
          </li>
        ))}
      </ul>
      <p className="muted mt-2 text-[12px]">A full bar is all of that month’s income: kept if green, overspent by that much or more if red.</p></details>
      <p className="muted mt-3 text-[12px]">Income minus spending, from recorded entries. Moving money to savings or paying a card isn’t counted as spending.</p>
    </Card>
  );
}
