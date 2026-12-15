import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useFmt, useLedger } from '@/app/ledger';
import { Card, ProgressBar, Segmented, StatusBadge } from '@/components/ui';
import { MoneyField } from '@/components/MoneyField';
import { parseMoneyInput } from '@/domain/money';
import { beforeYouBuy, emergencyFund, paymentCalendar, savingsBuckets, sinkingFunds, TIGHT_SHARE, type PayFrom } from '@/domain/planning';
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
  const [payFrom, setPayFrom] = useState<PayFrom>('spendable');
  const parsed = parseMoneyInput(price, cur);
  const buy = parsed.ok && parsed.minor > 0 ? beforeYouBuy(input, parsed.minor, payFrom, fund) : null;

  return (
    <>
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
        <p className="muted mt-3 text-[12px]">Essential spending comes from the categories marked <Link to="/categories" className="underline">Essential</Link>. It’s an estimate from what you recorded, not a recommendation.</p>
      </Card>

      <Card title="Before you buy">
        <MoneyField label="Price" value={price} onChange={setPrice} currency={cur} />
        <div className="mt-3"><Segmented<PayFrom> label="Pay with" value={payFrom} onChange={setPayFrom} options={[{ value: 'spendable', label: 'Checking or cash' }, { value: 'card', label: 'Card' }, { value: 'savings', label: 'Savings' }]} /></div>
        {buy ? (
          <div className="mt-3 border-t border-line pt-3" aria-live="polite">
            <div className="flex items-center justify-between gap-2"><span className="font-semibold">{m(buy.priceMinor)}</span><StatusBadge tone={VERDICT[buy.verdict].tone}>{VERDICT[buy.verdict].text}</StatusBadge></div>
            {buy.payFrom === 'spendable' && <p className="tnum mt-1 text-[15px]">Safe to spend goes from {m(buy.beforeMinor)} to {buy.afterMinor < 0 ? `−${m(-buy.afterMinor)}` : m(buy.afterMinor)}.</p>}
            {buy.payFrom === 'card' && <p className="tnum mt-1 text-[15px]">Safe to spend today is {m(buy.beforeMinor)}; the card payment will need to come out of it.</p>}
            {buy.payFrom === 'savings' && buy.monthsBefore !== null && buy.monthsAfter !== null && <p className="tnum mt-1 text-[15px]">Your cushion goes from {buy.monthsBefore.toFixed(1)} to {buy.monthsAfter.toFixed(1)} months.</p>}
            {buy.daysOfPace !== null && buy.payFrom !== 'savings' && <p className="muted text-[14px]">That’s about {buy.daysOfPace} days of your daily pace.</p>}
            {buy.notes.map((n) => <p key={n} className="muted text-[13px]">{n}</p>)}
          </div>
        ) : <p className="muted mt-3 text-[13px]">Enter a price to see how it fits. Nothing is recorded.</p>}
        <p className="muted mt-3 text-[12px]">“Tight” means less than {Math.round(TIGHT_SHARE * 100)}% of today’s safe-to-spend would remain.</p>
      </Card>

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

      <Card title="Next 30 days">
        {calendar.days.length ? (
          <>
            <p className="tnum text-[15px]">{m(calendar.outMinor)} going out{calendar.inMinor > 0 ? `, ${m(calendar.inMinor)} expected in` : ''}{calendar.unknownCount ? `; ${calendar.unknownCount} without a known amount` : ''}.</p>
            <ul className="mt-2 divide-y divide-line">
              {calendar.days.map((d) => (
                <li key={d.date} className="py-2">
                  <p className="muted text-[13px]">{fmt.date(d.date, 'weekday')}</p>
                  <ul>
                    {d.items.map((it, i) => (
                      <li key={`${it.label}-${i}`} className="tnum flex min-h-9 items-center justify-between gap-3 text-[15px]">
                        <span className="min-w-0 truncate">{it.label}{it.overdue ? <span className="ml-1 text-bad text-[12px]">overdue</span> : null}{it.estimated ? <span className="muted ml-1 text-[12px]">estimated</span> : null}</span>
                        <span className={it.direction === 'in' ? 'text-good' : ''}>{it.amountMinor === null ? '—' : `${it.direction === 'in' ? '+' : ''}${m(it.amountMinor)}`}</span>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </>
        ) : <p className="muted text-sm">Nothing is due in the next 30 days.</p>}
        <p className="muted mt-2 text-[12px]">Bills and transfers come from your <Link to="/recurring" className="underline">recurring list</Link>. Card and loan payments are only worked out to the end of this month.</p>
      </Card>
    </>
  );
}
