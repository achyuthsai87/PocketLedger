import { useMemo } from 'react';
import { Link } from 'react-router';
import { useFmt, useLedger } from '@/app/ledger';
import { Card, StatusBadge } from '@/components/ui';
import { safeToSpend } from '@/domain/safeToSpend';
import { diffDays } from '@/domain/dates';

/** How much is free after everything already planned, with the working shown. */
export function SafeToSpendCard() {
  const L = useLedger();
  const fmt = useFmt();
  const r = useMemo(() => safeToSpend({
    state: L.state, recurring: L.recurring, budgets: L.plans.budgets, goals: L.plans.goals, contributions: L.plans.contributions,
    today: L.today, currency: L.base, prefs: L.prefs, leadDays: L.settings.reminderLeadDays,
  }), [L.state, L.recurring, L.plans, L.today, L.base, L.prefs, L.settings.reminderLeadDays]);
  if (r.status === 'none') return null;
  const m = (n: number) => fmt.money(n, r.currency);
  const short = r.status === 'short';
  const coming = r.commitments.slice(0, 5);
  return (
    <Card title="Safe to spend" action={short ? <StatusBadge tone="bad">Short</StatusBadge> : undefined}>
      <p className={`tnum text-[34px] font-bold leading-tight tracking-tight ${short ? 'text-bad' : ''}`}>{short ? `−${m(r.shortfallMinor)}` : m(r.restOfMonthMinor)}</p>
      <p className="muted text-sm">
        {short
          ? `Planned payments before ${fmt.date(r.period.end, 'short')} are more than the money you have in checking and cash.`
          : `Left until ${fmt.date(r.period.end, 'short')}, after what’s already planned. About ${m(r.perDayMinor)} a day for ${r.daysLeft} ${r.daysLeft === 1 ? 'day' : 'days'}.`}
      </p>

      {!short && r.discretionaryBudgetMinor > 0 && (
        <p className="muted mt-2 text-[13px]">
          Your budgets for extras have {m(r.discretionaryBudgetMinor)} left. That isn’t held back, so you can spend it; if you also want to keep to those budgets, {r.cautiousRestMinor > 0 ? `plan on ${m(r.cautiousRestMinor)}` : 'you’d have nothing left'}.
        </p>
      )}

      {coming.length > 0 && (
        <div className="mt-3 border-t border-line pt-3">
          <p className="muted mb-1 text-[13px]">Coming up</p>
          <ul className="divide-y divide-line">
            {coming.map((c, i) => (
              <li key={`${c.label}-${c.date}-${i}`} className="flex min-h-11 items-center justify-between gap-3 py-1.5 text-[15px]">
                <span className="min-w-0">
                  <span className="block truncate">{c.label}</span>
                  <span className={`block text-[13px] ${c.overdue ? 'text-bad' : 'muted'}`}>
                    {c.overdue ? `Overdue since ${fmt.date(c.date, 'short')}` : diffDays(r.asOf, c.date) === 0 ? 'Today' : fmt.date(c.date, 'weekday')}{c.estimated ? ' · estimated' : ''}
                  </span>
                </span>
                <span className="tnum font-semibold">{c.amountMinor === null ? '—' : m(c.amountMinor)}</span>
              </li>
            ))}
          </ul>
          {r.commitments.length > coming.length && <p className="muted mt-1 text-[13px]">and {r.commitments.length - coming.length} more this month</p>}
        </div>
      )}

      <details className="mt-3 text-[14px]">
        <summary className="muted min-h-10 cursor-pointer py-2">How this was worked out</summary>
        <dl className="tnum space-y-1.5">
          <div className="flex justify-between gap-3"><dt>Checking and cash</dt><dd>{m(r.spendableMinor)}</dd></div>
          {r.lines.map((l) => (
            <div key={l.key}>
              <div className="flex justify-between gap-3"><dt>− {l.label}</dt><dd>{m(l.amountMinor)}</dd></div>
              {l.items.length > 0 && (
                <ul className="muted ml-3 text-[13px]">
                  {l.items.slice(0, 6).map((it, i) => <li key={i} className="flex justify-between gap-3"><span className="truncate">{it.label}{it.date ? ` · ${fmt.date(it.date, 'short')}` : ''}</span><span>{it.amountMinor === null ? 'amount unknown' : m(it.amountMinor)}</span></li>)}
                  {l.items.length > 6 && <li>and {l.items.length - 6} more</li>}
                </ul>
              )}
            </div>
          ))}
          <div className="flex justify-between gap-3 border-t border-line pt-1.5 font-semibold"><dt>= Safe to spend</dt><dd>{short ? `−${m(r.shortfallMinor)}` : m(r.restOfMonthMinor)}</dd></div>
          {r.discretionaryBudgetMinor > 0 && <div className="muted flex justify-between gap-3 text-[13px]"><dt>Left in budgets for extras (not held back)</dt><dd>{m(r.discretionaryBudgetMinor)}</dd></div>}
        </dl>
        <ul className="muted mt-3 list-disc space-y-1 pl-5 text-[13px]">
          <li>Each obligation is subtracted once. Transfers between your own accounts are not spending, and a card is only counted when it is paid.</li>
          {r.limitations.map((t) => <li key={t}>{t}</li>)}
        </ul>
        <p className="muted mt-2 text-[13px]">This is an estimate from what you’ve recorded. <Link to="/budget" className="underline">Budgets</Link> and <Link to="/recurring" className="underline">recurring bills</Link> make it more accurate.</p>
      </details>
    </Card>
  );
}
