import { createElement, Fragment, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { ChevronRight, CreditCard, Landmark, Plus } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { HeroAmount } from '@/components/HeroAmount';
import { Card, EmptyState, IconTile, Page, ProgressBar, SectionTitle } from '@/components/ui';
import { cardSnapshot, overallUtilization, utilizationLevel, UTILIZATION_LABEL } from '@/domain/debt';
import { financialOverview } from '@/domain/overview';
import { ACCOUNT_TYPES, type Account, type AccountClass, type AccountType } from '@/domain/types';
import { accountIcon } from '@/features/transactions/EntryPickers';
import { utilizationTone } from './AccountDetail';

/** Grouped by what the money is for: what you can spend, what you owe, what you keep. */
const GROUPS: { title: string; tone: 'accent' | 'good' | 'warn' | 'neutral'; match: (t: AccountType, c: AccountClass) => boolean }[] = [
  { title: 'Spendable', tone: 'accent', match: (t) => t === 'checking' || t === 'cash' },
  { title: 'Owed', tone: 'warn', match: (_t, c) => c === 'credit_card' || c === 'loan' || c === 'other_debt' },
  { title: 'Saved', tone: 'good', match: (t, c) => t === 'savings' || c === 'investment' || c === 'other_asset' },
];

function HeroStat({ label, value, sub, good }: { label: string; value: string; sub?: string; good?: boolean }) {
  return (
    <div className="grid grid-cols-[1fr_auto] items-baseline gap-x-3 border-t border-white/15 py-2.5 first:border-t-0">
      <p className="min-w-0 text-[14px] text-hero-muted">{label}</p>
      <p className={`tnum whitespace-nowrap text-[16px] font-bold ${good ? 'text-[#6ad3a4]' : ''}`}>{value}</p>
      {sub && <p className="col-span-2 text-[12px] text-hero-muted opacity-80">{sub}</p>}
    </div>
  );
}

function AccountRow({ a, tone }: { a: Account; tone: 'accent' | 'good' | 'warn' | 'neutral' }) {
  const L = useLedger();
  const fmt = useFmt();
  const bal = L.balances.get(a.id) ?? 0;
  const liability = ACCOUNT_TYPES[a.accountType].liability;
  return (
    <Link to={`/accounts/${a.id}`} className="flex min-h-[64px] items-center gap-3.5 border-t border-line py-2 first:border-t-0 active:opacity-70">
      <IconTile tone={a.isArchived ? 'neutral' : tone}>{createElement(accountIcon(a), { className: 'size-5', 'aria-hidden': true })}</IconTile>
      <span className="min-w-0 flex-1">
        <span className="block truncate [font:var(--type-row)]">{a.name}{a.isSample ? <span className="ml-2 rounded-md bg-warn-t px-1.5 py-0.5 text-[11px] font-semibold text-warn">Sample</span> : null}</span>
        <span className="muted block truncate text-[13px]">{ACCOUNT_TYPES[a.accountType].label}{a.institutionLabel ? ` · ${a.institutionLabel}` : ''}{a.debt?.last4 ? ` · •••• ${a.debt.last4}` : ''}{a.isArchived ? ' · Archived' : ''}</span>
      </span>
      <span className="text-right">
        <span className="tnum block font-semibold">{fmt.money(liability ? Math.abs(bal) : bal, a.currencyCode)}</span>
        {liability && <span className="muted block text-[12px]">{bal <= 0 ? 'owed' : 'in credit'}</span>}
      </span>
      <ChevronRight className="size-4 flex-none text-ink2" aria-hidden />
    </Link>
  );
}

/** What used to sit at the top of Home: every account's money in one place, per currency, never converted. */
function AccountsHero() {
  const L = useLedger();
  const fmt = useFmt();
  const o = useMemo(() => financialOverview(L.state, L.base, L.today, L.prefs), [L.state, L.base, L.today, L.prefs]);
  const t = L.totals.get(L.base);
  const others = [...L.totals.values()].filter((x) => x.currency !== L.base);
  if (!t) return null;
  const m = (n: number) => fmt.money(n, L.base);
  return (
    <section className="hero" aria-labelledby="accounts-hero">
      <div className="relative z-[1]">
        <p id="accounts-hero" className="text-[13px] font-semibold text-hero-muted">Available cash</p>
        <HeroAmount text={m(o.checkingMinor + o.cashOnHandMinor)} currency={L.base} />
        <p className="mt-1 text-[13px] text-hero-muted">Checking and cash on hand, without savings</p>
        <div className="mt-4 rounded-[16px] bg-white/10 px-4 py-1">
          <HeroStat label="In savings" value={m(o.savingsMinor)} />
          <HeroStat label="Card balances owed" value={m(t.creditCardDebt)} />
          <HeroStat label="Cash and bank" value={m(t.cash)} />
          <HeroStat label="Net worth" value={m(t.netWorth)} />
          {t.liabilities !== t.creditCardDebt && <HeroStat label="All debts" value={m(t.liabilities)} />}
        </div>
        <p className="mt-3 text-[12px] text-hero-muted">Cash and bank adds checking, savings and cash. Net worth is everything you own minus everything you owe.</p>
        {others.map((x) => (
          <p key={x.currency} className="mt-2 text-[12px] text-hero-muted">Also in {x.currency}: cash {fmt.money(x.cash, x.currency)} · net worth {fmt.money(x.netWorth, x.currency)} (not converted)</p>
        ))}
      </div>
    </section>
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
      {list.length > 0 && <AccountsHero />}
      {!list.length && <Card><EmptyState icon={<Landmark className="size-6" aria-hidden />} title="No accounts yet">Add checking, savings, cash, credit cards and loans. Balances come from what you record.</EmptyState></Card>}
      {GROUPS.map((g) => {
        const rows = list.filter((a) => g.match(a.accountType, ACCOUNT_TYPES[a.accountType].cls));
        return rows.length ? (
          <Fragment key={g.title}>
            <SectionTitle title={g.title} />
            <div className="card px-4 py-1">{rows.map((a) => <AccountRow key={a.id} a={a} tone={g.tone} />)}</div>
          </Fragment>
        ) : null;
      })}
      {archivedCount > 0 && <button type="button" className="btn btn-ghost self-start" onClick={() => setShowArchived((v) => !v)}>{showArchived ? 'Hide' : 'Show'} archived ({archivedCount})</button>}
      {list.length > 0 && <p className="muted px-1 text-[13px]">Balances come from what you record. Tap an account to see its history, reconcile it or change its details.</p>}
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
  // The home currency gets the hero; any other currency gets a plain card, so there is one plum card per screen.
  const currencies = [...byCur.keys()].sort((a, b) => (a === L.base ? -1 : b === L.base ? 1 : a.localeCompare(b)));
  const addCard = () => openSheet({ kind: 'account', presetType: 'credit_card' });
  return (
    <Page title="Credit cards" back="/more" action={<button type="button" className="btn btn-primary" onClick={addCard}><Plus className="size-4" aria-hidden />Add card</button>}>
      {!cards.length ? (
        <Card><EmptyState icon={<CreditCard className="size-6" aria-hidden />} title="No credit cards yet">Add a card to track what you owe, your statement, minimum payment, due date, available credit and utilization.</EmptyState></Card>
      ) : (
        <>
          {currencies.map((cur, i) => {
            const o = overallUtilization(byCur.get(cur)!.map((x) => x.s));
            const level = utilizationLevel(o.utilization);
            const warn = level === 'high' || level === 'very_high';
            const note = <>All card balances ÷ all credit limits{o.excludedCards ? `, leaving out ${o.excludedCards} card${o.excludedCards > 1 ? 's' : ''} with no limit set` : ''}. Each card’s own figure is below. Utilization is not a credit score.</>;
            if (i === 0) {
              return (
                <section key={cur} className="hero" aria-labelledby="cards-hero">
                  <div className="relative z-[1]">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p id="cards-hero" className="text-[13px] font-semibold text-hero-muted">Owed on cards{byCur.size > 1 ? ` · ${cur}` : ''}</p>
                        <HeroAmount text={fmt.money(Math.max(o.owedMinor, 0), cur)} currency={cur} />
                      </div>
                      {level && <span className={`hero-chip mt-1 ${level === 'very_high' ? 'bad' : level === 'high' ? 'warn' : 'good'}`}>{UTILIZATION_LABEL[level]}</span>}
                    </div>
                    <div className="mt-4 h-2.5 overflow-hidden rounded-full bg-[var(--hero-track)]" role="progressbar" aria-label="Overall credit utilization" aria-valuemin={0} aria-valuemax={100} aria-valuenow={o.utilization === null ? undefined : Math.round(Math.min(o.utilization, 1) * 100)}>
                      <div className={`h-full rounded-full ${level === 'very_high' ? 'bg-[#ff8a80]' : level === 'high' ? 'bg-[#f2b867]' : 'bg-hero-muted'}`} style={{ width: `${Math.min(o.utilization ?? 0, 1) * 100}%` }} />
                    </div>
                    <div className="mt-2 flex justify-between gap-2 text-[12px] text-hero-muted">
                      <span>Overall utilization <strong className="tnum text-white">{o.utilization === null ? 'Unavailable' : fmt.pct(o.utilization)}</strong></span>
                      <span className="tnum whitespace-nowrap">of {fmt.money(o.limitMinor, cur)} limit</span>
                    </div>
                    {warn && <p role="status" className="mt-4 rounded-[16px] bg-warn-t px-4 py-3 text-[14px] text-warn">{UTILIZATION_LABEL[level!]} utilization: you are using {fmt.pct(o.utilization)} of your available credit.</p>}
                    <p className="mt-3 text-[12px] text-hero-muted">{note}</p>
                  </div>
                </section>
              );
            }
            return (
              <Card key={cur} title={`Overall utilization · ${cur}`}>
                <div className="row mb-1"><span className="tnum text-2xl font-bold">{o.utilization === null ? 'Unavailable' : fmt.pct(o.utilization)}</span><span className="muted tnum text-sm">{fmt.money(o.owedMinor, cur)} of {fmt.money(o.limitMinor, cur)}</span></div>
                <ProgressBar value={o.utilization} tone={utilizationTone(o.utilization)} label={`Overall credit utilization, ${cur}`} />
                {warn && <p className={`mt-2 text-sm font-medium ${level === 'very_high' ? 'text-bad' : 'text-warn'}`}>{UTILIZATION_LABEL[level!]} utilization: you are using {fmt.pct(o.utilization)} of your available credit.</p>}
                <p className="muted mt-2 text-[12px]">{note}</p>
              </Card>
            );
          })}
          <SectionTitle title="Your cards" />
            <ul className="card flex flex-col px-4 py-1">
              {snaps.map(({ c, s }) => {
                const lv = utilizationLevel(s.utilization);
                return (
                  <li key={c.id} className="border-t border-line first:border-t-0">
                    <Link to={`/accounts/${c.id}`} className="flex items-center gap-3.5 py-3 active:opacity-70">
                      <IconTile tone={lv === 'very_high' ? 'bad' : lv === 'high' ? 'warn' : 'accent'}><CreditCard className="size-5" aria-hidden /></IconTile>
                      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                        <span className="row"><span className="truncate [font:var(--type-row)]">{c.name}{c.debt?.last4 ? ` · •••• ${c.debt.last4}` : ''}</span><span className="tnum font-semibold">{fmt.money(Math.max(s.owedMinor, 0), c.currencyCode)}</span></span>
                        <ProgressBar value={s.utilization} tone={utilizationTone(s.utilization)} label={`${c.name} utilization`} />
                        <span className="muted row text-[13px]"><span>{s.utilization === null ? 'No limit set' : <>{fmt.pct(s.utilization)} used{lv === 'high' || lv === 'very_high' ? <> · <strong className={lv === 'very_high' ? 'text-bad' : 'text-warn'}>{UTILIZATION_LABEL[lv]}</strong></> : null}</>}</span><span>{s.availableMinor === null ? '' : `${fmt.money(s.availableMinor, c.currencyCode)} available`}</span></span>
                      </span>
                      <ChevronRight className="size-4 flex-none text-ink2" aria-hidden />
                    </Link>
                  </li>
                );
              })}
            </ul>
          <button type="button" className="flex min-h-14 items-center justify-center gap-2 rounded-[20px] border-2 border-dashed border-chip-line text-[15px] font-semibold text-accent active:opacity-70" onClick={addCard}><Plus className="size-4" aria-hidden />Add a card</button>
        </>
      )}
    </Page>
  );
}
