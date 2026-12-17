import { useMemo } from 'react';
import { Link } from 'react-router';
import { ChevronRight, PartyPopper, Plus, Route } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Card, EmptyState, IconTile, ListLink, Page, SectionTitle, StatusBadge } from '@/components/ui';
import { DateTile } from '@/components/DateTile';
import { HeroAmount } from '@/components/HeroAmount';
import { accountIcon } from '@/features/transactions/EntryPickers';
import { TrendChart } from '@/components/LazyChart';
import { wealthHistory } from '@/domain/history';
import { chargesForDebt, paymentRequired, upcomingPayments } from '@/domain/debt';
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
  const debts = L.state.accounts.filter((a) => ACCOUNT_TYPES[a.accountType].liability && !a.isArchived && a.currencyCode === base).sort((a, b) => a.sortOrder - b.sortOrder);
  const otherCur = L.state.accounts.filter((a) => ACCOUNT_TYPES[a.accountType].liability && !a.isArchived && a.currencyCode !== base).sort((a, b) => a.sortOrder - b.sortOrder);
  const month = periodContaining('month', L.today, L.prefs);
  const year = periodContaining('year', L.today);
  const t = L.totals.get(base);
  const reminders = useMemo(() => upcomingPayments(L.state, L.today, L.settings.reminderLeadDays, 60).filter(paymentRequired), [L.state, L.today, L.settings.reminderLeadDays]);
  const dueThisMonth = reminders.filter((r) => r.currency === base && inPeriod(r.dueDate, month) && r.amountMinor !== null);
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

  const owedTone = (cls: string) => (cls === 'credit_card' ? 'warn' : 'accent') as 'warn' | 'accent';
  return (
    <Page title="Debt overview" back="/more">
      <section className="hero" aria-labelledby="debt-hero">
        <div className="relative z-[1]">
          <p id="debt-hero" className="text-[13px] font-semibold text-hero-muted">Total outstanding debt</p>
          <HeroAmount text={fmt.money(totalDebt, base)} currency={base} />
          {sYear.debtRepayments > 0 && (
            <>
              <div className="mt-4 h-2.5 overflow-hidden rounded-full bg-[var(--hero-track)]" role="progressbar" aria-label="Share of this year’s debt repaid" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((sYear.debtRepayments / (sYear.debtRepayments + Math.max(totalDebt, 0))) * 100)}>
                <div className="h-full rounded-full bg-[#6ad3a4]" style={{ width: `${(sYear.debtRepayments / (sYear.debtRepayments + Math.max(totalDebt, 0))) * 100}%` }} />
              </div>
              <div className="mt-2 flex justify-between gap-2 text-[12px] text-hero-muted">
                <span>Repaid this year <strong className="tnum text-white">{fmt.money(sYear.debtRepayments, base)}</strong></span>
                <span className="whitespace-nowrap">{Math.round((sYear.debtRepayments / (sYear.debtRepayments + Math.max(totalDebt, 0))) * 100)}% of the way</span>
              </div>
            </>
          )}
          <div className="mt-4 rounded-[16px] bg-white/10 px-4 py-1">
            <HeroStat label="Credit cards" value={fmt.money(t?.creditCardDebt ?? 0, base)} />
            <HeroStat label="Loans" value={fmt.money(t?.loanDebt ?? 0, base)} />
            {(t?.otherDebt ?? 0) !== 0 && <HeroStat label="Other debts" value={fmt.money(t?.otherDebt ?? 0, base)} />}
            <HeroStat label="Minimums due this month" value={fmt.money(minThisMonth, base)} sub={dueThisMonth.some((r) => r.source === 'estimate') ? 'Includes estimates' : undefined} />
            <HeroStat label="Interest this month" value={fmt.money(sMonth.interest, base)} />
            <HeroStat label="Interest this year" value={fmt.money(sYear.interest, base)} />
          </div>
          {otherCur.length > 0 && <p className="mt-3 text-[12px] text-hero-muted">{otherCur.length} debt account{otherCur.length > 1 ? 's' : ''} in other currencies {otherCur.length > 1 ? 'are' : 'is'} listed separately and not added to this total.</p>}
        </div>
      </section>

      <SectionTitle title="Each debt" />
      <ul className="card flex flex-col px-4 py-1">
        {[...debts, ...otherCur].map((a) => {
          const owed = -(L.balances.get(a.id) ?? 0);
          const Icon = accountIcon(a);
          const facts = [
            ACCOUNT_TYPES[a.accountType].label,
            a.debt?.aprBp != null ? `${formatBasisPoints(a.debt.aprBp, L.settings.locale)} APR` : null,
          ].filter(Boolean).join(' · ');
          const extra = [
            a.debt?.minimumPaymentMinor != null ? `Minimum ${fmt.money(a.debt.minimumPaymentMinor, a.currencyCode)}` : null,
            `${fmt.money(chargesForDebt(a, L.state, year).interestMinor, a.currencyCode)} interest this year`,
          ].filter(Boolean).join(' · ');
          return (
            <li key={a.id} className="border-t border-line first:border-t-0">
              <Link to={`/accounts/${a.id}`} className="flex min-h-[64px] items-center gap-3.5 py-2 active:opacity-70">
                <IconTile tone={owedTone(ACCOUNT_TYPES[a.accountType].cls)}><Icon className="size-5" aria-hidden /></IconTile>
                <span className="min-w-0 flex-1">
                  <span className="block truncate [font:var(--type-row)]">{a.name}</span>
                  <span className="muted block truncate text-[13px]">{facts}</span>
                  <span className="muted block text-[12px]">{extra}</span>
                </span>
                <span className="tnum self-start pt-1 text-right font-semibold">{fmt.money(owed, a.currencyCode)}</span>
                <ChevronRight className="size-4 flex-none text-ink2" aria-hidden />
              </Link>
            </li>
          );
        })}
      </ul>
      <div className="card px-4 py-1"><ListLink to="/planner" icon={<Route className="size-5" aria-hidden />} label="Payoff planner" sub="Try extra payments and see your debt-free date" /></div>

      <SectionTitle title="Upcoming deadlines" aside="Next 60 days" />
      <div className="card px-4 py-1">
        {reminders.length ? (
          <ul className="flex flex-col divide-y divide-line">
            {reminders.slice(0, 8).map((r) => (
              <li key={`${r.accountId}-${r.dueDate}-${r.statementId ?? ''}`}>
                <Link to={`/accounts/${r.accountId}`} className="flex min-h-[68px] items-center gap-3 py-2 active:opacity-70">
                  <DateTile date={r.dueDate} tone={r.status === 'overdue' ? 'late' : r.status === 'due_today' ? 'today' : 'plain'} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{L.accountsById.get(r.accountId)?.name}</span>
                    <span className="muted block text-[13px]">{fmt.date(r.dueDate, 'weekday')} · {r.label === 'installment' ? 'installment' : 'minimum due'}{r.source === 'estimate' ? ' · estimated' : ''}</span>
                  </span>
                  <span className="flex flex-col items-end gap-1">
                    {r.amountMinor !== null && <span className="tnum font-semibold">{fmt.money(r.amountMinor, r.currency)}</span>}
                    <StatusBadge tone={REMINDER_TONE[r.status]}>{REMINDER_LABEL[r.status]}</StatusBadge>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : <p className="muted py-3 text-sm">No payment dates recorded in the next 60 days. Add statements to cards, or next payment dates to loans.</p>}
      </div>

      {debts.length > 0 && <Card title="Total owed, month by month"><TrendChart data={owedHistory} currency={base} name="Total owed" color="var(--expense)" /><p className="muted mt-2 text-[12px]">Repaid this year is principal repaid ÷ (repaid + still owed). Balance at the end of each month from your recorded entries. A drop means you paid more than you charged.</p></Card>}
      <p className="muted px-1 text-[13px]">Figures here come only from what you’ve recorded. The payoff planner shows what different payments would do.</p>
    </Page>
  );
}

function HeroStat({ label, value, sub, good }: { label: string; value: string; sub?: string; good?: boolean }) {
  return (
    <div className="grid grid-cols-[1fr_auto] items-baseline gap-x-3 border-t border-white/15 py-2.5 first:border-t-0">
      <p className="min-w-0 text-[14px] text-hero-muted">{label}</p>
      <p className={`tnum whitespace-nowrap text-[16px] font-bold ${good ? 'text-[#6ad3a4]' : ''}`}>{value}</p>
      {sub && <p className="col-span-2 text-[12px] text-hero-muted opacity-80">{sub}</p>}
    </div>
  );
}
