import { useState } from 'react';
import { useFmt, useLedger } from '@/app/ledger';
import { Card, Field } from '@/components/ui';
import { MoneyField } from '@/components/MoneyField';
import { parseMoneyInput } from '@/domain/money';
import { MAX_RETURN_PCT, MAX_YEARS, MIN_RETURN_PCT, monthlyNeeded, sipProjection } from '@/domain/sip';

/** Try a monthly amount, a number of years and a return you choose. A what-if only: nothing is saved. */
export function SipCalculator() {
  const L = useLedger();
  const fmt = useFmt();
  const cur = L.base;
  const m = (n: number) => fmt.money(n, cur);
  const [monthly, setMonthly] = useState('');
  const [current, setCurrent] = useState('');
  const [target, setTarget] = useState('');
  const [years, setYears] = useState('10');
  const [ret, setRet] = useState('7');
  const mo = parseMoneyInput(monthly, cur), cu = parseMoneyInput(current, cur), tg = parseMoneyInput(target, cur);
  const y = Number(years), rate = Number(ret);
  const okYears = Number.isFinite(y) && y > 0 && y <= MAX_YEARS;
  const okRate = Number.isFinite(rate) && rate >= MIN_RETURN_PCT && rate <= MAX_RETURN_PCT;
  const monthlyMinor = mo.ok ? mo.minor : 0, currentMinor = cu.ok ? cu.minor : 0;
  const p = okYears && okRate && (monthlyMinor > 0 || currentMinor > 0) ? sipProjection({ currentMinor, monthlyMinor, years: y, annualReturnPct: rate }) : null;
  const need = okYears && okRate && tg.ok && tg.minor > 0 ? monthlyNeeded({ targetMinor: tg.minor, currentMinor, years: y, annualReturnPct: rate }) : null;
  return (
    <Card title="SIP calculator">
      <div className="space-y-3">
        <MoneyField label="Invest each month" value={monthly} onChange={setMonthly} currency={cur} />
        <MoneyField label="Already invested (optional)" value={current} onChange={setCurrent} currency={cur} />
        <div className="grid grid-cols-2 gap-3">
          <Field label="Years" htmlFor="sip-years" error={okYears ? undefined : `Between 1 and ${MAX_YEARS}.`}><input id="sip-years" className="input" inputMode="decimal" value={years} onChange={(e) => setYears(e.target.value)} /></Field>
          <Field label="Yearly return, %" htmlFor="sip-ret" error={okRate ? undefined : `Between ${MIN_RETURN_PCT} and ${MAX_RETURN_PCT}.`}><input id="sip-ret" className="input" inputMode="decimal" value={ret} onChange={(e) => setRet(e.target.value)} /></Field>
        </div>
        <MoneyField label="A target to reach (optional)" value={target} onChange={setTarget} currency={cur} />
      </div>
      <div className="tnum mt-3 border-t border-line pt-3" aria-live="polite">
        {p ? (
          <>
            <p className="text-[15px]">You’d put in {m(p.investedMinor)} over {p.months} months.</p>
            <p className="text-[15px]">At {rate}% a year it could grow to <strong>{m(p.projectedMinor)}</strong> ({p.gainMinor < 0 ? `−${m(-p.gainMinor)}` : `+${m(p.gainMinor)}`}).</p>
          </>
        ) : <p className="muted text-sm">Enter a monthly amount to see what it could add up to.</p>}
        {need !== null && <p className="mt-1 text-[15px]">{need === 0 ? 'What you already have would reach the target at that rate.' : `To reach the target you’d invest about ${m(need)} a month.`}</p>}
      </div>
      <p className="muted mt-3 text-[12px]">You choose the return. Real returns vary year to year and can be negative, so treat this as a what-if, not a forecast. Nothing is saved or recorded.</p>
    </Card>
  );
}
