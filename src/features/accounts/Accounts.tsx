import { menuNavigation } from '@/app/backDismiss';
import { lazy, Suspense, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { FileUp, Archive, ArchiveRestore, ArrowLeftRight, ChevronRight, Pencil, Trash2, CreditCard, Landmark, Plus, ShoppingBag } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { HeroAmount } from '@/components/HeroAmount';
import { Card, EmptyState, HeaderAdd, IconTile, Page, ProgressBar, SectionTitle } from '@/components/ui';
import { cardSnapshot, overallUtilization, paymentRequired, STATEMENT_STATUS_LABEL, statementProgress, statementsFor, upcomingPayments, utilizationLevel, UTILIZATION_LABEL, type UpcomingPayment } from '@/domain/debt';
import { cardOverview } from '@/domain/cardOverview';
import { buildItems } from '@/features/transactions/items';
import { financialOverview } from '@/domain/overview';
import { accountTypeLabel, ACCOUNT_TYPES, SPENDABLE_TYPES, type Account, type AccountClass, type AccountType } from '@/domain/types';
import { diffDays } from '@/domain/dates';
import { eligible, needsReview } from './statementReview';
import { useSearchParams } from 'react-router';
import { utilizationTone } from './AccountDetail';
import { useAccountActions } from './useAccountActions';
import { useContextMenu } from '@/components/ContextMenu';

const VerifyStatements = lazy(() => import('./VerifyStatements'));

/** Grouped by what the money is for: what you can spend, what you owe, what you keep. */
const GROUPS: { title: string; match: (t: AccountType, c: AccountClass) => boolean }[] = [
  { title: 'Owed', match: (_t, c) => c === 'credit_card' || c === 'loan' || c === 'other_debt' },
  { title: 'Spendable', match: (t) => SPENDABLE_TYPES.includes(t) },
  { title: 'Saved', match: (t, c) => t === 'savings' || c === 'investment' || c === 'other_asset' },
];


/** What the line under an account's name says: its next payment for a debt, else when it last moved. */
function accountNote(a: Account, due: UpcomingPayment | undefined, lastDate: string | undefined, fmt: ReturnType<typeof useFmt>) {
  if (a.isArchived) return 'Archived';
  if (due?.amountMinor) return `${fmt.money(due.amountMinor, due.currency)} due ${fmt.date(due.dueDate, 'short')}`;
  if (due) return 'Due ' + fmt.date(due.dueDate,'short') + ' · amount unknown';
  if (ACCOUNT_TYPES[a.accountType].liability) return 'No upcoming payment';
  if (lastDate) return `Last entry ${fmt.date(lastDate, 'short')}`;
  return accountTypeLabel(a);
}

function countdown(a: Account, due: UpcomingPayment | undefined, today: string) {
  if (a.isArchived || !due?.amountMinor) return '';
  const days = diffDays(today,due.dueDate);
  return days === 0 ? ' · today' : days < 0 ? ' · overdue' : days === 1 ? ' · tomorrow' : ` · in ${days} days`;
}

function AccountRow({ a, verify, note }: { a: Account; verify: () => void; note: string }) {
  const L = useLedger();
  const fmt = useFmt();
  const bal = L.balances.get(a.id) ?? 0;
  const liability = ACCOUNT_TYPES[a.accountType].liability;
  const nav = useNavigate();
  const { openSheet } = useUI();
  const actions = useAccountActions();
  const { trigger, menu } = useContextMenu(() => [
    [
      { label: 'Open', icon: <ChevronRight />, onSelect: () => nav(`/accounts/${a.id}`, menuNavigation()) },
      eligible(a) && { label: 'Verify statement', icon: <FileUp />, onSelect: verify },
      { label: 'Edit', icon: <Pencil />, onSelect: () => openSheet({ kind: 'account', id: a.id }) },
      !a.isArchived && (liability
        ? { label: 'Record payment', icon: <ArrowLeftRight />, onSelect: () => openSheet({ kind: 'entry', init: { mode: 'transfer', toAccountId: a.id } }) }
        : { label: 'Add transaction', icon: <Plus />, onSelect: () => openSheet({ kind: 'entry', init: { mode: 'expense', accountId: a.id } }) }),
    ],
    [{ label: a.isArchived ? 'Unarchive' : 'Archive', icon: a.isArchived ? <ArchiveRestore /> : <Archive />, onSelect: () => void actions.archive(a) }],
    [{ label: 'Delete', icon: <Trash2 />, destructive: true, onSelect: () => void actions.remove(a) }],
  ], { label: `${a.name} options`, onPreview: () => nav(`/accounts/${a.id}`, menuNavigation()), inset: true });
  return (
    <>
    {menu}
    <Link {...trigger} to={`/accounts/${a.id}`} className="flex min-h-[68px] items-center gap-2 py-2 active:opacity-70">
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 break-words text-[17px] font-semibold">{a.name}</span>
        <span className="muted mt-0.5 block text-[15px] leading-snug">{a.isSample ? <span className="mr-1.5 rounded-md bg-warn-t px-1.5 py-0.5 text-[11px] font-semibold text-warn">Sample</span> : null}{note}</span>
      </span>
      <span className="flex-none text-right">
        <span className="tnum block whitespace-nowrap text-[17px] font-semibold">{fmt.money(liability ? Math.abs(bal) : bal, a.currencyCode)}</span>
        {liability && bal > 0 && <span className="muted block text-[12px]">in credit</span>}
      </span>
      <ChevronRight aria-hidden className="size-4 shrink-0 text-ink2" />
    </Link>
    </>
  );
}

function AccountsHero({ payments }: { payments: UpcomingPayment[] }) {
  const L = useLedger();
  const fmt = useFmt();
  const o = useMemo(() => financialOverview(L.state, L.base, L.today, L.prefs), [L.state, L.base, L.today, L.prefs]);
  const t = L.totals.get(L.base);
  if (!t) return null;
  const m = (n: number) => fmt.money(n, L.base);
  const cash = o.checkingMinor + o.cashOnHandMinor;
  const month = payments.filter(p => p.currency === L.base && p.dueDate.slice(0,7) <= L.today.slice(0,7));
  const due = month.reduce((sum,p) => sum + (p.amountMinor ?? 0),0);
  return <section className="card flex flex-col gap-2 py-5">
    <h2 className="text-[15px] font-semibold text-ink2">Cash after {fmt.date(L.today,'monthName')} minimums</h2>
    <HeroAmount text={m(cash - due)} currency={L.base} />
    <p className="tnum text-[14px] text-ink2">{m(cash)} spendable − {m(due)} due</p>
    <div aria-hidden className="my-1 h-2 overflow-hidden rounded-full bg-accent">
      <div className="h-full bg-warn" style={{width: (due ? Math.min(100,100 * due / Math.max(1,cash)) : 0) + '%'}} />
    </div>
    {month.some(p => p.amountMinor === null) && <p className="text-sm text-warn">Unknown minimums excluded</p>}
    <details className="group">
      <summary className="flex min-h-11 cursor-pointer items-center gap-2">Net worth <strong data-stat="worth" className="tnum ml-auto">{m(t.netWorth)}</strong><ChevronRight aria-hidden className="size-4 group-open:rotate-90" /></summary>
      <div className="tnum text-sm leading-6 text-ink2">
        <p>Cash and bank <strong data-stat="cash">{m(t.cash)}</strong></p>
        <div className="flex justify-between"><p>In savings</p><p>{m(o.savingsMinor)}</p></div>
        <div className="flex justify-between"><p>Owed on cards</p><p>{m(t.creditCardDebt)}</p></div>
        <p>All debts {m(t.liabilities)} · Card payments are transfers.</p>
      </div>
    </details>
  </section>;
}

export function Accounts() {
  const L = useLedger();
  const fmt = useFmt();
  const { openSheet } = useUI();
  const [params, setParams] = useSearchParams();
  const [verify,setVerify] = useState<string | null>(params.has('verify') ? '' : null);
  const [filter,setFilter] = useState('All');
  const payments = useMemo(() => upcomingPayments(L.state,L.today,L.settings.reminderLeadDays,60).filter(paymentRequired), [L.state,L.today,L.settings.reminderLeadDays]);
  const [showArchived, setShowArchived] = useState(false);
  const list = L.state.accounts.filter((a) => showArchived || !a.isArchived).sort((a, b) => a.sortOrder - b.sortOrder);
  const archivedCount = L.state.accounts.filter((a) => a.isArchived).length;
  const due = useMemo(() => {
    const m = new Map<string, UpcomingPayment>();
    for (const p of payments) if (!m.has(p.accountId)) m.set(p.accountId, p);
    return m;
  }, [payments]);
  const lastDate = useMemo(() => {
    const live = new Map(L.state.entries.filter((e) => !e.deletedAt && e.kind !== 'opening').map((e) => [e.id, e.date]));
    const m = new Map<string, string>();
    for (const p of L.state.postings) {
      const d = p.ledgerKind === 'account' ? live.get(p.entryId) : undefined;
      if (d && d <= L.today && (m.get(p.ledgerId) ?? '') < d) m.set(p.ledgerId, d);
    }
    return m;
  }, [L.state.entries, L.state.postings, L.today]);
  const others = [...L.totals.values()].filter((x) => x.currency !== L.base);
  return (
    <Page title="Accounts" back="/more" action={<div className="flex items-center">
      {list.some(eligible) && <button className="relative grid size-11 place-items-center text-accent" aria-label="Verify statements" onClick={() => setVerify('')}>
        <FileUp className="size-5" />{list.some(a => needsReview(a,L.today)) && <span className="absolute right-1 top-2 size-2 rounded-full bg-warn" />}
      </button>}
      <HeaderAdd onClick={() => openSheet({ kind: 'account' })} /></div>}>
      {verify !== null && <Suspense fallback={null}><VerifyStatements initial={verify} close={() => {
        setVerify(null);
        if (params.has('verify')) setParams({}, {replace:true});
      }} /></Suspense>}
      {list.length > 0 && <AccountsHero payments={payments} />}
      {!list.length && <Card><EmptyState icon={<Landmark className="size-6" aria-hidden />} title="No accounts yet">Add checking, savings, cash, credit cards and loans. Balances come from what you record.</EmptyState></Card>}
      {!!list.length && <div className="flex gap-2 overflow-x-auto">
        {['All',...GROUPS.map(g=>g.title)].map(name => <button key={name} aria-pressed={filter === name} onClick={() => setFilter(name)}
          className={`min-h-10 rounded-full px-3 text-sm font-semibold ${filter === name ? 'bg-accent-t text-accent' : 'bg-chip text-ink2'}`}>{name}</button>)}
      </div>}
      {GROUPS.map((g) => {
        if (filter !== 'All' && filter !== g.title) return null;
        const rows = list.filter((a) => g.match(a.accountType, ACCOUNT_TYPES[a.accountType].cls));
        const total = rows.filter((a) => !a.isArchived && a.currencyCode === L.base).reduce((n, a) => n + (L.balances.get(a.id) ?? 0), 0);
        return !rows.length && filter === g.title ? <p key={g.title} className="muted">No accounts in this group.</p> : rows.length ? (
          <section key={g.title} className="flex flex-col gap-3">
            <h2 className="flex justify-between px-1 text-[15px] font-semibold text-ink2">{g.title}<span className="tnum">{fmt.money(g.title === 'Owed' ? Math.max(-total, 0) : total, L.base)}</span></h2>
            <div className="card py-0">{rows.map((a) => <AccountRow key={a.id} a={a} verify={() => setVerify(a.id)} note={accountNote(a, due.get(a.id), lastDate.get(a.id), fmt) + countdown(a,due.get(a.id),L.today)} />)}</div>
          </section>
        ) : null;
      })}
      {archivedCount > 0 && <button type="button" className="btn btn-ghost self-start" onClick={() => setShowArchived((v) => !v)}>{showArchived ? 'Hide' : 'Show'} archived ({archivedCount})</button>}
      {others.length > 0 && (
        <div className="muted flex flex-col gap-2 px-1.5 text-[15px] leading-normal">
          {others.map((x) => <p key={x.currency}>Also in {x.currency}: cash {fmt.money(x.cash, x.currency)} · net worth {fmt.money(x.netWorth, x.currency)} (not converted).</p>)}
        </div>
      )}
    </Page>
  );
}

/** One card: the mockup's card screen. Balance, the latest statement, and what has been spent since. */
function CardFocus({ card }: { card: Account }) {
  const L = useLedger();
  const fmt = useFmt();
  const { openSheet } = useUI();
  const cur = card.currencyCode;
  const ov = cardOverview(card, L.state, L.balances.get(card.id) ?? 0, L.today, L.settings.reminderLeadDays);
  const latest = statementsFor(card.id, L.state.statements)[0];
  const prog = latest ? statementProgress(latest, L.state, L.today, L.settings.reminderLeadDays) : null;
  const sinceList = buildItems(L, { accountId: card.id }).filter((i) => i.date > (latest?.statementDate ?? '') && i.date <= L.today && (i.kind === 'expense' || i.kind === 'refund'));
  const since = { count: sinceList.filter((i) => i.kind === 'expense').length, totalMinor: sinceList.reduce((n, i) => n + (i.kind === 'refund' ? -i.amountMinor : i.amountMinor), 0) };
  const level = utilizationLevel(ov.utilization);
  const m = (n: number) => fmt.money(n, cur);
  const chip = prog
    ? { text: STATEMENT_STATUS_LABEL[prog.status] === 'Paid' ? 'Paid in full' : STATEMENT_STATUS_LABEL[prog.status], tone: prog.status === 'paid' ? 'good' : prog.status === 'overdue' ? 'bad' : prog.status === 'upcoming' ? 'good' : 'warn' }
    : level ? { text: UTILIZATION_LABEL[level], tone: level === 'very_high' ? 'bad' : level === 'high' ? 'warn' : 'good' } : null;
  const pay = () => openSheet({ kind: 'entry', init: { mode: 'transfer', toAccountId: card.id, statementId: prog && prog.status !== 'paid' ? latest?.id : undefined } });
  return (
    <>
      <section className="hero" aria-labelledby="card-hero">
        <div className="relative z-[1] flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <p id="card-hero" className="min-w-0 truncate text-[17px] font-semibold text-hero-muted">{card.name} · balance</p>
            {chip && <span className={`hero-chip ${chip.tone}`}>{chip.text}</span>}
          </div>
          <HeroAmount text={m(Math.max(ov.owedMinor, 0))} currency={cur} />
          {prog && prog.remainingMinor > 0 && <p className="text-[17px] leading-snug text-hero-muted">Statement <strong className="font-semibold text-ink">{m(prog.remainingMinor)} due {fmt.date(latest!.dueDate, 'short')}</strong>.{prog.remainingMinimumMinor > 0 ? ` At least ${m(prog.remainingMinimumMinor)} keeps it in good standing.` : ''}</p>}
          {prog && prog.remainingMinor <= 0 && <p className="text-[17px] leading-snug text-hero-muted">Your {fmt.date(latest!.statementDate, 'short')} statement is paid. What you owe now is newer spending.</p>}
          {ov.limitMinor !== null && (
            <div>
              <div className="h-2.5 overflow-hidden rounded-full bg-[var(--hero-track)]" role="progressbar" aria-label="Card utilization" aria-valuemin={0} aria-valuemax={100} aria-valuenow={ov.utilization === null ? undefined : Math.round(Math.min(Math.max(ov.utilization, 0), 1) * 100)}>
                <div className={`h-full rounded-full ${level === 'very_high' ? 'bg-bad' : level === 'high' ? 'bg-warn' : 'bg-good'}`} style={{ width: `${Math.min(Math.max(ov.utilization ?? 0, 0), 1) * 100}%` }} />
              </div>
              <div className="tnum mt-2 flex justify-between gap-2 text-[13px] text-hero-muted">
                <span>{ov.utilization === null ? '' : `${fmt.pct(ov.utilization)} of your ${m(ov.limitMinor)} limit`}</span>
                {ov.availableMinor !== null && <span className="whitespace-nowrap">{m(ov.availableMinor)} open</span>}
              </div>
            </div>
          )}
          {(level === 'high' || level === 'very_high') && <p role="status" className="rounded-[16px] bg-warn-t px-4 py-3 text-[15px] text-warn">{UTILIZATION_LABEL[level]} utilization: you are using {fmt.pct(ov.utilization)} of this card’s limit.</p>}
          <div className="mt-1 grid grid-cols-2 gap-2.5">
            <button type="button" className="btn btn-primary min-h-12 text-[15px]" onClick={pay} disabled={card.isArchived}>Record payment</button>
            <Link to={`/accounts/${card.id}`} className="btn min-h-12 text-[15px]">Card details</Link>
          </div>
        </div>
      </section>

      {latest && prog && (
        <section className="flex flex-col gap-3">
          <SectionTitle title="This statement" aside={`Closed ${fmt.date(latest.statementDate, 'short')}`} />
          <div className="card py-0">
            <div className="flex min-h-[56px] items-center justify-between gap-3 border-b border-line"><span className="text-[17px]">Statement balance</span><span className="tnum font-semibold">{m(latest.statementBalanceMinor)}</span></div>
            <div className="flex min-h-[64px] items-center justify-between gap-3 border-b border-line py-2"><span><span className="block text-[17px]">Minimum due</span>{prog.remainingMinor > 0 && <span className="muted block text-[13px]">{m(prog.remainingMinor)} left on this statement</span>}</span>{prog.remainingMinimumMinor === 0 && prog.statement.minimumPaymentMinor > 0 ? <span className="font-semibold text-good">{prog.remainingMinor > 0 ? 'Minimum paid' : 'Statement paid'}</span> : <span className="tnum font-semibold">{m(prog.remainingMinimumMinor)}</span>}</div>
            <div className="flex min-h-[56px] items-center justify-between gap-3"><span className="text-[17px]">Due</span><span className="tnum font-semibold">{fmt.date(latest.dueDate, 'short')}</span></div>
          </div>
        </section>
      )}

      <section className="flex flex-col gap-3">
        <SectionTitle title={latest ? 'Since the statement' : 'Recent spending'} aside={ov.nextClosingDate ? `Closes ${fmt.date(ov.nextClosingDate, 'short')}` : undefined} />
        <Link to={`/accounts/${card.id}`} className="card flex min-h-[72px] items-center gap-3.5 active:opacity-70">
          <span className="tone-gold grid size-11 flex-none place-items-center rounded-[14px] bg-[var(--tone-bg)] text-[var(--tone-ink)]"><ShoppingBag className="size-5" aria-hidden /></span>
          <span className="min-w-0 flex-1"><span className="block text-[17px] font-semibold">{since.count} new purchase{since.count === 1 ? '' : 's'}</span><span className="muted block text-[13px]">Counted when you bought them</span></span>
          <span className="tnum font-semibold">{m(since.totalMinor)}</span>
          <ChevronRight className="size-4 flex-none text-ink2" aria-hidden />
        </Link>
      </section>
    </>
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
    <Page title="Credit cards" back="/more" action={<HeaderAdd onClick={addCard} />}>
      {cards.length === 1 ? (
        <>
          <CardFocus card={cards[0] as Account} />
          <p className="muted flex items-start gap-3 px-1.5 text-[15px] leading-normal"><ArrowLeftRight className="mt-0.5 size-[18px] flex-none" aria-hidden />Paying a card moves money from checking to the card. It is a transfer, so it never counts as spending twice.</p>
          <button type="button" className="flex min-h-14 items-center justify-center gap-2 rounded-[20px] border-2 border-dashed border-chip-line text-[15px] font-semibold text-accent active:opacity-70" onClick={addCard}><Plus className="size-4" aria-hidden />Add a card</button>
        </>
      ) : !cards.length ? (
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
                    <div className="flex items-center justify-between gap-3">
                      <p id="cards-hero" className="text-[13px] font-semibold text-hero-muted">Owed on cards{byCur.size > 1 ? ` · ${cur}` : ''}</p>
                      {level && <span className={`hero-chip ${level === 'very_high' ? 'bad' : level === 'high' ? 'warn' : 'good'}`}>{UTILIZATION_LABEL[level]}</span>}
                    </div>
                    <HeroAmount text={fmt.money(Math.max(o.owedMinor, 0), cur)} currency={cur} className="mt-1" />
                    <div className="mt-4 h-2.5 overflow-hidden rounded-full bg-[var(--hero-track)]" role="progressbar" aria-label="Overall credit utilization" aria-valuemin={0} aria-valuemax={100} aria-valuenow={o.utilization === null ? undefined : Math.round(Math.min(o.utilization, 1) * 100)}>
                      <div className={`h-full rounded-full ${level === 'very_high' ? 'bg-[#ff453a]' : level === 'high' ? 'bg-[#ff9f0a]' : 'bg-btn'}`} style={{ width: `${Math.min(o.utilization ?? 0, 1) * 100}%` }} />
                    </div>
                    <div className="mt-2 flex justify-between gap-2 text-[12px] text-hero-muted">
                      <span>Overall utilization <strong className="tnum text-ink">{o.utilization === null ? 'Unavailable' : fmt.pct(o.utilization)}</strong></span>
                      <span className="tnum whitespace-nowrap">of {fmt.money(o.limitMinor, cur)} limit</span>
                    </div>
                    {warn && <p role="status" className="mt-4 rounded-[16px] bg-warn-t px-4 py-3 text-[15px] text-warn">{UTILIZATION_LABEL[level!]} utilization: you are using {fmt.pct(o.utilization)} of your available credit.</p>}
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
                        <span className="row items-start"><span className="line-clamp-2 break-words [font:var(--type-row)]">{c.name}{c.debt?.last4 ? ` · •••• ${c.debt.last4}` : ''}</span><span className="tnum flex-none font-semibold">{fmt.money(Math.max(s.owedMinor, 0), c.currencyCode)}</span></span>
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
