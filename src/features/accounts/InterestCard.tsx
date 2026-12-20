import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useFmt, useLedger } from '@/app/ledger';
import { Card } from '@/components/ui';
import { MoneyField } from '@/components/MoneyField';
import { cardOverview } from '@/domain/cardOverview';
import { monthlyInterest, parseMinimumRule, projectedMinimum } from '@/domain/payoff';
import { MinimumFields } from '../debt/MinimumFields';
import { paymentScenarios } from '@/domain/interest';
import { currencyExponent, parseMoneyInput, formatBasisPoints, toInputString } from '@/domain/money';
import type { Account } from '@/domain/types';

/**
 * Interest on one card or loan: what the app ESTIMATES next to what was
 * ACTUALLY charged, and what different monthly payments would do. Estimates
 * only; the issuer's own calculation (daily balances, grace period, fees,
 * payment timing) will differ.
 */
export function InterestCard({ account }: { account: Account }) {
  const L = useLedger();
  const fmt = useFmt();
  const cur = account.currencyCode;
  const bal = L.balances.get(account.id) ?? 0;
  const o = useMemo(() => cardOverview(account, L.state, bal, L.today, L.settings.reminderLeadDays), [account, L.state, bal, L.today, L.settings.reminderLeadDays]);
  const [custom, setCustom] = useState('');
  const owed = o.owedMinor;
  // Starts from the card's saved rule, if it has one; changes here are for this estimate only.
  const [draft, setDraft] = useState(() => account.debt?.minimumRateBp && account.debt.minimumPaymentMinor ? { rate: String(account.debt.minimumRateBp / 100), floor: toInputString(account.debt.minimumPaymentMinor, cur) } : { rate: '', floor: '' });
  const rule = useMemo(() => parseMinimumRule(draft.rate, draft.floor, cur, L.settings.locale), [draft, cur, L.settings.locale]);
  const min = rule ? Math.min(owed + monthlyInterest(owed, o.aprBp ?? 0), projectedMinimum(owed, rule.floor, rule.rateBp)) : o.monthlyComparisonMinor ?? 0;
  const customParsed = custom.trim() ? parseMoneyInput(custom, cur, L.settings.locale) : null;
  const steps = useMemo(() => {
    if (rule === null || o.aprBp === null || owed <= 0 || min <= 0) return [];
    const major = 10 ** currencyExponent(cur);
    const unit = Math.max(Math.round(owed / 20 / major) * major, major);
    const list = [min, min + unit, min + 2 * unit, min + 4 * unit];
    if (customParsed?.ok && customParsed.minor > 0) list.push(customParsed.minor);
    const payments = [...new Set(list)].sort((a, b) => a - b);
    return paymentScenarios(owed, o.aprBp, min, payments, L.today, rule);
  }, [o.aprBp, owed, min, customParsed, L.today, rule, cur]);
  const m = (n: number) => fmt.money(n, cur);

  if (owed <= 0) return null;
  return (
    <Card title="Interest">
      {o.aprBp === null ? (
        <p className="muted text-sm">Add this account’s interest rate (APR) to see an estimate. Use Edit on this page.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-x-3 gap-y-4">
            <div>
              <p className="muted text-[13px]">{o.inGrace ? 'If you carry it, per month' : 'Estimated per month'}</p>
              <p className="tnum text-lg font-semibold">{m(o.estimate?.monthlyMinor ?? 0)}</p>
              <p className="muted text-xs">Estimate · {formatBasisPoints(o.aprBp, L.settings.locale)} on {m(owed)}</p>
            </div>
            <div>
              <p className="muted text-[13px]">About per day</p>
              <p className="tnum text-lg font-semibold">{m(o.estimate?.dailyMinor ?? 0)}</p>
              <p className="muted text-xs">Estimate</p>
            </div>
            {o.lastStatementInterestMinor !== null && (
              <div className="col-span-2 border-t border-line pt-3">
                <p className="muted text-[13px]">Actually charged on your last statement</p>
                <p className="tnum text-lg font-semibold">{m(o.lastStatementInterestMinor)}</p>
                <p className="muted text-xs">From the statement you recorded, not an estimate</p>
              </div>
            )}
          </div>
          {o.inGrace && <p className="mt-3 text-[15px]">You paid your last bill in full on time, so new purchases usually aren’t charged interest. Keep paying each bill in full by its due date and it usually stays that way. Cash advances, balance transfers and promotional rates follow their own rules, so check your statement.</p>}
          {!o.inGrace && o.statementBalanceMinor !== null && o.statementBalanceMinor !== owed && (
            <p className="muted mt-3 text-[13px]">Your statement balance ({m(o.statementBalanceMinor)}) differs from what you owe now ({m(owed)}). The estimate uses what you owe now. Many cards charge no interest when the full statement balance is paid by the due date.</p>
          )}

          {account.accountType === 'credit_card' && <MinimumFields id={account.id} currency={cur} value={draft} onChange={setDraft} />}
          {rule === null ? <p role="alert" className="text-sm text-bad">Enter a percentage above 0 and up to 100 and a positive payment floor.</p> : min > 0 ? (
            <div className="mt-4 border-t border-line pt-3">
              <h3 className="label">Monthly payment comparison</h3>
              <p className="muted text-[13px]">{rule ? 'The minimum row shows the first payment and recalculates it each month. Other rows use fixed payments.' : <>This estimate holds the {account.debt?.minimumPaymentMinor == null ? 'last statement' : 'usual'} minimum fixed. Your actual minimum can change each month.</>}</p>
              <div className="overflow-x-auto">
                <table className="tnum w-full text-left text-[15px]">
                  <caption className="sr-only">Estimated payoff for different monthly payments</caption>
                  <thead><tr className="muted text-[13px]"><th scope="col" className="py-1 pr-2 font-medium">Payment</th><th scope="col" className="pr-2 font-medium">Paid off</th><th scope="col" className="pr-2 font-medium">Interest</th><th scope="col" className="font-medium">Saved</th></tr></thead>
                  <tbody>
                    {steps.map((s) => (
                      <tr key={s.isMinimum ? 'minimum' : s.paymentMinor} className="border-t border-line align-top">
                        <th scope="row" className="py-1.5 pr-2 font-normal">{m(s.paymentMinor)}{s.isMinimum && <span className="muted block text-[12px]">minimum</span>}{s.belowMinimum && <span className="block text-[12px] text-warn">below minimum</span>}</th>
                        <td className="pr-2">{s.months === null ? 'Over 50 yr or unpaid' : `${s.months} mo`}{s.payoffDate && <span className="muted block text-[12px]">{fmt.date(s.payoffDate, 'month')}</span>}</td>
                        <td className="pr-2">{s.totalInterestMinor === null ? '—' : m(s.totalInterestMinor)}</td>
                        <td>{s.savedVsMinimumMinor === null ? '—' : s.isMinimum ? '—' : m(s.savedVsMinimumMinor)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-3 max-w-[14rem]"><MoneyField label="Try another monthly payment" value={custom} onChange={setCustom} currency={cur} id={`try-${account.id}`} error={customParsed && !customParsed.ok ? 'Enter an amount like 150.' : undefined} /></div>
              {steps.some((s) => s.months === null) && <p className="muted mt-2 text-[13px]">A balance may remain after 50 years if payments are small or do not cover interest.</p>}
            </div>
          ) : (
            <p className="muted mt-3 text-sm">Add a minimum payment to compare payment amounts.</p>
          )}
          <p className="muted mt-3 text-[12px]">Estimates assume the rate stays the same, interest is charged monthly (APR ÷ 12) and no new purchases. They are not your issuer’s figures. Nothing here changes your records. Compare cards in the <Link className="underline" to="/planner">payoff planner</Link>.</p>
        </>
      )}
      {o.missing.length > 0 && <p className="muted mt-2 text-[12px]">Not entered yet: {o.missing.join(', ')}.</p>}
    </Card>
  );
}
