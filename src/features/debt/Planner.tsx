import { useState } from 'react';
import { ArrowDown, ArrowUp, PartyPopper } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { Card, EmptyState, Field, Page, SectionTitle, Segmented } from '@/components/ui';
import { MoneyField } from '@/components/MoneyField';
import { addMonths } from '@/domain/dates';
import { formatBasisPoints, parseMoneyInput, parsePercentToBasisPoints, toInputString } from '@/domain/money';
import { comparePayoff, parseMinimumRule, MAX_MONTHS, STRATEGY_LABEL, validatePayoffDebt, type PayoffDebt, type PayoffStrategy } from '@/domain/payoff';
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
      <Page title="Debt payoff planner" back="/more">
        <Card><EmptyState icon={<PartyPopper className="size-6" aria-hidden />} title="Nothing to pay off">Cards and loans with a balance owed appear here, so you can see how fast different payments would clear them.</EmptyState></Card>
      </Page>
    );
  }

  const plan = cmp?.plan;
  return (
    <Page title="Debt payoff planner" back="/more">
      <p className="muted px-1 text-[13px]">An estimate, not a promise. It assumes your rates stay the same, interest is charged monthly (APR ÷ 12) and your plan keeps paying the same total as balances fall. Minimums only lets payments fall and stops each payment when that debt clears.</p>

      {currencies.length > 1 && (
        <Field label="Currency" htmlFor="pl-cur">
          <select id="pl-cur" className="input" value={currency} onChange={(e) => { setCurrency(e.target.value); setEdits({}); setOrder([]); }}>
            {currencies.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </Field>
      )}

      <Card title="Your plan">
        <div className="space-y-4">
          <MoneyField label="Extra each month (on top of the minimums)" value={extra} onChange={setExtra} currency={currency} error={parsed.extra === null ? 'Enter an amount like 150.' : undefined} />
          <Segmented label="Strategy" value={strategy} onChange={setStrategy} options={[{ value: 'avalanche', label: 'Avalanche' }, { value: 'snowball', label: 'Snowball' }, { value: 'custom', label: 'My order' }]} />
          <p className="muted text-[13px]">{STRATEGY_LABEL[strategy]}. {strategy === 'avalanche' ? 'Usually costs the least interest.' : strategy === 'snowball' ? 'Clears debts fastest, which can help you keep going.' : 'Extra money goes to the first debt below until it’s gone.'}</p>
          {strategy === 'custom' && (
            <ol className="divide-y divide-line rounded-2xl border border-line" aria-label="Payoff order">
              {ordered.map((id, i) => (
                <li key={id} className="flex items-center justify-between px-3 py-2">
                  <span>{i + 1}. {name(id)}</span>
                  <span className="flex">
                    <button type="button" className="btn btn-ghost" aria-label={`Move ${name(id)} up`} disabled={i === 0} onClick={() => move(id, -1)}><ArrowUp className="size-4" aria-hidden /></button>
                    <button type="button" className="btn btn-ghost" aria-label={`Move ${name(id)} down`} disabled={i === ordered.length - 1} onClick={() => move(id, 1)}><ArrowDown className="size-4" aria-hidden /></button>
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </Card>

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
            <div className="relative z-[1]">
              <p id="payoff-hero" className="text-[13px] font-semibold text-hero-muted">Debt-free in</p>
              <p className="hero-amount tnum">{plan.monthsToFree} month{plan.monthsToFree === 1 ? '' : 's'}</p>
              <p className="mt-1 text-[14px] text-hero-muted">around {fmt.date(plan.debtFreeDate as string, 'month')}</p>
              <div className="mt-4 rounded-[16px] bg-white/10 px-4 py-1">
                <HeroStat label="Interest you’d pay" value={fmt.money(plan.totalInterestMinor, currency)} />
                <HeroStat label="Monthly payment" value={fmt.money(plan.months[0]?.paidMinor ?? 0, currency)} />
                {cmp.interestSavedMinor !== null && ((parsed.extra ?? 0) > 0 || cmp.monthsSaved !== 0 || cmp.interestSavedMinor !== 0) && <HeroStat good label="Interest saved vs minimums only" value={fmt.money(cmp.interestSavedMinor, currency)} sub={`${cmp.monthsSaved} month${cmp.monthsSaved === 1 ? '' : 's'} sooner`} />}
                {cmp.minimumsOnly.monthsToFree === null && <HeroStat label="Minimums only" value="Over 50 years or unpaid" />}
              </div>
            </div>
          </section>
          <SectionTitle title="Order debts are cleared" />
          <div className="card px-4 py-2">
            <ol className="divide-y divide-line">
              {plan.payoffs.map((p, i) => (
                <li key={p.debtId} className="flex min-h-14 items-center gap-3 py-2 text-[15px]">
                  <span className="grid size-8 flex-none place-items-center rounded-full bg-accent-t text-[14px] font-bold text-accent" aria-hidden>{i + 1}</span>
                  <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{name(p.debtId)}</span><span className="muted block text-[13px]">Cleared {fmt.date(p.date, 'month')} · month {p.month}</span></span>
                </li>
              ))}
            </ol>
            <button type="button" className="btn btn-ghost -ml-2 mt-1" aria-expanded={showMonths} onClick={() => setShowMonths((v) => !v)}>{showMonths ? 'Hide' : 'Show'} month by month</button>
            {showMonths && (
              <div className="overflow-x-auto pb-2">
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
        </>
      ))}
      <Card title="Debts to include">
        <ul className="divide-y divide-line">
          {rows.map((r) => (
            <li key={r.id} className="space-y-2 py-3">
              <label className="flex items-center justify-between gap-3">
                <span className="min-w-0"><span className="block truncate font-semibold">{r.name}</span><span className="muted tnum text-[13px]">Owed {fmt.money(-(L.balances.get(r.id) ?? 0), currency)}</span></span>
                <input type="checkbox" className="size-5" checked={r.included} onChange={(e) => setRow(r.id, { included: e.target.checked })} aria-label={`Include ${r.name}`} />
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
      <p className="muted px-1 text-[12px]">Rates shown as typed ({rows.filter((r) => r.included && r.apr).map((r) => `${r.name} ${formatBasisPoints(parsePercentToBasisPoints(r.apr) ?? 0)}`).join(', ') || 'none yet'}).</p>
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
