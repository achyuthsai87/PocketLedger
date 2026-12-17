import { useAction } from '@/app/useAction';
import { motion } from 'motion/react';
import { FlaskConical, Inbox, Landmark } from 'lucide-react';
import { Link } from 'react-router';
import { useMemo } from 'react';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Avatar, Card, EmptyState, SectionTitle } from '@/components/ui';
import { HeroAmount } from '@/components/HeroAmount';
import { getDb } from '@/data/db';
import { removeSampleData } from '@/data/repo';
import { type ReminderStatus } from '@/domain/debt';
import { addDays, diffDays, periodContaining } from '@/domain/dates';
import type { Commitment } from '@/domain/safeToSpend';
import { TxList } from '@/features/transactions/TxList';
import { buildItems } from '@/features/transactions/items';
import { financialOverview } from '@/domain/overview';
import { SafeToSpendCard, useSafeToSpend } from './SafeToSpendCard';
import { NotificationBell } from '@/features/notifications/Notifications';
import { PrioritiesCard } from './PrioritiesCard';

export const REMINDER_LABEL: Record<ReminderStatus, string> = { overdue: 'Overdue', due_today: 'Due today', due_soon: 'Due soon', upcoming: 'Upcoming' };
export const REMINDER_TONE: Record<ReminderStatus, 'bad' | 'warn' | 'neutral'> = { overdue: 'bad', due_today: 'warn', due_soon: 'warn', upcoming: 'neutral' };

export function SampleBanner() {
  const { sampleActive } = useLedger();
  const { confirm, toast } = useUI();
  const action = useAction();
  if (!sampleActive) return null;
  return (
    <div className="flex items-start gap-3 rounded-[var(--radius-card)] bg-warn-t p-4 text-[15px]">
      <FlaskConical className="mt-0.5 size-5 flex-none text-warn" aria-hidden />
      <div className="flex-1">
        <p className="font-semibold">You’re looking at sample data</p>
        <p className="text-warn">The “Sample” accounts and their entries are examples, not your finances.</p>
      </div>
      <button type="button" className="btn min-h-9 px-3 text-sm" disabled={action.busy} onClick={() => void action.run(async () => {
        if (await confirm({ title: 'Remove sample data?', message: 'All sample accounts and their entries are deleted. Anything you added to your own accounts stays.', confirmLabel: 'Remove', danger: true })) {
          await removeSampleData(getDb());
          toast('Sample data removed');
        }
      })}>Remove</button>
    </div>
  );
}

const KIND_WORD: Record<Commitment['kind'], string> = { card: 'Statement', loan: 'Loan payment', bill: 'Bill', saving: 'Saving' };

function DateTile({ date, tone }: { date: string; tone: 'late' | 'today' | 'plain' }) {
  const fmt = useFmt();
  const cls = tone === 'late' ? 'bg-bad-t text-bad' : tone === 'today' ? 'bg-warn-t text-warn' : 'bg-chip text-ink';
  return (
    <span className={`flex size-[50px] flex-none flex-col items-center justify-center rounded-2xl leading-none ${cls}`} aria-hidden>
      <span className="text-[11px] font-bold uppercase tracking-wide">{tone === 'late' ? 'Late' : tone === 'today' ? 'Today' : fmt.date(date, 'monthShort')}</span>
      <span className="tnum mt-0.5 text-[21px] font-bold">{fmt.date(date, 'day')}</span>
    </span>
  );
}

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
        <span className={`block truncate text-[14px] ${c.overdue ? 'text-bad' : days === 0 ? 'text-warn' : 'muted'}`}>
          {c.overdue || days === 0 ? when[0]!.toUpperCase() + when.slice(1) : `${KIND_WORD[c.kind]} · ${when}`}{c.estimated ? ' · estimated' : ''}
        </span>
      </span>
      <span className="tnum whitespace-nowrap [font:var(--type-row)]">{c.amountMinor === null ? '—' : fmt.money(c.amountMinor, currency)}</span>
    </Link>
  );
}

export function Home() {
  const L = useLedger();
  const fmt = useFmt();
  const { openSheet } = useUI();
  const base = L.base;
  const others = [...L.totals.values()].filter((x) => x.currency !== base);
  const o = useMemo(() => financialOverview(L.state, base, L.today, L.prefs), [L.state, base, L.today, L.prefs]);
  const items = useMemo(() => buildItems(L), [L]);
  const r = useSafeToSpend();
  const name = L.settings.ownerName?.trim();
  const header = (
    <header className="flex items-center gap-3 pb-5 pt-5">
      <div className="min-w-0 flex-1">
        <p className="muted text-[15px]">{fmt.date(L.today, 'dayLong')}</p>
        <h1 className="page-title">{name ? `Hi, ${name}` : 'Home'}</h1>
      </div>
      <NotificationBell />
      <Avatar />
    </header>
  );

  if (!L.state.accounts.length) {
    return (
      <div className="mx-auto w-full max-w-3xl px-[var(--gutter)] pb-40">
        {header}
        <Card><EmptyState icon={<Landmark className="size-6" aria-hidden />} title="Add your first account" action={<button type="button" className="btn btn-primary" onClick={() => openSheet({ kind: 'account' })}>Add account</button>}>Start with the account you use most, like checking or cash. Balances are calculated from what you enter.</EmptyState></Card>
      </div>
    );
  }

  const month = periodContaining('month', L.today, L.prefs);
  const fullMonth = new Intl.DateTimeFormat(L.settings.locale, { month: 'long', timeZone: 'UTC' }).format(new Date(month.start + 'T12:00:00Z'));
  // A long month name would be cut off in the tile, so it gets the short form.
  const monthName = L.prefs.monthStartDay === 1 ? `${fullMonth.length > 5 ? fmt.date(month.start, 'monthShort') : fullMonth} spending` : 'Spending this month';
  const change = o.lastMonthSameDays.entryCount > 0 ? o.month.spending - o.lastMonthSameDays.spending : null;
  const prev = periodContaining('month', addDays(month.start, -1), L.prefs);
  const lastStart = { start: prev.start, end: [addDays(prev.start, o.elapsedDays - 1), prev.end].sort()[0]! };
  const coming = r.status === 'none' ? [] : r.commitments.filter((c) => c.date <= r.period.end);
  const cashMinor = r.status === 'none' ? o.checkingMinor + o.cashOnHandMinor : r.spendableMinor;

  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2, ease: 'easeOut' }} className="mx-auto w-full max-w-3xl px-[var(--gutter)] pb-40 pt-3 lg:pb-12">
      {header}
      <div className="flex flex-col gap-[var(--section-gap)]">
        <SampleBanner />
        <SafeToSpendCard r={r} />
        <div className="-mt-2 grid grid-cols-2 gap-3">
          <Link to="/accounts" className="card flex flex-col p-[18px] active:opacity-80" aria-label={`Available cash ${fmt.money(cashMinor, base)}. Open accounts.`}>
            <span className="truncate text-[14px] font-semibold">Available cash</span>
            <HeroAmount text={fmt.money(cashMinor, base)} currency={base} className="mt-1 !text-[28px] [&_.cents]:!text-[18px] [&_.cents]:!text-ink2" />
            <dl className="tnum mt-2 space-y-0.5 text-[14px]">
              <div className="flex justify-between gap-2"><dt className="muted">Checking</dt><dd>{fmt.money(o.checkingMinor, base)}</dd></div>
              <div className="flex justify-between gap-2"><dt className="muted">Cash</dt><dd>{fmt.money(o.cashOnHandMinor, base)}</dd></div>
            </dl>
            <span className="muted mt-auto border-t border-line pt-2 text-[13px]">Excludes savings</span>
          </Link>
          <Link to="/analytics" className="card flex flex-col p-[18px] active:opacity-80" aria-label={`${monthName} ${fmt.money(o.month.spending, base)}. Open analytics.`}>
            <span className="truncate text-[14px] font-semibold">{monthName}</span>
            <HeroAmount text={fmt.money(o.month.spending, base)} currency={base} className="mt-1 !text-[28px] [&_.cents]:!text-[18px] [&_.cents]:!text-ink2" />
            {o.month.refunds > 0 && <span className="muted mt-1 text-[13px]">after {fmt.money(o.month.refunds, base)} in refunds</span>}
            <span className="mt-auto border-t border-line pt-2 text-[13px]">
              {change === null ? <span className="muted">Nothing last month to compare</span> : <>
                <strong className={`tnum font-semibold ${change > 0 ? 'text-warn' : 'text-good'}`}>{fmt.money(change, base, { signDisplay: 'exceptZero' })}</strong>
                <span className="muted"> vs {fmt.date(lastStart.start, 'short')}–{fmt.date(lastStart.end, 'day')}</span>
              </>}
            </span>
          </Link>
        </div>
        {others.map((t) => (
          <p key={t.currency} className="muted -mt-3 px-1 text-[13px]">Also in {t.currency}: cash {fmt.money(t.cash, t.currency)} · net worth {fmt.money(t.netWorth, t.currency)} (not converted)</p>
        ))}

        <PrioritiesCard />

        {coming.length > 0 && (
          <>
            <SectionTitle title="Before month end" aside={`${fmt.money(r.reservedMinor, r.currency)} reserved`} />
            <div className="overflow-hidden rounded-[var(--radius-card)] bg-card">
              {coming.slice(0, 6).map((c, i) => <CommitmentRow key={`${c.label}-${c.date}-${i}`} c={c} asOf={r.asOf} currency={r.currency} />)}
            </div>
            {coming.length > 6 && <Link to="/recurring" className="-mt-3 px-1 text-[15px] font-semibold text-accent">{coming.length - 6} more before {fmt.date(r.period.end, 'short')}</Link>}
          </>
        )}

        <SectionTitle title="Recent" aside={<Link to="/transactions" className="font-semibold text-accent">See all</Link>} />
        {items.length ? <TxList items={items} limit={3} dated={false} />
          : <Card><EmptyState icon={<Inbox className="size-6" aria-hidden />} title="Nothing recorded yet">Tap + to add your first income, expense or transfer.</EmptyState></Card>}
      </div>
    </motion.div>
  );
}
