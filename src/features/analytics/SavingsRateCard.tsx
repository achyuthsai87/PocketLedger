import { useMemo } from 'react';
import { useFmt, useLedger } from '@/app/ledger';
import { Card } from '@/components/ui';
import { averageRate, savingsRateHistory } from '@/domain/planning';

/** The share of income you kept each month. A month with no income shows N/A rather than 0%. */
export function SavingsRateCard({ currency }: { currency: string }) {
  const L = useLedger();
  const fmt = useFmt();
  const pts = useMemo(() => savingsRateHistory(L.state, currency, L.today, L.prefs, 12), [L.state, currency, L.today, L.prefs]);
  if (!pts.some((p) => p.incomeMinor > 0 || p.spendingMinor > 0)) return null;
  const avg = averageRate(pts);
  const max = Math.max(...pts.map((p) => Math.abs(p.rate ?? 0)), 0.01);
  return (
    <Card title="Savings rate">
      <p className="muted text-sm">{avg === null ? 'No completed month with income yet.' : `Averaging ${fmt.pct(avg)} of income kept over completed months.`}</p>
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
