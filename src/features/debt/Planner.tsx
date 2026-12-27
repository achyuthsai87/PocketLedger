import { useState } from 'react';
import { ArrowDown, ArrowUp, Info, PartyPopper } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { Card, EmptyState, Field, Page, SectionTitle, Segmented } from '@/components/ui';
import { AmountInput } from '@/components/AmountInput';
import { MoneyField } from '@/components/MoneyField';
import { addMonths } from '@/domain/dates';
import { currencyExponent, formatBasisPoints, parseMoneyInput, parsePercentToBasisPoints, toInputString } from '@/domain/money';
import { comparePayoff, parseMinimumRule, MAX_MONTHS, projectPayoff, validatePayoffDebt, type PayoffDebt, type PayoffStrategy } from '@/domain/payoff';
import { ACCOUNT_TYPES } from '@/domain/types';
import { MinimumFields, type MinimumDraft } from './MinimumFields';
import { PlannerExtras } from './PlannerExtras';

interface Row { id: string; name: string; included: boolean; apr: string; min: string; formula?: MinimumDraft }

/**
 * What-if payoff projections from the balances, rates and minimums you've recorded.
 * Rates and minimums can be changed here to try things out; that never changes the account.
 */
export function Planner() {
  const L = useLedger();
  const fmt = useFmt();
  const currencies = [...new Set(L.state.accounts.filter((a) => ACCOUNT_TYPES[a.accountType].liability && !a.isArchived && (L.balances.get(a.id) ?? 0) < 0).map((a) => a.currencyCode))];
  const [currency, setCurrency] = useState(currencies.includes(L.base) ? L.base : currencies[0] ?? L.base);
  const debts = L.state.accounts.filter((a) => ACCOUNT_TYPES[a.accountType].liability && !a.isArchived && a.currencyCode === currency && (L.balances.get(a.id) ?? 0) < 0).sort((a, b) => a.sortOrder - b.sortOrder);
  const [edits, setEdits] = useState<Record<string, Partial<Row>>>({});
  const [strategy, setStrategy] = useState<PayoffStrategy>('avalanche');
  const [extra, setExtra] = useState('');
  const [order, setOrder] = useState<string[]>([]);
  const [showMonths, setShowMonths] = useState(false);

  const rows: Row[] = debts.map((a) => ({
    id: a.id, name: a.name, included: true,
    apr: a.debt?.aprBp != null ? String(a.debt.aprBp / 100) : '',
    min: a.debt?.minimumPaymentMinor ? toInputString(a.debt.minimumPaymentMinor, currency) : '',
    ...edits[a.id],
  }));
  const setRow = (id: string, patch: Partial<Row>) => setEdits((p) => ({ ...p, [id]: { ...p[id], ...patch } }));

  const parsed = (() => {
    const problems = new Map<string, string>();
    const list: PayoffDebt[] = [];
    for (const r of rows) {
      if (!r.included) continue;
      const apr = r.apr.trim() === '' ? null : parsePercentToBasisPoints(r.apr);
      const min = parseMoneyInput(r.min, currency, L.settings.locale);
      const owed = -(L.balances.get(r.id) ?? 0);
      if (apr === null) { problems.set(r.id, 'Enter this debt’s interest rate (use 0 if none).'); continue; }
      const rule = r.formula && parseMinimumRule(r.formula.rate, r.formula.floor, currency, L.settings.locale);
      if (rule === null) { problems.set(r.id, 'Enter a percentage above 0 and up to 100 and a positive payment floor.'); continue; }
      const floor = rule?.floor ?? (min.ok ? min.minor : null);
      if (floor === null) { problems.set(r.id, 'Enter the minimum monthly payment.'); continue; }
      const debt = { id: r.id, name: r.name, balanceMinor: owed, aprBp: apr, minimumMinor: floor, minimumRateBp: rule?.rateBp };
      const err = validatePayoffDebt(debt);
      if (err) problems.set(r.id, err); else list.push(debt);
    }
    const ex = extra.trim() ? parseMoneyInput(extra, currency, L.settings.locale) : { ok: true as const, minor: 0 };
    return { list, problems, extra: ex.ok ? ex.minor : null };
  })();

  const ready = parsed.problems.size === 0 && parsed.list.length > 0 && parsed.extra !== null;
  const cmp = ready ? comparePayoff({ debts: parsed.list, extraMinor: parsed.extra ?? 0, strategy, order, start: L.today }) : null;
  const ordered = (() => {
    const ids = parsed.list.map((d) => d.id);
    const listed = order.filter((id) => ids.includes(id));
    return [...listed, ...ids.filter((id) => !listed.includes(id))];
  })();
  const move = (id: string, d: -1 | 1) => {
    const cur = [...ordered];
    const i = cur.indexOf(id);
    const j = i + d;
    if (j < 0 || j >= cur.length) return;
    [cur[i], cur[j]] = [cur[j] as string, cur[i] as string];
    setOrder(cur);
  };
  const name = (id: string) => L.accountsById.get(id)?.name ?? 'Debt';

  if (!currencies.length) {
    return (
      <Page title="Payoff planner" back="/more">
        <Card><EmptyState icon={<PartyPopper className="size-6" aria-hidden />} title="Nothing to pay off">Cards and loans with a balance owed appear here, so you can see how fast different payments would clear them.</EmptyState></Card>
      </Page>
    );
  }

  const plan = cmp?.plan;
  const unit = 50 * 10 ** currencyExponent(currency);
  const extraMinor = parsed.extra ?? 0;
  const setExtraMinor = (n: number) => setExtra(n > 0 ? toInputString(Math.max(n, 0), currency) : '');
  const monthName = (d: string) => `${fmt.date(d, 'monthShort')} ${d.slice(0, 4)}`;
  // What each debt gets once the ones before it are gone: the extra first, then the freed-up payments.
  const nextPayment = (i: number) => {
    const before = plan?.payoffs[i - 1];
    const row = before ? plan?.months[before.month]?.lines.find((l) => l.debtId === plan.payoffs[i]?.debtId) : undefined;
    return row?.paymentMinor ?? null;
  };
  const sameOrder = (() => {
    if (!ready || parsed.list.length < 2) return false;
    const by = (st: PayoffStrategy) => projectPayoff({ debts: parsed.list, extraMinor, strategy: st, start: L.today }).payoffs.map((p) => p.debtId).join();
    return by('avalanche') === by('snowball');
  })();
  return (
    <Page title="Payoff planner" back="/more">
      {currencies.length > 1 && (
        <Field label="Currency" htmlFor="pl-cur">
          <select id="pl-cur" className="input" value={currency} onChange={(e) => { setCurrency(e.target.value); setEdits({}); setOrder([]); }}>
            {currencies.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </Field>
      )}

      <Segmented label="Strategy" value={strategy} onChange={setStrategy} options={[{ value: 'avalanche', label: 'Highest rate' }, { value: 'snowball', label: 'Smallest' }, { value: 'custom', label: 'My order' }]} />
      {strategy === 'custom' && (
        <ol className="card divide-y divide-line py-1" aria-label="Payoff order">
          {ordered.map((id, i) => (
            <li key={id} className="flex items-center justify-between py-2">
              <span>{i + 1}. {name(id)}</span>
              <span className="flex">
                <button type="button" className="btn btn-ghost" aria-label={`Move ${name(id)} up`} disabled={i === 0} onClick={() => move(id, -1)}><ArrowUp className="size-4" aria-hidden /></button>
                <button type="button" className="btn btn-ghost" aria-label={`Move ${name(id)} down`} disabled={i === ordered.length - 1} onClick={() => move(id, 1)}><ArrowDown className="size-4" aria-hidden /></button>
              </span>
            </li>
          ))}
        </ol>
      )}

      <div className="card flex flex-col items-center gap-3 py-5">
        <label htmlFor="pl-extra" className="muted text-[15px] font-semibold">Extra each month<span className="sr-only"> (on top of the minimums)</span></label>
        <div className="flex items-center gap-4">
          <button type="button" className="grid size-11 place-items-center rounded-full bg-chip text-[22px] font-semibold active:scale-95 disabled:opacity-40" aria-label="Less" disabled={extraMinor <= 0} onClick={() => setExtraMinor(Math.max(0, extraMinor - unit))}>−</button>
          <AmountInput currency={currency} commit={setExtra} id="pl-extra" className="field-shell rounded-xl tnum w-40 bg-transparent text-center text-[40px] font-extrabold tracking-tight placeholder:text-ink2" inputMode="decimal" placeholder={fmt.money(0, currency, { whole: true })} value={extra} onChange={(e) => setExtra(e.target.value)} aria-invalid={parsed.extra === null} />
          <button type="button" className="grid size-11 place-items-center rounded-full bg-chip text-[22px] font-semibold active:scale-95" aria-label="More" onClick={() => setExtraMinor(extraMinor + unit)}>+</button>
        </div>
        {parsed.extra === null && <p role="alert" className="text-[13px] text-bad">Enter an amount like 150.</p>}
        <div className="flex flex-wrap justify-center gap-2" role="group" aria-label="Quick amounts">
          {[0, unit, unit * 2, unit * 4].map((n) => (
            <button key={n} type="button" className="chip" aria-pressed={extraMinor === n} onClick={() => setExtraMinor(n)}>{extraMinor === n ? '✓ ' : ''}{fmt.money(n, currency, { whole: true })}</button>
          ))}
        </div>
      </div>

      {!ready && <p className="muted px-1 text-sm" role="status">Fill in each included debt’s rate and minimum to see the plan.</p>}

      {plan && cmp && (plan.monthsToFree === null ? (
        <section className="hero short" aria-labelledby="payoff-hero">
          <div className="relative z-[1]">
            <p id="payoff-hero" className="text-[13px] font-semibold text-hero-muted">Estimate</p>
            <p role="alert" className="mt-1 text-[17px] font-semibold">With these payments {plan.stuck.length ? `${plan.stuck.map(name).join(', ')} would never be cleared: the monthly payment doesn’t cover its interest.` : `the debts aren’t cleared within ${MAX_MONTHS / 12} years.`} Raise the extra amount or the minimum.</p>
          </div>
        </section>
      ) : (
        <>
          <section className="hero" aria-labelledby="payoff-hero">
            <div className="relative z-[1] flex flex-col gap-3">
              <div className="flex items-center justify-between gap-3">
                <p id="payoff-hero" className="text-[17px] font-semibold text-hero-muted">Debt-free in</p>
                <span className="hero-chip good">{extraMinor > 0 ? `With ${fmt.money(extraMinor, currency, { whole: true })} extra` : 'No extra'}</span>
              </div>
              <p className="tnum text-[40px] font-bold leading-none tracking-[-0.01em]">{fmt.date(plan.debtFreeDate as string, 'monthShort')}<span className="text-hero-muted">&nbsp;{(plan.debtFreeDate as string).slice(0, 4)}</span></p>
              <p className="text-[17px] leading-snug text-hero-muted">
                <span className="font-semibold text-ink">{plan.monthsToFree} month{plan.monthsToFree === 1 ? '' : 's'}</span>
                {cmp.monthsSaved && cmp.monthsSaved > 0 && cmp.minimumsOnly.debtFreeDate
                  ? <>. <strong className="font-semibold text-ink">{cmp.monthsSaved} month{cmp.monthsSaved === 1 ? '' : 's'} sooner</strong> than {fmt.date(cmp.minimumsOnly.debtFreeDate, 'month')}{cmp.interestSavedMinor ? <>, and <strong className="font-semibold text-ink">{fmt.money(cmp.interestSavedMinor, currency)} less interest</strong> ({fmt.money(plan.totalInterestMinor, currency)} instead of {fmt.money(cmp.minimumsOnly.totalInterestMinor, currency)})</> : null}.</>
                  : <>, paying {fmt.money(plan.totalInterestMinor, currency)} in interest.{cmp.minimumsOnly.monthsToFree === null ? ' Minimums alone would take over 50 years.' : ''}</>}
              </p>
              <div className="tnum mt-1 grid grid-cols-2 gap-2.5">
                <div className="rounded-[16px] bg-chip px-3.5 py-3"><p className="text-[13px] text-hero-muted">Monthly payment</p><p className="mt-0.5 text-[20px] font-bold">{fmt.money(plan.months[0]?.paidMinor ?? 0, currency)}</p></div>
                <div className="rounded-[16px] bg-chip px-3.5 py-3"><p className="text-[13px] text-hero-muted">Interest you’d pay</p><p className="mt-0.5 text-[20px] font-bold">{fmt.money(plan.totalInterestMinor, currency)}</p></div>
              </div>
            </div>
          </section>
          <section className="flex flex-col gap-3">
            <SectionTitle title="Order" />
            <div className="card py-0">
              <ol>
                {plan.payoffs.map((p, i) => {
                  const debt = parsed.list.find((d) => d.id === p.debtId);
                  const then = nextPayment(i);
                  return (
                    <li key={p.debtId} className="flex min-h-[72px] items-center gap-3.5 border-t border-line py-2 first:border-t-0">
                      <span className="grid size-8 flex-none place-items-center rounded-full bg-accent-t text-[15px] font-bold text-ink2" aria-hidden>{i + 1}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block break-words text-[17px] font-semibold">{name(p.debtId)}</span>
                        <span className="muted block text-[13px]">{debt ? formatBasisPoints(debt.aprBp, L.settings.locale) : ''}{i === 0 ? (extraMinor > 0 ? ` · gets the extra ${fmt.money(extraMinor, currency, { whole: true })} first` : ' · cleared first') : then ? ` · then gets ${fmt.money(then, currency)} a month` : ''}</span>
                      </span>
                      <span className="tnum flex-none font-semibold">{monthName(p.date)}</span>
                    </li>
                  );
                })}
              </ol>
              <button type="button" className="btn btn-ghost -ml-2 mb-2" aria-expanded={showMonths} onClick={() => setShowMonths((v) => !v)}>{showMonths ? 'Hide' : 'Show'} month by month</button>
              {showMonths && (
                <div className="overflow-x-auto pb-3">
                  <table className="tnum w-full text-left text-[13px]">
                    <caption className="sr-only">Month by month estimate</caption>
                    <thead><tr className="muted"><th scope="col" className="py-1 pr-2">Month</th><th scope="col" className="pr-2">Paid</th><th scope="col" className="pr-2">Interest</th><th scope="col">Left</th></tr></thead>
                    <tbody>
                      {plan.months.map((m) => (
                        <tr key={m.month} className="border-t border-line"><th scope="row" className="py-1 pr-2 font-normal">{fmt.date(addMonths(L.today, m.month - 1), 'month')}</th><td className="pr-2">{fmt.money(m.paidMinor, currency)}</td><td className="pr-2">{fmt.money(m.interestMinor, currency)}</td><td>{fmt.money(m.balanceMinor, currency)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
          {sameOrder && strategy !== 'custom' && <p className="muted flex items-start gap-3 px-1.5 text-[15px] leading-normal"><Info className="mt-0.5 size-[18px] flex-none" aria-hidden />Both methods pick the same order here: the smallest debt is also the most expensive.</p>}
        </>
      ))}
      <Card title="Rates and minimums">
        <ul className="divide-y divide-line">
          {rows.map((r) => (
            <li key={r.id} className="space-y-2 py-3">
              <label className="flex items-center justify-between gap-3">
                <span className="min-w-0"><span className="block truncate font-semibold">{r.name}</span><span className="muted tnum text-[13px]">Owed {fmt.money(-(L.balances.get(r.id) ?? 0), currency)}</span></span>
                <input type="checkbox" checked={r.included} onChange={(e) => setRow(r.id, { included: e.target.checked })} aria-label={`Include ${r.name}`} />
              </label>
              {r.included && (
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Rate (APR %)" htmlFor={`apr-${r.id}`}><input id={`apr-${r.id}`} className="input tnum" inputMode="decimal" value={r.apr} onChange={(e) => setRow(r.id, { apr: e.target.value })} placeholder="24.99" /></Field>
                  {r.formula && (r.formula.rate || r.formula.floor) ? <p className="muted self-center text-sm">Using the balance rule below</p> : <MoneyField label="Minimum a month" id={`min-${r.id}`} value={r.min} onChange={(v) => setRow(r.id, { min: v })} currency={currency} />}
                </div>
              )}
              {r.included && L.accountsById.get(r.id)?.accountType === 'credit_card' && (
                <MinimumFields id={r.id} currency={currency} value={r.formula ?? { rate: '', floor: '' }} onChange={formula => setRow(r.id, { formula })} />
              )}
              {r.included && parsed.problems.get(r.id) && <p role="alert" className="text-[13px] text-bad">{parsed.problems.get(r.id)}</p>}
            </li>
          ))}
        </ul>
        <p className="muted text-[12px]">Changing a rate or minimum here only tries it out. Your account isn’t changed.</p>
      </Card>

      {plan && plan.monthsToFree !== null && <PlannerExtras debts={parsed.list} extraMinor={parsed.extra ?? 0} currency={currency} plan={plan} />}
      <p className="muted px-1 text-[13px]">An estimate, not a promise. It assumes your rates stay the same, interest is charged monthly (APR ÷ 12) and your plan keeps paying the same total as balances fall. Minimums only lets payments fall and stops each payment when that debt clears.</p>
      <p className="muted px-1 text-[12px]">Rates shown as typed ({rows.filter((r) => r.included && r.apr).map((r) => `${r.name} ${formatBasisPoints(parsePercentToBasisPoints(r.apr) ?? 0)}`).join(', ') || 'none yet'}).</p>
    </Page>
  );
}

