import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useFmt, useLedger } from '@/app/ledger';
import { Card, ProgressBar, Field, SectionTitle, StatusBadge } from '@/components/ui';
import { DateTile } from '@/components/DateTile';
import { MoneyField } from '@/components/MoneyField';
import { ACCOUNT_TYPES } from '@/domain/types';
import { parseMoneyInput } from '@/domain/money';
import { beforeYouBuy, emergencyFund, paymentCalendar, savingsBuckets, sinkingFunds, TIGHT_SHARE, purchaseSources } from '@/domain/planning';
import type { SafeToSpendInput } from '@/domain/safeToSpend';
import { SipCalculator } from './SipCalculator';

const VERDICT = {
  comfortable: { tone: 'good', text: 'Fits comfortably' },
  tight: { tone: 'warn', text: 'Fits, but it’s tight' },
  over: { tone: 'bad', text: 'More than you can spare' },
} as const;

/** Planning aids that read your records and never change them. */
export function Plan() {
  const L = useLedger();
  const fmt = useFmt();
  const cur = L.base;
  const m = (n: number) => fmt.money(n, cur);
  const input: SafeToSpendInput = useMemo(() => ({
    state: L.state, recurring: L.recurring, budgets: L.plans.budgets, goals: L.plans.goals, contributions: L.plans.contributions,
    today: L.today, currency: cur, prefs: L.prefs, leadDays: L.settings.reminderLeadDays,
  }), [L.state, L.recurring, L.plans, L.today, cur, L.prefs, L.settings.reminderLeadDays]);
  const fund = useMemo(() => emergencyFund(L.state, L.plans.goals, L.plans.contributions, cur, L.today, L.prefs), [L.state, L.plans, cur, L.today, L.prefs]);
  const sinking = useMemo(() => sinkingFunds(L.plans.goals, L.plans.contributions, cur, L.today, L.prefs), [L.plans, cur, L.today, L.prefs]);
  const buckets = useMemo(() => savingsBuckets(L.state, L.plans.goals, L.plans.contributions, cur), [L.state, L.plans, cur]);
  const calendar = useMemo(() => paymentCalendar(input, 30), [input]);

  const [price, setPrice] = useState('');
  const sources = useMemo(() => purchaseSources(input), [input]);
  const [selected, setSelected] = useState('');
  const source = sources.find(s => s.account.id === selected) ?? sources.find(s => s.payFrom === 'spendable') ?? sources[0];
  const parsed = parseMoneyInput(price, cur);
  const buy = source && parsed.ok && parsed.minor > 0 ? beforeYouBuy(input, parsed.minor, source.payFrom, fund, source.available) : null;

  return (
    <>
      <SectionTitle title="Next 30 days" aside={calendar.days.length ? <span className="muted tnum text-[13px]">{m(calendar.outMinor)} out{calendar.inMinor > 0 ? ` · ${m(calendar.inMinor)} in` : ''}</span> : undefined} />
      <section className="card" aria-label="Next 30 days">
        {calendar.days.length ? (
          <>
            {calendar.unknownCount > 0 && <p className="muted mb-2 text-[13px]">{calendar.unknownCount} without a known amount.</p>}
            <ul className="divide-y divide-line">
              {calendar.days.flatMap((d) => d.items.map((it, i) => (
                <li key={`${d.date}-${it.label}-${i}`} className="tnum flex min-h-[68px] items-center gap-3 py-2">
                  <DateTile date={d.date} tone={it.overdue ? 'late' : d.date === L.today ? 'today' : 'plain'} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{it.label}</span>
                    <span className="muted block text-[13px]">{fmt.date(d.date, 'weekday')}{it.overdue ? ' · overdue' : ''}{it.estimated ? ' · estimated' : ''}</span>
                  </span>
                  <span className={`font-semibold ${it.direction === 'in' ? 'text-good' : ''}`}>{it.amountMinor === null ? '—' : `${it.direction === 'in' ? '+' : '−'}${m(it.amountMinor)}`}</span>
                </li>
              )))}
            </ul>
          </>
        ) : <p className="muted text-sm">Nothing is due in the next 30 days.</p>}
        <p className="muted mt-2 text-[12px]">Bills and transfers come from your <Link to="/recurring" className="font-semibold text-accent">recurring list</Link>. Card and loan payments are only worked out to the end of this month.</p>
      </section>
      <SectionTitle title="Planning tools" />
      <Card title="Emergency fund">
        {fund.essentialMonthlyMinor > 0 ? (
          <>
            <p className="tnum text-[28px] font-bold leading-tight">{fund.monthsCovered?.toFixed(1)} <span className="text-base font-semibold">months covered</span></p>
            <p className="muted text-sm">{m(fund.savingsMinor)} in savings (not counting money set aside for goals) against about {m(fund.essentialMonthlyMinor)} a month of essential spending, averaged over {fund.monthsOfHistory} completed {fund.monthsOfHistory === 1 ? 'month' : 'months'}.</p>
            <ul className="mt-3 space-y-3">
              {fund.targets.map((t) => (
                <li key={t.months}>
                  <div className="tnum flex justify-between text-[15px]"><span>{t.months} months · {m(t.targetMinor)}</span>{t.reached ? <StatusBadge tone="good">Reached</StatusBadge> : <span className="muted">{m(t.missingMinor)} to go</span>}</div>
                  <div className="mt-1"><ProgressBar value={Math.min(fund.savingsMinor / t.targetMinor, 1)} tone={t.reached ? 'good' : 'neutral'} label={`${t.months}-month emergency fund`} /></div>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="muted text-sm">There’s no completed month of essential spending to measure yet. Once a month has passed with spending in categories marked essential, your cushion is shown here in months.</p>
        )}
        <p className="muted mt-3 text-[12px]">Essential spending comes from the categories marked <Link to="/categories" className="font-semibold text-accent">Essential</Link>. It’s an estimate from what you recorded, not a recommendation.</p>
      </Card>

      {source && <Card title="Before you buy">
        <MoneyField autoCents label="Price" value={price} onChange={setPrice} currency={cur} />
        <div className="mt-3">
          {sources.length > 1 ? (
            <Field label="Pay with" htmlFor="purchase-account">
              <select className="input min-w-0 max-w-full truncate" id="purchase-account" value={source.account.id} onChange={e => setSelected(e.target.value)}>
                {sources.map(({ account }) => (
                  <option key={account.id} value={account.id}>{account.name}{account.name !== ACCOUNT_TYPES[account.accountType].label && ' · ' + ACCOUNT_TYPES[account.accountType].label}</option>
                ))}
              </select>
            </Field>
          ) : <p className="text-sm">Pay with <strong>{source.account.name}</strong></p>}
          <p className="muted mt-1 text-sm tnum">{source.available === null ? 'Credit limit unknown. Only repayment affordability is checked.' :
            m(source.available) + (source.payFrom === 'card' ? ' estimated credit available' : ' available after pending charges and goal reserves')}</p>
        </div>
        {buy ? (
          <div className="mt-3 border-t border-line pt-3" aria-live="polite">
            <div className="flex items-center justify-between gap-2"><span className="font-semibold">{m(buy.priceMinor)}</span><StatusBadge tone={VERDICT[buy.verdict].tone}>{VERDICT[buy.verdict].text}</StatusBadge></div>
            {source.available !== null && buy.priceMinor > source.available && <p className="text-bad text-sm">{source.account.name} is {m(buy.priceMinor - source.available)} short.</p>}
            {buy.payFrom === 'spendable' && <p className="tnum mt-1 text-[15px]">Safe to spend goes from {m(buy.beforeMinor)} to {buy.afterMinor < 0 ? `−${m(-buy.afterMinor)}` : m(buy.afterMinor)}.</p>}
            {buy.payFrom === 'card' && <p className="tnum mt-1 text-[15px]">Safe to spend today is {m(buy.beforeMinor)} before repayment.</p>}
            {buy.payFrom === 'savings' && buy.monthsBefore !== null && buy.monthsAfter !== null && <p className="tnum mt-1 text-[15px]">Your cushion goes from {buy.monthsBefore.toFixed(1)} to {buy.monthsAfter.toFixed(1)} months.</p>}
            {buy.daysOfPace !== null && buy.payFrom !== 'savings' && <p className="muted text-[14px]">That’s about {buy.daysOfPace} days of your daily pace.</p>}
            {buy.notes.map((n) => <p key={n} className="muted text-[13px]">{n}</p>)}
          </div>
        ) : <p className="muted mt-3 text-[13px]">Enter a price to see how it fits. Nothing is recorded.</p>}
        {buy?.verdict === 'tight' && <p className="muted mt-3 text-[12px]">{buy.payFrom === 'savings' ? 'This would leave less than three months of essential expenses in savings.' : `Less than ${Math.round(TIGHT_SHARE * 100)}% of today’s safe-to-spend would remain after payment.`}</p>}
      </Card>}

      <Card title="Sinking funds">
        {sinking.funds.length ? (
          <>
            <p className="tnum text-[15px]">About {m(sinking.totalPerMonthMinor)} a month across {sinking.funds.length} {sinking.funds.length === 1 ? 'goal' : 'goals'} with a date{sinking.totalStillMinor > 0 ? `; ${m(sinking.totalStillMinor)} still to set aside this month` : '; you’re on plan this month'}.</p>
            <ul className="mt-2 divide-y divide-line">
              {sinking.funds.map((f) => (
                <li key={f.goal.id} className="py-2.5">
                  <div className="flex justify-between gap-2"><span className="font-semibold">{f.goal.name}</span><span className="tnum">{m(f.perMonthMinor)}/mo</span></div>
                  <p className="muted tnum text-[13px]">{m(f.savedMinor)} of {m(f.goal.targetMinor)} · by {fmt.date(f.targetDate)} · {f.stillThisMonthMinor > 0 ? `${m(f.stillThisMonthMinor)} left this month` : 'done this month'}</p>
                </li>
              ))}
            </ul>
          </>
        ) : <p className="muted text-sm">Give a goal a target date and it shows up here with the amount to set aside each month (car repair, insurance, a trip).</p>}
      </Card>

      {buckets.length > 0 && (
        <Card title="Savings buckets">
          <ul className="divide-y divide-line">
            {buckets.map((a) => (
              <li key={a.account.id} className="py-3">
                <div className="tnum flex justify-between gap-2"><Link to={`/accounts/${a.account.id}`} className="font-semibold underline-offset-2 hover:underline">{a.account.name}</Link><span>{m(a.balanceMinor)}</span></div>
                <ul className="tnum mt-1 space-y-0.5 text-[14px]">
                  {a.buckets.map((b) => <li key={b.goal.id} className="flex justify-between gap-2"><span className="muted truncate">{b.goal.name}</span><span>{m(b.savedMinor)}</span></li>)}
                  <li className={`flex justify-between gap-2 border-t border-line pt-0.5 font-semibold ${a.freeMinor < 0 ? 'text-bad' : ''}`}><span>{a.freeMinor < 0 ? 'Set aside more than the account holds' : 'Not set aside'}</span><span>{a.freeMinor < 0 ? `−${m(-a.freeMinor)}` : m(a.freeMinor)}</span></li>
                </ul>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <SipCalculator />

    </>
  );
}
