import { useMemo } from 'react';
import { useFmt, useLedger } from '@/app/ledger';
import { Card } from '@/components/ui';
import { FREQUENCY_LABEL } from '@/domain/recurring';
import { subscriptionCandidates, subscriptionSummary } from '@/domain/subscriptions';

/** Bills marked as subscriptions, with what they cost over a year, and charges that look like subscriptions but aren't set up yet. */
export function SubscriptionsCard({ onOpen }: { onOpen: (id: string) => void }) {
  const L = useLedger();
  const fmt = useFmt();
  const cur = L.base;
  const m = (n: number) => fmt.money(n, cur);
  const s = useMemo(() => subscriptionSummary(L.recurring, L.state.accounts, cur, L.today), [L.recurring, L.state.accounts, cur, L.today]);
  const found = useMemo(() => subscriptionCandidates(L.state, L.recurring, cur, L.today), [L.state, L.recurring, cur, L.today]);
  if (!s.rows.length && !found.length) return null;
  return (
    <Card title="Subscriptions">
      {s.rows.length > 0 && (
        <>
          <p className="tnum text-[15px]"><span className="text-[26px] font-bold">{m(s.yearlyMinor)}</span> a year · about {m(s.monthlyMinor)} a month</p>
          <ul className="mt-2 divide-y divide-line">
            {s.rows.map(({ rule, yearlyMinor }) => (
              <li key={rule.id}>
                <button type="button" className="tnum flex min-h-11 w-full items-center justify-between gap-3 py-1.5 text-left text-[15px]" onClick={() => onOpen(rule.id)} aria-label={`Edit subscription: ${rule.name}`}>
                  <span className="min-w-0"><span className="block truncate">{rule.name}</span><span className="muted block text-[13px]">{m(rule.amountMinor)} · {FREQUENCY_LABEL[rule.frequency].toLowerCase()}</span></span>
                  <span>{m(yearlyMinor)}/yr</span>
                </button>
              </li>
            ))}
          </ul>
          {s.pausedCount > 0 && <p className="muted mt-1 text-[13px]">{s.pausedCount} paused or ended {s.pausedCount === 1 ? 'one isn’t' : 'ones aren’t'} counted.</p>}
        </>
      )}
      {found.length > 0 && (
        <div className={s.rows.length ? 'mt-3 border-t border-line pt-3' : ''}>
          <p className="muted mb-1 text-[13px]">Looks like a subscription, but isn’t set up here</p>
          <ul className="divide-y divide-line">
            {found.map((c) => (
              <li key={c.merchant} className="tnum flex min-h-11 items-center justify-between gap-3 py-1.5 text-[15px]">
                <span className="min-w-0"><span className="block truncate">{c.merchant}</span><span className="muted block text-[13px]">{c.count} charges of about {m(c.amountMinor)} · last {fmt.date(c.lastDate, 'short')}</span></span>
                {c.yearlyMinor === null
                  ? <span className="text-right text-[13px]">{m(c.netTotalMinor)} total after refunds</span>
                  : <span className="flex-none whitespace-nowrap">≈ {m(c.yearlyMinor)}/yr</span>}
              </li>
            ))}
          </ul>
          <p className="muted mt-1 text-[12px]">Found from repeated charges to the same merchant about a month apart. Add one with “New recurring” and turn on “This is a subscription”.</p>
        </div>
      )}
    </Card>
  );
}
