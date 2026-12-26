import { useMemo } from 'react';
import { Link } from 'react-router';
import { useFmt, useLedger } from '@/app/ledger';
import { CurrencySwitch } from '@/components/CurrencyTracking';
import { useUI } from '@/app/ui';
import { Card, Page } from '@/components/ui';
import { ASSET_CLASS_LABEL } from '@/domain/holdings';
import { FREQUENCY_LABEL } from '@/domain/recurring';
import { allocationByClass, sipSummary } from '@/domain/sip';

/** How your holdings are spread, and the regular investment plans (SIPs) you've noted. */
export function InvestmentsCard({ currency }: { currency: string }) {
  const L = useLedger();
  const fmt = useFmt();
  const m = (n: number) => fmt.money(n, currency);
  const alloc = useMemo(() => allocationByClass(L.holdings, L.state.accounts, currency), [L.holdings, L.state.accounts, currency]);
  const sip = useMemo(() => sipSummary(L.holdings, L.state.accounts, currency, L.today), [L.holdings, L.state.accounts, currency, L.today]);
  const largest = alloc.slices[0];
  if (!alloc.slices.length && !sip.rows.length) return null;
  return (
    <Card title="Investments">
      {alloc.slices.length > 0 && (
        <>
          <p className="muted text-sm">{m(alloc.totalMinor)} at last update. {largest && alloc.slices.length > 1 && (largest.assetClass ? `${ASSET_CLASS_LABEL[largest.assetClass]} is the largest share at ${fmt.pct(largest.share, 0)}.` : `${fmt.pct(largest.share, 0)} has no asset type yet.`)}</p>
          <ul className="mt-2 space-y-2">
            {alloc.slices.map((s) => (
              <li key={s.assetClass ?? 'none'} className="tnum text-[15px]">
                <div className="flex justify-between gap-3"><span>{s.assetClass ? ASSET_CLASS_LABEL[s.assetClass] : 'Type not set'}</span><span>{m(s.valueMinor)} · {fmt.pct(s.share, 0)}</span></div>
                <div className="mt-0.5 h-1.5 rounded-full bg-chip" aria-hidden><div className="h-full rounded-full bg-good" style={{ width: `${Math.round(s.share * 100)}%` }} /></div>
              </li>
            ))}
          </ul>
        </>
      )}
      {sip.rows.length > 0 && (
        <div className={alloc.slices.length ? 'mt-3 border-t border-line pt-3' : ''}>
          <p className="tnum text-[15px]"><span className="text-[22px] font-bold">{m(sip.monthlyMinor)}</span> a month in SIPs · {m(sip.yearlyMinor)} a year</p>
          <ul className="mt-1 divide-y divide-line">
            {sip.rows.map((r) => (
              <li key={r.holding.id}>
                <Link to={`/accounts/${r.accountId}`} className="tnum flex min-h-11 items-center justify-between gap-3 py-1.5 text-[15px]">
                  <span className="min-w-0"><span className="block truncate">{r.holding.name}</span><span className="muted block text-[13px]">{m(r.holding.sip!.amountMinor)} · {FREQUENCY_LABEL[r.holding.sip!.frequency].toLowerCase()}{r.nextDate ? ` · next ${fmt.date(r.nextDate, 'short')}` : ''}</span></span>
                  <span className="muted text-[13px]">{m(r.scheduledSoFarMinor)} scheduled so far</span>
                </Link>
              </li>
            ))}
          </ul>
          <p className="muted mt-1 text-[12px]">A SIP here is a plan you noted. “Scheduled so far” counts the instalments due on its dates, whether or not you made them; record the real ones as transfers or entries.</p>
        </div>
      )}
    </Card>
  );
}

export function Investments() {
  const L = useLedger();
  const { openSheet } = useUI();
  const accounts = L.state.accounts.filter(a => !a.isArchived && a.accountType === 'investment' && a.currencyCode === L.base);
  return <Page title="Investments" back="/more" action={<CurrencySwitch />}>
    <InvestmentsCard currency={L.base} />
    {!accounts.length && <p className="muted">Add an investment account to track holdings in {L.base}.</p>}
    {accounts.map(a => <Link key={a.id} className="card flex justify-between gap-3" to={'/accounts/'+a.id}>
      <strong>{a.name}</strong>{L.fmt.money(L.balances.get(a.id) ?? 0, a.currencyCode)}
    </Link>)}
    <button className="btn btn-primary" onClick={() => openSheet({kind:'account',presetType:'investment'})}>Add investment account</button>
  </Page>;
}
