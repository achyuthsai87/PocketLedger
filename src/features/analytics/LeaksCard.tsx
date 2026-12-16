import { Link } from 'react-router';
import { useMemo } from 'react';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Card } from '@/components/ui';
import { spendingLeaks } from '@/domain/leaks';
import { spendingInsights } from '@/domain/spendingInsights';

/** Places money may be slipping away. Each one is a thing to check, not a verdict. */
export function LeaksCard({ currency }: { currency: string }) {
  const L = useLedger();
  const fmt = useFmt();
  const { openSheet } = useUI();
  const m = (n: number) => fmt.money(n, currency);
  const leaks = useMemo(() => spendingLeaks(L.state, L.recurring, currency, L.today, L.prefs), [L.state, L.recurring, currency, L.today, L.prefs]);
  const repeats = useMemo(() => spendingInsights(L.state, L.plans.budgets, L.today, currency, L.prefs).insights.filter((i) => i.kind === 'small_repeats'), [L.state, L.plans.budgets, currency, L.today, L.prefs]);
  const any = leaks.interestMinor > 0 || leaks.feesMinor > 0 || leaks.duplicates.length || leaks.subscriptions.length || repeats.length;
  if (!any) return null;
  return (
    <Card title="Charges to review">
        <ul className="space-y-3 text-[15px]">
          {(leaks.interestMinor > 0 || leaks.feesMinor > 0) && (
            <li>
              <p className="font-semibold">Interest and fees</p>
              <p className="muted tnum text-[14px]">{[leaks.interestMinor > 0 ? `${m(leaks.interestMinor)} interest` : '', leaks.feesMinor > 0 ? `${m(leaks.feesMinor)} fees` : ''].filter(Boolean).join(' and ')} across this month and the previous two. <Link className="underline" to="/debt">Review debt costs</Link></p>
            </li>
          )}
          {leaks.duplicates.length > 0 && (
            <li>
              <p className="font-semibold">Possible double charges</p>
              <ul className="mt-1 space-y-1">
                {leaks.duplicates.map((d) => (
                  <li key={d.secondEntryId}>
                    <p className="font-medium">{d.merchant} · {m(d.amountMinor)} each</p>
                    <div className="flex gap-3">
                      {[d.firstEntryId, d.secondEntryId].map((id, index) => (
                        <button key={id} type="button" className="min-h-11 text-sm underline" onClick={() => openSheet({ kind: 'tx', id })}>
                          {index ? 'Second' : 'First'} · {fmt.date(index ? d.secondDate : d.firstDate, 'short')}
                        </button>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
              <p className="muted text-[12px]">Same place and amount within a day. They may both be real.</p>
            </li>
          )}
          {leaks.subscriptions.length > 0 && (
            <li>
              <p className="font-semibold">Repeating charges with no recurring bill</p>
              <p className="muted tnum text-[14px]">{leaks.subscriptions.slice(0, 4).map((s) => `${s.merchant} (${s.yearlyMinor === null ? `${m(s.netTotalMinor)} total after refunds` : m(s.amountMinor)})`).join(', ')}{leaks.subscriptions.length > 4 ? ` and ${leaks.subscriptions.length - 4} more` : ''}. <Link className="underline" to="/recurring">Review recurring bills</Link></p>
            </li>
          )}
          {repeats.length > 0 && (
            <li>
              <p className="font-semibold">Small purchases that add up</p>
              <ul className="muted tnum text-[14px]">{repeats.slice(0, 3).map((r) => <li key={r.merchant ?? r.categoryId}>{r.merchant ?? 'Small purchases'}: {r.count} purchases, {m(r.currentMinor)} in the last 30 days</li>)}</ul>
            </li>
          )}
        </ul>
    </Card>
  );
}
