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
  return (
    <Card title="Money leaks to check">
      {!any ? <p className="muted text-sm">Nothing to flag from the last few months: no interest or fees, no repeated charges, no look-alike subscriptions.</p> : (
        <ul className="space-y-3 text-[15px]">
          {(leaks.interestMinor > 0 || leaks.feesMinor > 0) && (
            <li>
              <p className="font-semibold">Interest and fees</p>
              <p className="muted tnum text-[14px]">{[leaks.interestMinor > 0 ? `${m(leaks.interestMinor)} interest` : '', leaks.feesMinor > 0 ? `${m(leaks.feesMinor)} fees` : ''].filter(Boolean).join(' and ')} in the last {leaks.months} months.</p>
            </li>
          )}
          {leaks.duplicates.length > 0 && (
            <li>
              <p className="font-semibold">Possible double charges</p>
              <ul className="mt-1 space-y-1">
                {leaks.duplicates.slice(0, 5).map((d) => (
                  <li key={d.secondEntryId}>
                    <button type="button" className="tnum flex min-h-10 w-full items-center justify-between gap-3 text-left text-[14px]" onClick={() => openSheet({ kind: 'tx', id: d.secondEntryId })} aria-label={`Open the second ${d.merchant} charge`}>
                      <span className="min-w-0 truncate">{d.merchant} · {fmt.date(d.firstDate, 'short')} and {fmt.date(d.secondDate, 'short')}</span><span>{m(d.amountMinor)}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <p className="muted text-[12px]">Same place and amount within a day. They may both be real.</p>
            </li>
          )}
          {leaks.subscriptions.length > 0 && (
            <li>
              <p className="font-semibold">Repeating charges with no recurring bill</p>
              <p className="muted tnum text-[14px]">{leaks.subscriptions.slice(0, 4).map((s) => `${s.merchant} (${s.yearlyMinor === null ? `${m(s.netTotalMinor)} total after refunds` : m(s.amountMinor)})`).join(', ')}{leaks.subscriptions.length > 4 ? ` and ${leaks.subscriptions.length - 4} more` : ''}. See Bills &amp; recurring.</p>
            </li>
          )}
          {repeats.length > 0 && (
            <li>
              <p className="font-semibold">Small purchases that add up</p>
              <ul className="muted tnum text-[14px]">{repeats.slice(0, 3).map((r) => <li key={r.merchant ?? r.categoryId}>{r.merchant ?? 'Small purchases'}: {r.count} purchases, {m(r.currentMinor)} in the last 30 days</li>)}</ul>
            </li>
          )}
        </ul>
      )}
    </Card>
  );
}
