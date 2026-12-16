import { useMemo } from 'react';
import { Link } from 'react-router';
import { PartyPopper, Plus } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Card, EmptyState, Page, ProgressBar, Stat, StatusBadge } from '@/components/ui';
import { TrendChart } from '@/components/LazyChart';
import { wealthHistory } from '@/domain/history';
import { chargesForDebt, upcomingPayments } from '@/domain/debt';
import { inPeriod, lastMonths, periodContaining } from '@/domain/dates';
import { periodSummary } from '@/domain/reports';
import { formatBasisPoints } from '@/domain/money';
import { ACCOUNT_TYPES } from '@/domain/types';
import { REMINDER_LABEL, REMINDER_TONE } from '@/features/home/Home';

export function DebtOverview() {
  const L = useLedger();
  const fmt = useFmt();
  const { openSheet } = useUI();
  const base = L.base;
  const debts = L.state.accounts.filter((a) => ACCOUNT_TYPES[a.accountType].liability && !a.isArchived && a.currencyCode === base);
  const otherCur = L.state.accounts.filter((a) => ACCOUNT_TYPES[a.accountType].liability && !a.isArchived && a.currencyCode !== base);
  const month = periodContaining('month', L.today, L.prefs);
  const year = periodContaining('year', L.today);
  const t = L.totals.get(base);
  const reminders = useMemo(() => upcomingPayments(L.state, L.today, L.settings.reminderLeadDays, 60), [L.state, L.today, L.settings.reminderLeadDays]);
  const dueThisMonth = reminders.filter((r) => r.currency === base && inPeriod(r.dueDate, month) && r.amountMinor !== null && (r.label !== 'statement_balance'));
  const minThisMonth = dueThisMonth.reduce((a, r) => a + (r.amountMinor ?? 0), 0);
  const sMonth = periodSummary(L.state, month, base);
  const sYear = periodSummary(L.state, year, base);
  const totalDebt = t ? t.liabilities : 0;
  const owedHistory = useMemo(() => wealthHistory(L.state, lastMonths(12, L.today, L.prefs), base, L.today).map((p) => ({
    label: fmt.date(p.period.start, 'monthShort'), fullLabel: fmt.date(p.period.start, 'month'), value: p.liabilities,
  })), [L.state, L.today, L.prefs, base, fmt]);

  if (!debts.length && !otherCur.length) {
    return (
      <Page title="Debt overview" back="/more">
        <Card><EmptyState icon={<PartyPopper className="size-6" aria-hidden />} title="No debts recorded" action={<button type="button" className="btn btn-primary" onClick={() => openSheet({ kind: 'account', presetType: 'credit_card' })}><Plus className="size-4" aria-hidden />Add a card or loan</button>}>Cards and loans you add appear here with what you owe, rates, minimum payments and deadlines.</EmptyState></Card>
      </Page>
    );
  }

  return (
    <Page title="Debt overview" back="/more">
      <Card>
        <p className="muted text-sm">Total outstanding debt</p>
        <p className="tnum text-[38px] font-bold leading-tight tracking-tight">{fmt.money(totalDebt, base)}</p>
        <div className="mt-3 grid grid-cols-2 gap-3 border-t border-line pt-3 sm:grid-cols-3">
          <Stat label="Credit cards" value={fmt.money(t?.creditCardDebt ?? 0, base)} />
          <Stat label="Loans" value={fmt.money(t?.loanDebt ?? 0, base)} />
          {(t?.otherDebt ?? 0) !== 0 && <Stat label="Other debts" value={fmt.money(t?.otherDebt ?? 0, base)} />}
          <Stat label="Minimums due this month" value={fmt.money(minThisMonth, base)} sub={dueThisMonth.some((r) => r.source === 'estimate') ? 'Includes estimates' : undefined} />
          <Stat label="Interest this month" value={fmt.money(sMonth.interest, base)} />
          <Stat label="Interest this year" value={fmt.money(sYear.interest, base)} />
        </div>
        {sYear.debtRepayments > 0 && (
          <div className="mt-4">
            <div className="row mb-1 text-sm"><span>Repaid this year</span><span className="tnum font-semibold">{fmt.money(sYear.debtRepayments, base)}</span></div>
            <ProgressBar tone="good" value={sYear.debtRepayments / (sYear.debtRepayments + Math.max(totalDebt, 0))} label="Share of this year’s debt repaid" />
            <p className="muted mt-1 text-[12px]">Principal repaid this year ÷ (repaid + still owed).</p>
          </div>
        )}
        {otherCur.length > 0 && <p className="muted mt-3 text-[13px]">{otherCur.length} debt account{otherCur.length > 1 ? 's' : ''} in other currencies {otherCur.length > 1 ? 'are' : 'is'} listed separately and not added to this total.</p>}
      </Card>

      {debts.length > 0 && <Card title="Total owed, month by month"><TrendChart data={owedHistory} currency={base} name="Total owed" color="var(--expense)" /><p className="muted mt-2 text-[12px]">Balance at the end of each month from your recorded entries. A drop means you paid more than you charged.</p></Card>}

      <Card title="Upcoming deadlines">
        {reminders.length ? (
          <ul className="flex flex-col divide-y divide-line">
            {reminders.slice(0, 8).map((r) => (
              <li key={`${r.accountId}-${r.dueDate}-${r.statementId ?? ''}`}>
                <Link to={`/accounts/${r.accountId}`} className="row min-h-14 py-2">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{L.accountsById.get(r.accountId)?.name}</span>
                    <span className="muted block text-[13px]">{fmt.date(r.dueDate, 'weekday')} · {r.label === 'installment' ? 'installment' : r.label === 'minimum' ? 'minimum due' : 'statement balance · minimum met'}{r.source === 'estimate' ? ' · estimated' : ''}</span>
                  </span>
                  <span className="flex flex-col items-end gap-1">
                    {r.amountMinor !== null && <span className="tnum font-semibold">{fmt.money(r.amountMinor, r.currency)}</span>}
                    <StatusBadge tone={REMINDER_TONE[r.status]}>{REMINDER_LABEL[r.status]}</StatusBadge>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : <p className="muted text-sm">No payment dates recorded in the next 60 days. Add statements to cards, or next payment dates to loans.</p>}
      </Card>

      <Card title="Each debt">
        <div className="-mx-1 overflow-x-auto">
          <table className="tnum w-full min-w-[420px] text-[15px]">
            <thead><tr className="muted text-left text-[13px]"><th className="px-1 py-1 font-medium">Debt</th><th className="px-1 py-1 text-right font-medium">Owed</th><th className="px-1 py-1 text-right font-medium">APR</th><th className="px-1 py-1 text-right font-medium">Usual minimum</th><th className="px-1 py-1 text-right font-medium">Interest (yr)</th></tr></thead>
            <tbody>
              {[...debts, ...otherCur].map((a) => {
                const owed = -(L.balances.get(a.id) ?? 0);
                return (
                  <tr key={a.id} className="border-t border-line">
                    <td className="px-1 py-2"><Link to={`/accounts/${a.id}`} className="font-medium underline-offset-2 hover:underline">{a.name}</Link><span className="muted block text-[12px]">{ACCOUNT_TYPES[a.accountType].label}</span></td>
                    <td className="px-1 text-right">{fmt.money(owed, a.currencyCode)}</td>
                    <td className="px-1 text-right">{a.debt?.aprBp != null ? formatBasisPoints(a.debt.aprBp, L.settings.locale) : '—'}</td>
                    <td className="px-1 text-right">{a.debt?.minimumPaymentMinor != null ? fmt.money(a.debt.minimumPaymentMinor, a.currencyCode) : '—'}</td>
                    <td className="px-1 text-right">{fmt.money(chargesForDebt(a, L.state, year).interestMinor, a.currencyCode)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
      <p className="muted px-1 text-[13px]">Figures here come only from what you’ve recorded. Try different payments in the debt payoff planner under More.</p>
    </Page>
  );
}
