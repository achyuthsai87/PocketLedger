import { showCategory } from '../activity/categoryRoute';
import { motion } from 'motion/react';
import { LocalSignals } from './LocalSignals';
import { BalanceLens } from './BalanceLens';
import { categoryTotals } from '@/domain/reports';
import { CategoryDonut } from '@/components/CategoryDonut';
import { DueLoans } from '../accounts/People';
import { Shortcuts } from '../settings/Tools';
import { AccountBalances } from './AccountBalances';
import { Dashboard } from './Dashboard';
import { CurrencySwitch } from '@/components/CurrencyTracking';
import { DateTile } from '@/components/DateTile';
import { useAction } from '@/app/useAction';
import { ScanLine, ArrowLeftRight, LayoutGrid, Eye, EyeOff, CalendarHeart, ChevronRight, FlaskConical, Inbox, Landmark } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import { requestCamera } from '../transactions/receiptStream';
import { useMemo } from 'react';
import { rememberView, useSessionState } from '@/app/sessionState';
import { MaskAmounts, useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Avatar, Card, EmptyState, SectionTitle } from '@/components/ui';
import { HeroAmount } from '@/components/HeroAmount';
import { getDb } from '@/data/db';
import { removeSampleData, SAMPLE_NOTE } from '@/data/repo';
import { type ReminderStatus } from '@/domain/debt';
import { addDays, diffDays, periodContaining } from '@/domain/dates';
import type { Commitment } from '@/domain/safeToSpend';
import { TxList } from '@/features/transactions/TxList';
import { buildItems } from '@/features/transactions/items';
import { financialOverview } from '@/domain/overview';
import { useSafeToSpend } from '@/app/useSafeToSpend';
import { SafeToSpendCard } from './SafeToSpendCard';
import { NotificationBell } from '@/features/notifications/Notifications';
import { PrioritiesCard } from './PrioritiesCard';

import { SyncNotice } from './SyncNotice';
import { SpendSparkline } from './SpendSparkline';
import { spendingByDay } from '@/domain/monthStory';

export const REMINDER_LABEL: Record<ReminderStatus, string> = { overdue: 'Overdue', due_today: 'Due today', due_soon: 'Due soon', upcoming: 'Upcoming' };
export const REMINDER_TONE: Record<ReminderStatus, 'bad' | 'warn' | 'neutral'> = { overdue: 'bad', due_today: 'warn', due_soon: 'warn', upcoming: 'neutral' };

export function SampleBanner() {
  const { sampleActive, plans } = useLedger();
  const { confirm, toast } = useUI();
  const action = useAction();
  if (!sampleActive) return null;
  const legacy = plans.budgets.some(b => !b.isSample && b.notes === SAMPLE_NOTE) || plans.goals.some(g => !g.isSample && g.description === SAMPLE_NOTE);
  return (
    <div className="sample-notice flex items-center gap-3 rounded-[var(--radius-card)] bg-warn-t px-4 py-2 text-[15px]">
      <FlaskConical className="mt-0.5 size-5 flex-none text-warn" aria-hidden />
      <p className="flex-1 font-medium">Sample data<span className="hidden sm:inline"> · example accounts and entries</span></p>
      <button type="button" className="btn tap-44 min-h-9 px-3 text-sm" disabled={action.busy} onClick={() => void action.run(async () => {
        if (await confirm({ title: 'Remove sample data?', message: 'Deletes sample accounts, all transactions involving them, and flagged sample budgets and goals with their contributions.' + (legacy ? ' Older unmarked plans will stay. Review Groceries and Sample trip in Budget.' : ''), confirmLabel: 'Remove', danger: true })) {
          await removeSampleData(getDb());
          toast('Sample data removed');
        }
      })}>Remove</button>
    </div>
  );
}

const KIND_WORD: Record<Commitment['kind'], string> = { card: 'Statement', loan: 'Loan payment', bill: 'Bill', saving: 'Saving' };

function CommitmentRow({ c, asOf, currency }: { c: Commitment; asOf: string; currency: string }) {
  const fmt = useFmt();
  const days = diffDays(asOf, c.date);
  const when = c.overdue ? `${Math.max(1, -days)} ${-days === 1 ? 'day' : 'days'} overdue` : days === 0 ? 'due today' : days === 1 ? 'tomorrow' : `in ${days} days`;
  const to = c.accountId ? `/accounts/${c.accountId}` : c.kind === 'saving' ? '/budget' : '/recurring';
  return (
    <Link to={to} className="relative flex min-h-[78px] items-center gap-3.5 px-[var(--card-pad)] py-3 active:bg-chip [&+&]:before:absolute [&+&]:before:inset-x-[var(--card-pad)] [&+&]:before:top-0 [&+&]:before:border-t [&+&]:before:border-line">
      <DateTile date={c.date} tone={c.overdue ? 'late' : days === 0 ? 'today' : 'plain'} />
      <span className="min-w-0 flex-1">
        <span className="block truncate [font:var(--type-row)]">{c.label}</span>
        <span className={`block truncate text-[15px] ${c.overdue ? 'text-bad' : days === 0 ? 'text-warn' : 'muted'}`}>
          {c.overdue || days === 0 ? when[0]!.toUpperCase() + when.slice(1) + (c.note ? ` · ${c.note}` : '') : `${c.note ?? KIND_WORD[c.kind]} · ${when}`}{c.estimated ? ' · estimated' : ''}
        </span>
      </span>
      <span className="tnum whitespace-nowrap [font:var(--type-row)]">{c.amountMinor === null ? '—' : fmt.money(c.amountMinor, currency)}</span>
    </Link>
  );
}

export function Home() {
  const [hidden,setHidden] = useSessionState<boolean>('home.mask',false);
  const content = <HomeContent hidden={hidden} toggle={() => setHidden(!hidden)} />;
  return hidden ? <MaskAmounts>{content}</MaskAmounts> : content;
}

function HomeContent({hidden,toggle}:{hidden:boolean;toggle:()=>void}) {
  const L = useLedger();
  const fmt = useFmt();
  const { openSheet } = useUI();
  const base = L.base;
  const others = L.settings.tracking?.mode === 'separate' ? [] : [...L.totals.values()].filter((x) => x.currency !== base);
  const o = useMemo(() => financialOverview(L.state, base, L.today, L.prefs), [L.state, base, L.today, L.prefs]);
  const byDay = useMemo(() => spendingByDay(L.state, base, L.today, L.prefs), [L.state, base, L.today, L.prefs]);
  const items = useMemo(() => buildItems(L).filter(i => L.settings.tracking?.mode !== 'separate' || i.currency === base), [L, base]);
  const r = useSafeToSpend();
  const navigate=useNavigate();
  const [lens,setLens] = useSessionState<string>('home.lens','Spending');
  const [pie,setPie] = useSessionState<boolean>('home.pie',false);
  const categories = useMemo(() => pie ? categoryTotals(L.state, {...periodContaining('month', L.today, L.prefs), end:L.today}, base, 'expense').map(({categoryId,amountMinor}) => ({
    id:categoryId, amountMinor, name:L.categoriesById.get(categoryId)?.name ?? 'Uncategorized',
    iconKey:L.categoriesById.get(categoryId)?.iconKey, tone:L.toneOf(categoryId),
  })) : [], [L,base,pie]);
  function openMonthly(view: 'overview' | 'spending') {
    rememberView('analytics.period','month');
    rememberView('analytics.currency',base);
    rememberView('analytics.filters.'+base,'{}');
    rememberView('analytics.compare.'+base,false);
    rememberView('analytics.view',view);
  }
  const cashMinor = r.status === 'none' ? o.checkingMinor + o.cashOnHandMinor : r.spendableMinor;
  const header = (
    <header className="flex items-center gap-1 pb-3 pt-2">
      <div className="min-w-0 flex-1">
        <h1 className="page-title">Home</h1>
        {L.state.accounts.length > 0 && <Link to="/accounts" className="muted block text-xs" aria-label={`Available cash ${fmt.money(cashMinor, base)}. Open accounts.`}>
          <span>Available cash</span> {fmt.money(cashMinor, base)} ›
        </Link>}
      </div>
      <button type="button" className="grid min-h-11 shrink-0 justify-items-center px-1 text-xs font-medium text-accent" aria-label={hidden ? 'Show Home amounts' : 'Hide Home amounts'} onClick={toggle}>
        {hidden ? <EyeOff className="size-5" aria-hidden /> : <Eye className="size-5" aria-hidden />}
        {hidden ? 'Show amounts' : 'Hide amounts'}
      </button>
      <CurrencySwitch />
      <NotificationBell />
      <Avatar size={44} />
    </header>
  );

  if (!L.state.accounts.length || (L.settings.tracking?.mode === 'separate' && !L.state.accounts.some(a => a.currencyCode === base))) {
    return (
      <div className="mx-auto w-full max-w-3xl px-[var(--gutter)] pb-40">
        {header}
        <Card><EmptyState icon={<Landmark className="size-6" aria-hidden />} title={L.settings.tracking ? 'Add your first ' + base + ' account' : 'Add your first account'} action={<button type="button" className="btn btn-primary" onClick={() => openSheet({ kind: 'account' })}>Add account</button>}>{L.fullState.accounts.length ? `Your accounts in ${[...new Set(L.fullState.accounts.map(a => a.currencyCode))].filter(c => c !== base).sort().join(', ')} are still saved, just hidden. To see them again, choose their currency in Settings, Currency. Amounts are never converted.` : 'Start with the account you use most, like checking or cash. Balances are calculated from what you enter.'}</EmptyState></Card>
      </div>
    );
  }

  const month = periodContaining('month', L.today, L.prefs);
  const change = o.lastMonthSameDays.entryCount > 0 ? o.month.spending - o.lastMonthSameDays.spending : null;
  const prev = periodContaining('month', addDays(month.start, -1), L.prefs);
  const lastStart = { start: prev.start, end: [addDays(prev.start, o.elapsedDays - 1), prev.end].sort()[0]! };
  const coming = r.status === 'none' ? [] : r.commitments.filter((c) => c.date <= r.period.end && !c.afterPayday);
  return (
    <div className="home-page page-enter mx-auto w-full max-w-3xl px-[var(--gutter)] pb-40 pt-3 lg:pb-12">
      {header}
      <div className="flex flex-col gap-[var(--section-gap)]">
        <SyncNotice /><DueLoans /><Shortcuts />
        <Dashboard accounts={<>
          <nav aria-label="Ledger shortcuts" className="ledger-dock">
            <button onClick={() => openSheet({kind:'scan',camera:requestCamera()})}><ScanLine aria-hidden/>Scan receipt</button>
            <button onClick={() => openSheet({kind:'entry',init:{mode:'transfer'}})}><ArrowLeftRight aria-hidden/>Transfer</button>
            <button onClick={() => openSheet({kind:'quick'})}><LayoutGrid aria-hidden/>More</button>
          </nav>
          <section>
            <Link className="flex min-h-11 items-center justify-between font-bold" to="/accounts">Accounts <ChevronRight aria-hidden size={18}/></Link>
            <AccountBalances items={items} />
          </section>
          <SampleBanner />
          {!hidden && <LocalSignals/>}
        </>} items={items} days={byDay.current} cards={{
          'Safe to spend': <SafeToSpendCard r={r} />,
          'Income and spending': <>
        <div className="cash-pair grid grid-cols-2 gap-3">
          <Link to="/analytics" onClick={() => openMonthly('overview')} className="month-total card flex min-w-0 flex-col p-4 active:opacity-80">
            <span className="text-[15px] font-semibold">Income</span>
            <HeroAmount text={fmt.money(o.month.income, base)} currency={base} className="mt-1 [--hero-size:28px] [--cents-size:18px]" />
            <span className="muted mt-1 text-[13px]">This month</span>
          </Link>
          <Link to="/analytics" onClick={() => openMonthly('overview')} className="month-total card flex min-w-0 flex-col p-4 active:opacity-80" aria-label={`Expenses ${fmt.money(o.month.spending, base)}. Open analytics.`}>
            <span className="truncate text-[15px] font-semibold">Expenses</span>
            <HeroAmount text={fmt.money(o.month.spending, base)} currency={base} className="mt-1 [--hero-size:28px] [--cents-size:18px] [&_.cents]:!text-ink2" />
            {o.month.refunds > 0 && <span className="muted mt-1 text-[13px]">after {fmt.money(o.month.refunds, base)} in refunds</span>}
            <span className="muted mt-1 text-[13px]">This month</span>
          </Link>
        </div>
        {others.map((t) => (
          <p key={t.currency} className="muted -mt-3 px-1 text-[13px]">Also in {t.currency}: cash {fmt.money(t.cash, t.currency)} · net worth {fmt.money(t.netWorth, t.currency)} (not converted)</p>
        ))}

          </>,
          'Spending overview': <section className="spending-stage">
            <div className="lens-tabs" role="group" aria-label="Financial overview">
              {['Spending','Net worth','Cash flow'].map(label=><button key={label} aria-pressed={lens===label} onClick={()=>setLens(label)}>
                {lens===label && <motion.i aria-hidden layoutId="overview-tab" transition={{type:'spring',stiffness:440,damping:36}}/>}{label}</button>)}
            </div>
            {lens !== 'Spending' ? <BalanceLens key={lens+base} flow={lens==='Cash flow'}/> : <>
            <Link to="/analytics" onClick={() => openMonthly('spending')} className="inline-flex min-h-11 items-center gap-1"><strong>Spending overview</strong><ChevronRight className="size-4 text-accent" aria-hidden /></Link>
            <div className="float-right">
              <button className="min-h-11 text-sm font-semibold text-accent" onClick={() => setPie(!pie)}>{pie ? 'Daily trend' : 'Category pie'}</button>
            </div>
            {pie ? (categories.length ? <CategoryDonut compact rows={categories} currency={base} onOpen={id=>{showCategory(id,base,month.start,L.today); navigate('/transactions');}} /> : <p className="muted text-sm">No category spending this month.</p>) : <SpendSparkline items={items} key={month.start+base} s={byDay} start={month.start} previousStart={prev.start} />}
            {change !== null && <p className="muted text-sm">
              <strong className={change > 0 ? 'text-warn' : 'text-good'}>{fmt.money(change, base, { signDisplay: 'exceptZero' })}</strong>
              {' '}vs {fmt.date(lastStart.start, 'short')}–{fmt.date(lastStart.end, 'day')}
            </p>}
          </>}
          </section>,
          Payday: <>
        {L.settings.payday === undefined && r.status !== 'none' && (
          <Link to="/settings?section=payday" className="-mt-2 flex min-h-11 items-center gap-3 px-1 text-sm active:opacity-70">
            <CalendarHeart className="size-5 text-accent" aria-hidden />
            <span className="min-w-0 flex-1"><span className="block font-semibold">Set your payday</span><span className="muted block text-[15px]">Currently planning through {r.pastMonthEnd ? fmt.date(r.period.end, 'short') : 'month end'}.</span></span>
            <ChevronRight className="size-4 flex-none text-ink2" aria-hidden />
          </Link>
        )}
          </>,
          'Needs attention': <PrioritiesCard />,
          'Upcoming bills': <>

        <SectionTitle title="Upcoming bills" aside={<Link to="/recurring" className="tap-44 font-semibold text-accent">View all</Link>} />
        {coming.length === 0 ? <p className="muted px-1 text-sm">{r.status === 'none' ? 'Open bills to review your payments.' : 'No bills due through ' + fmt.date(r.period.end, 'short')}</p> : (
          <>
            <div className="overflow-hidden rounded-[var(--radius-card)] bg-card">
              {coming.slice(0, 6).map((c, i) => <CommitmentRow key={`${c.label}-${c.date}-${i}`} c={c} asOf={r.asOf} currency={r.currency} />)}
            </div>
            {coming.length > 6 && <Link to="/recurring" className="-mt-3 px-1 text-[15px] font-semibold text-accent">{coming.length - 6} more before {fmt.date(r.period.end, 'short')}</Link>}
          </>
        )}

          </>,
          Recent: <>
        <SectionTitle title="Recent transactions" aside={<Link to="/transactions" className="tap-44 font-semibold text-accent">View all</Link>} />
        {items.length ? <TxList items={items} limit={3} dated={false} />
          : <Card><EmptyState icon={<Inbox className="size-6" aria-hidden />} title="Nothing recorded yet">Tap + to add your first income, expense or transfer.</EmptyState></Card>}
          </>
        }} />
      </div>
    </div>
  );
}
