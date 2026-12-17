import { useAction } from '@/app/useAction';
import { CreditCard, FlaskConical, Inbox, Landmark } from 'lucide-react';
import { Link } from 'react-router';
import { useMemo } from 'react';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Card, EmptyState, Page, ProgressBar, Stat, StatusBadge } from '@/components/ui';
import { CashFlowChart } from '@/components/LazyChart';
import { PeriodPicker, usePeriod } from '@/components/PeriodPicker';
import { getDb } from '@/data/db';
import { removeSampleData } from '@/data/repo';
import { paymentRequired, upcomingPayments, type ReminderStatus } from '@/domain/debt';
import { dueOccurrences } from '@/domain/recurring';
import { lastMonths, periodContaining } from '@/domain/dates';
import { cashFlowSeries, periodSummary } from '@/domain/reports';
import { TxList } from '@/features/transactions/TxList';
import { buildItems } from '@/features/transactions/items';
import { financialOverview } from '@/domain/overview';
import { SafeToSpendCard } from './SafeToSpendCard';
import { PrioritiesCard } from './PrioritiesCard';

export const REMINDER_LABEL: Record<ReminderStatus, string> = { overdue: 'Overdue', due_today: 'Due today', due_soon: 'Due soon', upcoming: 'Upcoming' };
export const REMINDER_TONE: Record<ReminderStatus, 'bad' | 'warn' | 'neutral'> = { overdue: 'bad', due_today: 'warn', due_soon: 'warn', upcoming: 'neutral' };

export function SampleBanner() {
  const { sampleActive } = useLedger();
  const { confirm, toast } = useUI();
  const action = useAction();
  if (!sampleActive) return null;
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-warn/40 bg-warn-t p-3 text-sm">
      <FlaskConical className="mt-0.5 size-5 flex-none text-warn" aria-hidden />
      <div className="flex-1">
        <p className="font-semibold">You’re looking at sample data</p>
        <p className="muted">The “Sample” accounts and their entries are examples, not your finances.</p>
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

export function Home() {
  const L = useLedger();
  const fmt = useFmt();
  const { openSheet } = useUI();
  const { period, setPeriod } = usePeriod('month');
  const base = L.base;
  const t = L.totals.get(base);
  const others = [...L.totals.values()].filter((x) => x.currency !== base);
  const s = useMemo(() => periodSummary(L.state, period, base), [L.state, period, base]);
  const flow = useMemo(() => cashFlowSeries(L.state, lastMonths(6, L.today, L.prefs), base).map((p) => ({
    label: fmt.date(p.period.start, 'monthShort'), fullLabel: fmt.date(p.period.start, 'month'), income: p.income, spending: p.spending,
  })), [L.state, L.today, L.prefs, base, fmt]);
  const o = useMemo(() => financialOverview(L.state, base, L.today, L.prefs), [L.state, base, L.today, L.prefs]);
  const items = useMemo(() => buildItems(L), [L]);
  const billsDue = useMemo(() => dueOccurrences(L.recurring, L.today), [L.recurring, L.today]);
  const reminders = useMemo(() => upcomingPayments(L.state, L.today, L.settings.reminderLeadDays, 30).filter(paymentRequired), [L.state, L.today, L.settings.reminderLeadDays]);
  const hasDebt = L.state.accounts.some((a) => a.accountType === 'credit_card' || ['personal_loan', 'student_loan', 'auto_loan', 'installment_loan', 'other_debt'].includes(a.accountType));
  const year = periodContaining('year', L.today);
  const repaidYear = useMemo(() => periodSummary(L.state, year, base).debtRepayments, [L.state, year, base]);

  if (!L.state.accounts.length) {
    return (
      <Page title="Home">
        <Card><EmptyState icon={<Landmark className="size-6" aria-hidden />} title="Add your first account" action={<button type="button" className="btn btn-primary" onClick={() => openSheet({ kind: 'account' })}>Add account</button>}>Start with the account you use most, like checking or cash. Balances are calculated from what you enter.</EmptyState></Card>
      </Page>
    );
  }

  return (
    <Page title="Home">
      <SampleBanner />
      <SafeToSpendCard />
      <PrioritiesCard />
      <Card>
        <p className="muted text-sm">Cash and bank</p>
        <p className="tnum mt-0.5 text-[40px] font-bold leading-tight tracking-tight">{fmt.money(t?.cash ?? 0, base)}</p>
        <div className="mt-3 grid grid-cols-2 gap-3 border-t border-line pt-3">
          <Stat label="Checking" value={fmt.money(o.checkingMinor, base)} />
          <Stat label="Savings" value={fmt.money(o.savingsMinor, base)} />
          <Stat label="Card balances owed" value={fmt.money(t?.creditCardDebt ?? 0, base)} />
          <Stat label="Net worth" value={fmt.money(t?.netWorth ?? 0, base)} sub="Assets minus debts" />
        </div>
        {others.map((o) => (
          <p key={o.currency} className="muted mt-2 text-[13px]">Also in {o.currency}: cash {fmt.money(o.cash, o.currency)} · net worth {fmt.money(o.netWorth, o.currency)} (not converted)</p>
        ))}
      </Card>

      <Card>
        <PeriodPicker period={period} onChange={setPeriod} />
        <div className="mt-4 grid grid-cols-2 gap-x-3 gap-y-4">
          <Stat label="Income" value={fmt.money(s.income, base)} />
          <Stat label="Spending" value={fmt.money(s.spending, base)} sub={s.refunds ? `after ${fmt.money(s.refunds, base)} in refunds` : undefined} />
          <Stat label="Net cash flow" value={fmt.money(s.netCashFlow, base, { signDisplay: 'exceptZero' })} tone={s.netCashFlow < 0 ? 'bad' : undefined} />
          <Stat label="Savings rate" value={fmt.pct(s.savingsRate)} sub={s.savingsRate === null ? 'No income this period' : undefined} />
          {s.movedToSavings !== 0 && <Stat label="Moved to savings" value={fmt.money(s.movedToSavings, base)} sub="Transfers, not income" />}
          {s.debtRepayments !== 0 && <Stat label="Debt repaid" value={fmt.money(s.debtRepayments, base)} sub="Card and loan payments" />}
        </div>
        {period.kind === 'month' && period.start === periodContaining('month', L.today, L.prefs).start && o.lastMonthSameDays.entryCount > 0 && (
          <p className="muted mt-3 text-[13px]">
            Same {o.elapsedDays} {o.elapsedDays === 1 ? 'day' : 'days'} last month: income {fmt.money(o.lastMonthSameDays.income, base)}, spending {fmt.money(o.lastMonthSameDays.spending, base)}.
          </p>
        )}
        <details className="mt-3 text-[13px]">
          <summary className="muted min-h-10 cursor-pointer py-2">How these numbers are calculated</summary>
          <p className="muted">Spending is expenses (card purchases, interest and fees included) minus refunds. Net cash flow is income minus spending. Savings rate is net cash flow ÷ income, shown as N/A with no income. Transfers between your accounts, card and loan payments, pending entries and balance adjustments are never counted as income or spending. Reports use each entry’s date.</p>
        </details>
      </Card>

      {hasDebt && (
        <Link to="/debt" className="card block active:bg-chip" aria-label="Open debt overview">
          <div className="row mb-3"><h2 className="h2">Debt</h2><span className="muted text-sm">Overview ›</span></div>
          <div className="grid grid-cols-2 gap-3">
            <Stat label="Total owed" value={fmt.money(t?.liabilities ?? 0, base)} />
            <Stat label="Credit cards" value={fmt.money(t?.creditCardDebt ?? 0, base)} />
          </div>
          {reminders[0] && (
            <p className="mt-3 text-sm">
              Next: <strong>{L.accountsById.get(reminders[0].accountId)?.name}</strong> · {fmt.date(reminders[0].dueDate, 'short')}
              {reminders[0].source === 'estimate' && ' · estimated'}
              {reminders[0].amountMinor !== null && <> · {reminders[0].label === 'minimum' ? 'minimum ' : ''}{fmt.money(reminders[0].amountMinor, reminders[0].currency)}</>}
            </p>
          )}
          {repaidYear > 0 && (
            <div className="mt-3">
              <ProgressBar tone="good" value={repaidYear / (repaidYear + (t?.liabilities ?? 0))} label="Share of this year’s debt repaid" />
              <p className="muted mt-1 text-[13px]">{fmt.money(repaidYear, base)} repaid this year</p>
            </div>
          )}
        </Link>
      )}

      {billsDue.length > 0 && (
        <Link to="/recurring" className="card block p-4" aria-label={`${billsDue.length} recurring ${billsDue.length === 1 ? 'item is' : 'items are'} due. Review.`}>
          <div className="row">
            <span className="min-w-0">
              <span className="block font-semibold">{billsDue.length} due to confirm</span>
              <span className="muted block truncate text-[13px]">{billsDue.slice(0, 3).map((o) => o.rule.name).join(', ')}{billsDue.length > 3 ? '…' : ''}</span>
            </span>
            <StatusBadge tone={billsDue.some((o) => o.daysUntil < 0) ? 'bad' : 'warn'}>{billsDue.some((o) => o.daysUntil < 0) ? 'Overdue' : 'Due today'}</StatusBadge>
          </div>
        </Link>
      )}

      {reminders.length > 0 && (
        <Card title="Upcoming payments">
          <ul className="flex flex-col divide-y divide-line">
            {reminders.slice(0, 4).map((r) => (
              <li key={`${r.accountId}-${r.dueDate}-${r.statementId ?? ''}`}>
                <Link to={`/accounts/${r.accountId}`} className="flex min-h-14 items-center gap-3 py-2">
                  <CreditCard className="size-5 flex-none text-ink2" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{L.accountsById.get(r.accountId)?.name}</span>
                    <span className="muted block text-[13px]">{fmt.date(r.dueDate, 'weekday')}{r.label === 'minimum' && ' · minimum'}{r.source === 'estimate' ? ' · estimated' : ''}</span>
                  </span>
                  <span className="flex flex-col items-end gap-1">
                    {r.amountMinor !== null && <span className="tnum font-semibold">{fmt.money(r.amountMinor, r.currency)}</span>}
                    <StatusBadge tone={REMINDER_TONE[r.status]}>{REMINDER_LABEL[r.status]}</StatusBadge>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card title="Income and spending">
        <CashFlowChart data={flow} currency={base} />
      </Card>

      <Card title="Recent" action={<Link to="/transactions" className="muted text-sm">See all</Link>}>
        {items.length ? <div className="-mx-[var(--card-pad)] -mb-[var(--card-pad)]"><TxList items={items} limit={6} /></div>
          : <EmptyState icon={<Inbox className="size-6" aria-hidden />} title="Nothing recorded yet">Tap + to add your first income, expense or transfer.</EmptyState>}
      </Card>
    </Page>
  );
}
