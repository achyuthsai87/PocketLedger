import { useState } from 'react';
import { Link } from 'react-router';
import { CreditCard, Landmark, Plus } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Card, EmptyState, Page, ProgressBar, Stat } from '@/components/ui';
import { cardSnapshot, overallUtilization } from '@/domain/debt';
import { ACCOUNT_TYPES, type Account, type AccountClass } from '@/domain/types';
import { utilizationTone } from './AccountDetail';
import { utilizationLevel, UTILIZATION_LABEL } from '@/domain/debt';

const GROUPS: { title: string; classes: AccountClass[] }[] = [
  { title: 'Cash & bank', classes: ['cash'] },
  { title: 'Credit cards', classes: ['credit_card'] },
  { title: 'Loans & debts', classes: ['loan', 'other_debt'] },
  { title: 'Investments & assets', classes: ['investment', 'other_asset'] },
];

function AccountRow({ a }: { a: Account }) {
  const L = useLedger();
  const fmt = useFmt();
  const bal = L.balances.get(a.id) ?? 0;
  const liability = ACCOUNT_TYPES[a.accountType].liability;
  return (
    <Link to={`/accounts/${a.id}`} className="flex min-h-16 items-center gap-3 border-t border-line px-1 py-2 first:border-t-0 active:bg-chip">
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{a.name}{a.isSample ? <span className="ml-2 rounded-md bg-warn-t px-1.5 py-0.5 text-[11px] font-semibold text-warn">Sample</span> : null}</span>
        <span className="muted block truncate text-[13px]">{ACCOUNT_TYPES[a.accountType].label}{a.institutionLabel ? ` · ${a.institutionLabel}` : ''}{a.debt?.last4 ? ` · •••• ${a.debt.last4}` : ''}{a.isArchived ? ' · Archived' : ''}</span>
      </span>
      <span className="text-right">
        <span className="tnum block font-semibold">{fmt.money(liability ? Math.abs(bal) : bal, a.currencyCode)}</span>
        {liability && <span className="muted block text-[12px]">{bal <= 0 ? 'owed' : 'in credit'}</span>}
      </span>
    </Link>
  );
}

/** What used to sit at the top of Home: every account's money in one place, per currency, never converted. */
function Totals() {
  const L = useLedger();
  const fmt = useFmt();
  const t = L.totals.get(L.base);
  const others = [...L.totals.values()].filter((x) => x.currency !== L.base);
  if (!t) return null;
  return (
    <Card>
      <div className="grid grid-cols-2 gap-x-3 gap-y-4">
        <Stat label="Cash and bank" value={fmt.money(t.cash, L.base)} sub="Checking, savings and cash" />
        <Stat label="Card balances owed" value={fmt.money(t.creditCardDebt, L.base)} />
        <Stat label="Net worth" value={fmt.money(t.netWorth, L.base)} sub="Assets minus debts" />
        {t.liabilities !== t.creditCardDebt && <Stat label="All debts" value={fmt.money(t.liabilities, L.base)} />}
      </div>
      {others.map((o) => (
        <p key={o.currency} className="muted mt-3 text-[13px]">Also in {o.currency}: cash {fmt.money(o.cash, o.currency)} · net worth {fmt.money(o.netWorth, o.currency)} (not converted)</p>
      ))}
    </Card>
  );
}

export function Accounts() {
  const L = useLedger();
  const { openSheet } = useUI();
  const [showArchived, setShowArchived] = useState(false);
  const list = L.state.accounts.filter((a) => showArchived || !a.isArchived).sort((a, b) => a.sortOrder - b.sortOrder);
  const archivedCount = L.state.accounts.filter((a) => a.isArchived).length;
  return (
    <Page title="Accounts" back="/more" action={<button type="button" className="-mr-2 min-h-11 px-2 text-[17px] font-semibold text-accent" onClick={() => openSheet({ kind: 'account' })}>Add</button>}>
      {list.length > 0 && <Totals />}
      {!list.length && <Card><EmptyState icon={<Landmark className="size-6" aria-hidden />} title="No accounts yet">Add checking, savings, cash, credit cards and loans. Balances come from what you record.</EmptyState></Card>}
      {GROUPS.map((g) => {
        const rows = list.filter((a) => g.classes.includes(ACCOUNT_TYPES[a.accountType].cls));
        return rows.length ? <Card key={g.title} title={g.title}>{rows.map((a) => <AccountRow key={a.id} a={a} />)}</Card> : null;
      })}
      {archivedCount > 0 && <button type="button" className="btn btn-ghost self-start" onClick={() => setShowArchived((v) => !v)}>{showArchived ? 'Hide' : 'Show'} archived ({archivedCount})</button>}
    </Page>
  );
}

export function CreditCards() {
  const L = useLedger();
  const fmt = useFmt();
  const { openSheet } = useUI();
  const cards = L.state.accounts.filter((a) => a.accountType === 'credit_card' && !a.isArchived);
  const snaps = cards.map((c) => ({ c, s: cardSnapshot(c, L.balances.get(c.id) ?? 0, L.today) }));
  const byCur = new Map<string, typeof snaps>();
  for (const x of snaps) byCur.set(x.c.currencyCode, [...(byCur.get(x.c.currencyCode) ?? []), x]);
  return (
    <Page title="Credit cards" back="/more" action={<button type="button" className="btn btn-primary" onClick={() => openSheet({ kind: 'account', presetType: 'credit_card' })}><Plus className="size-4" aria-hidden />Add card</button>}>
      {!cards.length ? (
        <Card><EmptyState icon={<CreditCard className="size-6" aria-hidden />} title="No credit cards yet">Add a card to track what you owe, your statement, minimum payment, due date, available credit and utilization.</EmptyState></Card>
      ) : (
        <>
          {[...byCur.entries()].map(([cur, list]) => {
            const o = overallUtilization(list.map((x) => x.s));
            return (
              <Card key={cur} title={`Overall utilization${byCur.size > 1 ? ` · ${cur}` : ''}`}>
                <div className="row mb-1"><span className="tnum text-2xl font-bold">{o.utilization === null ? 'Unavailable' : fmt.pct(o.utilization)}</span><span className="muted tnum text-sm">{fmt.money(o.owedMinor, cur)} of {fmt.money(o.limitMinor, cur)}</span></div>
                <ProgressBar value={o.utilization} tone={utilizationTone(o.utilization)} label="Overall credit utilization" />
                {['high', 'very_high'].includes(utilizationLevel(o.utilization) ?? '') && <p role="status" className={`mt-2 text-sm font-medium ${utilizationLevel(o.utilization) === 'very_high' ? 'text-bad' : 'text-warn'}`}>{UTILIZATION_LABEL[utilizationLevel(o.utilization)!]} utilization: you are using {fmt.pct(o.utilization)} of your available credit.</p>}
                <p className="muted mt-2 text-[12px]">All card balances ÷ all credit limits{o.excludedCards ? `, leaving out ${o.excludedCards} card${o.excludedCards > 1 ? 's' : ''} with no limit set` : ''}. Each card’s own figure is below. Utilization is not a credit score.</p>
              </Card>
            );
          })}
          <Card title="Your cards">
            <ul className="flex flex-col divide-y divide-line">
              {snaps.map(({ c, s }) => (
                <li key={c.id}>
                  <Link to={`/accounts/${c.id}`} className="flex flex-col gap-2 py-3">
                    <span className="row"><span className="truncate font-semibold">{c.name}{c.debt?.last4 ? ` · •••• ${c.debt.last4}` : ''}</span><span className="tnum font-semibold">{fmt.money(Math.max(s.owedMinor, 0), c.currencyCode)}</span></span>
                    <ProgressBar value={s.utilization} tone={utilizationTone(s.utilization)} label={`${c.name} utilization`} />
                    <span className="muted row text-[13px]"><span>{s.utilization === null ? 'No limit set' : <>{fmt.pct(s.utilization)} used{['high', 'very_high'].includes(utilizationLevel(s.utilization) ?? '') && <> · <strong className={utilizationLevel(s.utilization) === 'very_high' ? 'text-bad' : 'text-warn'}>{UTILIZATION_LABEL[utilizationLevel(s.utilization)!]}</strong></>}</>}</span><span>{s.availableMinor === null ? '' : `${fmt.money(s.availableMinor, c.currencyCode)} available`}</span></span>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        </>
      )}
    </Page>
  );
}
