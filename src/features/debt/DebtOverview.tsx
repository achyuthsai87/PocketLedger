import { useMemo } from 'react';
import { Link } from 'react-router';
import { ChevronRight, PartyPopper, Plus, Route } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { Card, EmptyState, ListLink, Page, SectionTitle } from '@/components/ui';
import { HeroAmount } from '@/components/HeroAmount';
import { accountIcon } from '@/features/transactions/EntryPickers';
import { TrendChart } from '@/components/LazyChart';
import { wealthHistory } from '@/domain/history';
import { paymentRequired, upcomingPayments } from '@/domain/debt';
import { currentPlan, projectedMinimum } from '@/domain/payoff';
import type { Tone } from '@/components/categoryTone';
import { lastMonths, periodContaining } from '@/domain/dates';
import { periodSummary } from '@/domain/reports';
import { formatBasisPoints } from '@/domain/money';
import { ACCOUNT_TYPES } from '@/domain/types';

export function DebtOverview() {
  const L = useLedger();
  const fmt = useFmt();
  const { openSheet } = useUI();
  const base = L.base;
  const debts = L.state.accounts.filter((a) => ACCOUNT_TYPES[a.accountType].liability && !a.isArchived && a.currencyCode === base).sort((a, b) => a.sortOrder - b.sortOrder);
  const otherCur = L.state.accounts.filter((a) => ACCOUNT_TYPES[a.accountType].liability && !a.isArchived && a.currencyCode !== base).sort((a, b) => a.sortOrder - b.sortOrder);
  const month = periodContaining('month', L.today, L.prefs);
  const year = periodContaining('year', L.today);
  const reminders = useMemo(() => upcomingPayments(L.state, L.today, L.settings.reminderLeadDays, 60).filter(paymentRequired), [L.state, L.today, L.settings.reminderLeadDays]);
  const sMonth = periodSummary(L.state, month, base);
  const sYear = periodSummary(L.state, year, base);
  const owedHistory = useMemo(() => wealthHistory(L.state, lastMonths(12, L.today, L.prefs), base, L.today).map((p) => ({
    label: fmt.date(p.period.start, 'monthShort'), fullLabel: fmt.date(p.period.start, 'month'), value: p.liabilities,
  })), [L.state, L.today, L.prefs, base, fmt]);

  if (!debts.length && !otherCur.length) {
    return (
      <Page title="Debt" back="/more">
        <Card><EmptyState icon={<PartyPopper className="size-6" aria-hidden />} title="No debts recorded" action={<button type="button" className="btn btn-primary" onClick={() => openSheet({ kind: 'account', presetType: 'credit_card' })}><Plus className="size-4" aria-hidden />Add a card or loan</button>}>Cards and loans you add appear here with what you owe, rates, minimum payments and deadlines.</EmptyState></Card>
      </Page>
    );
  }

  const terms = (list: typeof debts) => list.map((a) => ({ id: a.id, name: a.name, owedMinor: -(L.balances.get(a.id) ?? 0), aprBp: a.debt?.aprBp, minimumMinor: a.debt?.minimumPaymentMinor, minimumRateBp: a.debt?.minimumRateBp }));
  const plan = currentPlan(terms(debts), L.today);
  // This month's minimums: a card with a percentage rule pays the larger of the two, never more than it owes.
  const monthlyMin = debts.reduce((n, a) => { const owed = -(L.balances.get(a.id) ?? 0); return n + (owed > 0 ? Math.min(owed, projectedMinimum(owed, a.debt?.minimumPaymentMinor ?? 0, a.debt?.minimumRateBp ?? undefined)) : 0); }, 0);
  const falling = debts.some((a) => (L.balances.get(a.id) ?? 0) < 0 && !!a.debt?.minimumRateBp);
  const overdue = reminders.filter((r) => r.status === 'overdue').length;
  const owing = debts.map((a) => ({ a, owed: Math.max(-(L.balances.get(a.id) ?? 0), 0) })).filter((x) => x.owed > 0);
  const owedSum = owing.reduce((n, x) => n + x.owed, 0);
  // Name the debts the date waits on, rather than asking for every rate and minimum.
  const missing = owing.filter((x) => x.a.debt?.aprBp == null || !x.a.debt?.minimumPaymentMinor).map((x) => x.a.name);
  const BAR: Tone[] = ['gold', 'violet', 'blue', 'rose', 'mint', 'peach'];
  return (
    <Page title="Debt" back="/more">
      <section className="hero" aria-labelledby="debt-hero">
        <div className="relative z-[1] flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <p id="debt-hero" className="text-[17px] font-semibold text-hero-muted">Owed{otherCur.length ? ` in ${base}` : ''}</p>
            {reminders.length > 0 && <span className={`hero-chip ${overdue ? 'bad' : 'good'}`}>{overdue ? `${overdue} overdue` : 'On schedule'}</span>}
          </div>
          <HeroAmount text={fmt.money(owedSum, base)} currency={base} />
          <p className="text-[17px] leading-snug text-hero-muted">
            {plan?.debtFreeDate
              ? <>Debt-free in <strong className="font-semibold text-ink">{fmt.date(plan.debtFreeDate, 'month')}</strong> {falling ? <>paying only your minimums, {fmt.money(monthlyMin, base)} this month and less as balances fall</> : <>at your current {fmt.money(monthlyMin, base)} a month</>}. About {fmt.money(plan.totalInterestMinor, base)} of interest still to pay.</>
              : plan ? <>At the current minimums these debts aren’t cleared within 50 years. The payoff planner shows what extra payments would do.</>
              : missing.length ? <>Add {missing.length === 1 ? 'the rate and minimum payment' : 'rates and minimum payments'} for {new Intl.ListFormat(L.settings.locale, { type: 'conjunction' }).format(missing)} to see when you’ll be debt-free.</>
              : null}
          </p>
          {owing.length > 1 && (
            <div>
              <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full" role="img" aria-label={`What is owed, by debt: ${owing.map((x) => `${x.a.name} ${fmt.money(x.owed, base)}`).join(', ')}`}>
                {owing.map((x, i) => <span key={x.a.id} className={`tone-${BAR[i % BAR.length]} h-full bg-[var(--tone-dot)]`} style={{ width: `${(x.owed / owedSum) * 100}%` }} />)}
              </div>
              <div className="tnum mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-hero-muted" aria-hidden>
                {owing.map((x, i) => <span key={x.a.id} className="flex items-center gap-1.5"><span className={`tone-${BAR[i % BAR.length]} size-2 rounded-full bg-[var(--tone-dot)]`} />{x.a.name} {fmt.money(x.owed, base)}</span>)}
              </div>
            </div>
          )}
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <SectionTitle title="Each debt" aside={monthlyMin > 0 ? <span className="tnum">{fmt.money(monthlyMin, base)} a month</span> : undefined} />
        <ul className="card py-0">
          {[...debts, ...otherCur].map((a) => {
            const owed = -(L.balances.get(a.id) ?? 0);
            const Icon = accountIcon(a);
            const facts = [
              a.debt?.aprBp != null ? formatBasisPoints(a.debt.aprBp, L.settings.locale) : 'Rate not set',
              a.debt?.minimumPaymentMinor != null ? `${fmt.money(a.debt.minimumPaymentMinor, a.currencyCode)} a month` : 'minimum not set',
            ].join(' · ');
            return (
              <li key={a.id} className="border-t border-line first:border-t-0">
                <Link to={`/accounts/${a.id}`} className="flex min-h-[72px] items-center gap-3.5 py-2 active:opacity-70">
                  <span className={`grid size-11 flex-none place-items-center rounded-[14px] ${ACCOUNT_TYPES[a.accountType].cls === 'credit_card' ? 'bg-warn-t text-warn' : 'bg-accent-t text-ink2'}`}><Icon className="size-5" aria-hidden /></span>
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 break-words text-[17px] font-semibold">{a.name}</span>
                    <span className="muted block text-[15px]">{facts}</span>
                  </span>
                  <span className="tnum flex-none text-right font-semibold">{fmt.money(owed, a.currencyCode)}</span>
                  <ChevronRight className="size-4 flex-none text-ink2" aria-hidden />
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
      <div className="card py-1"><ListLink to="/planner" icon={<Route className="size-5" aria-hidden />} label="Payoff planner" sub="See how extra payments change the date" /></div>
      <p className="muted px-1.5 text-[15px]">Interest so far: <span className="tnum">{fmt.money(sMonth.interest, base)}</span> this month, <span className="tnum">{fmt.money(sYear.interest, base)}</span> this year{sYear.debtRepayments > 0 ? <>; <span className="tnum">{fmt.money(sYear.debtRepayments, base)}</span> repaid this year</> : null}.{otherCur.length > 0 ? ` ${otherCur.length} debt${otherCur.length > 1 ? 's' : ''} in other currencies ${otherCur.length > 1 ? 'are' : 'is'} listed but not added to the total.` : ''}</p>

      {debts.length > 0 && <Card title="Total owed, month by month"><TrendChart data={owedHistory} currency={base} name="Total owed" color="var(--expense)" /><p className="muted mt-2 text-[12px]">Balance at the end of each month from your recorded entries. A drop means you paid more than you charged.</p></Card>}
      <p className="muted px-1 text-[13px]">Figures here come only from what you’ve recorded. The payoff planner shows what different payments would do.</p>
    </Page>
  );
}

