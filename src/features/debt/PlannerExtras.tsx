import { useMemo, useState } from 'react';
import { useFmt, useLedger } from '@/app/ledger';
import { Card } from '@/components/ui';
import { MoneyField } from '@/components/MoneyField';
import { currencyExponent, parseMoneyInput } from '@/domain/money';
import { compareStrategies, extraPaymentOutcomes, focusOutcomes, type PayoffDebt, type PayoffResult } from '@/domain/payoff';

/**
 * Extra comparisons beside the planner: this month's split, what extra
 * payments change, avalanche against snowball, and paying one card first.
 * All estimates from the same figures as the plan; nothing is saved or paid.
 */
export function PlannerExtras({ debts, extraMinor, currency, plan }: { debts: readonly PayoffDebt[]; extraMinor: number; currency: string; plan: PayoffResult }) {
  const L = useLedger();
  const fmt = useFmt();
  const [custom, setCustom] = useState('');
  const m = (n: number) => fmt.money(n, currency);
  const name = (id: string) => debts.find((d) => d.id === id)?.name ?? 'Debt';
  const customParsed = custom.trim() ? parseMoneyInput(custom, currency, L.settings.locale) : null;
  const base = useMemo(() => ({ debts, start: L.today }), [debts, L.today]);
  const unit = useMemo(() => 50 * 10 ** currencyExponent(currency), [currency]); // 50 in the currency's own units
  const extras = useMemo(() => [unit, unit * 2, unit * 4, ...(customParsed?.ok && customParsed.minor > 0 ? [customParsed.minor] : [])], [unit, customParsed]);
  const outcomes = useMemo(() => extraPaymentOutcomes({ ...base, strategy: 'avalanche' }, extras), [base, extras]);
  const cmp = useMemo(() => compareStrategies({ ...base, extraMinor }), [base, extraMinor]);
  const focus = useMemo(() => (debts.length > 1 ? focusOutcomes({ ...base, extraMinor }) : []), [base, extraMinor, debts.length]);
  const first = plan.months[0];

  return (
    <>
      {first && (
        <Card title="This month’s payments">
          <ul className="divide-y divide-line">
            {first.lines.map((l) => (
              <li key={l.debtId} className="row py-2 text-[15px]"><span>{name(l.debtId)}</span><span className="tnum font-semibold">{m(l.paymentMinor)}</span></li>
            ))}
          </ul>
          <p className="muted mt-2 text-[13px]">Every minimum is paid first; the extra goes to the first debt in the plan. Total {m(first.paidMinor)}. Nothing is paid for you. Make these payments yourself.</p>
        </Card>
      )}

      <Card title="What if you pay a little more?">
        <div className="overflow-x-auto">
          <table className="tnum w-full text-left text-[14px]">
            <caption className="sr-only">Estimated effect of extra monthly payments</caption>
            <thead><tr className="muted text-[13px]"><th scope="col" className="py-1 pr-2 font-medium">Extra a month</th><th scope="col" className="pr-2 font-medium">Debt-free</th><th scope="col" className="pr-2 font-medium">Interest</th><th scope="col" className="font-medium">Saved</th></tr></thead>
            <tbody>
              {outcomes.map((o) => (
                <tr key={o.extraMinor} className="border-t border-line align-top">
                  <th scope="row" className="py-1.5 pr-2 font-normal">{o.extraMinor === 0 ? 'None (minimums)' : `+${m(o.extraMinor)}`}</th>
                  <td className="pr-2">{o.monthsToFree === null ? 'Over 50 yr or unpaid' : `${o.monthsToFree} mo`}{o.debtFreeDate && <span className="muted block text-[12px]">{fmt.date(o.debtFreeDate, 'month')}</span>}</td>
                  <td className="pr-2">{o.totalInterestMinor === null ? '—' : m(o.totalInterestMinor)}</td>
                  <td>{o.interestSavedMinor === null ? (o.monthsToFree !== null ? 'Now clears' : '—') : o.extraMinor === 0 ? '—' : `${m(o.interestSavedMinor)}${o.monthsSaved ? ` · ${o.monthsSaved} mo sooner` : ''}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 max-w-[14rem]"><MoneyField label="Try another extra amount" value={custom} onChange={setCustom} currency={currency} id="try-extra" error={customParsed && !customParsed.ok ? 'Enter an amount like 150.' : undefined} /></div>
        <p className="muted mt-2 text-[12px]">Uses the avalanche order. Compared with paying only the minimums.</p>
      </Card>

      {debts.length > 1 && (
        <Card title="Avalanche or snowball?">
          {cmp.avalanche.monthsToFree === null || cmp.snowball.monthsToFree === null ? (
            <p className="muted text-sm">At least one strategy doesn’t clear these debts with the current payment, so they can’t be compared yet.</p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 text-[15px]">
                <div><p className="font-semibold">Avalanche</p><p className="tnum">{m(cmp.avalanche.totalInterestMinor)} interest</p><p className="muted tnum text-[13px]">{cmp.avalanche.monthsToFree} months · first debt cleared in month {cmp.firstClearedMonth.avalanche}</p></div>
                <div><p className="font-semibold">Snowball</p><p className="tnum">{m(cmp.snowball.totalInterestMinor)} interest</p><p className="muted tnum text-[13px]">{cmp.snowball.monthsToFree} months · first debt cleared in month {cmp.firstClearedMonth.snowball}</p></div>
              </div>
              <p className="mt-3 text-[15px]">
                {(cmp.interestDifferenceMinor ?? 0) === 0
                  ? 'Both orders cost the same here.'
                  : `Avalanche costs ${m(cmp.interestDifferenceMinor as number)} less interest${cmp.monthsDifference ? ` and finishes ${cmp.monthsDifference} ${cmp.monthsDifference === 1 ? 'month' : 'months'} sooner` : ''}. Snowball clears a debt in month ${cmp.firstClearedMonth.snowball} instead of ${cmp.firstClearedMonth.avalanche}.`}
              </p>
            </>
          )}
        </Card>
      )}

      {focus.length > 0 && (
        <Card title="If one card goes first">
          <ul className="divide-y divide-line">
            {focus.map((f) => (
              <li key={f.debtId} className="py-2 text-[15px]">
                <p className="font-medium">{name(f.debtId)} first</p>
                <p className="muted tnum text-[13px]">{f.clearedMonth === null ? 'Not cleared in 50 years' : `Cleared in month ${f.clearedMonth}`} · {f.totalInterestMinor === null ? 'whole plan never clears' : `${m(f.totalInterestMinor)} total interest, debt-free in ${f.monthsToFree} months`}</p>
              </li>
            ))}
          </ul>
          <p className="muted mt-2 text-[12px]">Same monthly total; only the order of the extra changes. Pick “My order” above to follow one.</p>
        </Card>
      )}
    </>
  );
}
