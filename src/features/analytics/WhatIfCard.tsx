import { useMemo, useState } from 'react';
import { useFmt, useLedger } from '@/app/ledger';
import { Card, Field } from '@/components/ui';
import { MoneyField } from '@/components/MoneyField';
import { parseMoneyInput } from '@/domain/money';
import { baseline, whatIf } from '@/domain/whatIf';
import { goalSaved } from '@/domain/goals';

const HORIZONS = [3, 6, 12, 24];

/** Try a change and see what it would add up to. Nothing is saved or recorded. */
export function WhatIfCard({ currency }: { currency: string }) {
  const L = useLedger();
  const fmt = useFmt();
  const m = (n: number) => fmt.money(n, currency);
  const base = useMemo(() => baseline(L.state, currency, L.today, L.prefs), [L.state, currency, L.today, L.prefs]);
  const [cuts, setCuts] = useState<Record<string, number>>({});
  const [income, setIncome] = useState('');
  const [target, setTarget] = useState('');
  const [months, setMonths] = useState(12);
  const [startMode, setStartMode] = useState<'none' | 'manual' | string>('none'); // 'none', 'manual', or a goal id
  const [startText, setStartText] = useState('');
  const goals = L.plans.goals.filter((g) => !g.isArchived && g.currencyCode === currency);
  if (base.months === 0) return null;
  const top = base.categories.slice(0, 5);
  const decrease = /^[-−]/.test(income.trim());
  const inc = parseMoneyInput(income.trim().replace(/^[-−]/, ''), currency, L.settings.locale);
  const invalidIncome = !!income.trim() && !inc.ok;
  const tgt = parseMoneyInput(target, currency);
  const startGoal = goals.find((g) => g.id === startMode);
  const startManual = parseMoneyInput(startText, currency);
  const startingMinor = startGoal ? goalSaved(startGoal.id, L.plans.contributions, L.today) : startMode === 'manual' && startManual.ok ? Math.max(startManual.minor, 0) : 0;
  const startLabel = startGoal ? `${m(startingMinor)} already saved toward “${startGoal.name}” (from your recorded contributions)` : startMode === 'manual' && startManual.ok && startingMinor > 0 ? `${m(startingMinor)} you entered (not from your records)` : null;
  const r = whatIf({
    baseline: base, cuts: Object.entries(cuts).map(([categoryId, percent]) => ({ categoryId, percent })),
    incomeChangeMinor: inc.ok ? (decrease ? -inc.minor : inc.minor) : 0, months, targetMinor: tgt.ok ? tgt.minor : null, startingMinor,
  });
  const name = (id: string) => L.categoriesById.get(id)?.name ?? 'Category';
  return (
    <Card>
      <details>
      <summary className="h2 cursor-pointer py-2">What if…</summary>
      <p className="muted text-sm">Monthly average across {base.months} completed {base.months === 1 ? 'month' : 'months'} with records · {m(base.incomeMinor)} in, {m(base.spendingMinor)} out, {base.keptMinor < 0 ? `−${m(-base.keptMinor)}` : m(base.keptMinor)} kept a month.</p>
      <div className="mt-3 space-y-3">
        {top.map((c) => (
          <label key={c.categoryId} className="block">
            <span className="tnum flex justify-between text-[15px]"><span>Spend {cuts[c.categoryId] ?? 0}% less on {name(c.categoryId)}</span><span className="muted">{m(c.amountMinor)}/mo</span></span>
            <input type="range" min={0} max={100} step={5} value={cuts[c.categoryId] ?? 0} onChange={(e) => setCuts((p) => ({ ...p, [c.categoryId]: Number(e.target.value) }))} className="mt-1 w-full" aria-label={`Spend less on ${name(c.categoryId)}, percent`} />
          </label>
        ))}
        <MoneyField signed label="Change in monthly income (use − for less)" value={income} error={invalidIncome ? 'Enter an amount such as 100 or −100.' : undefined} onChange={setIncome} currency={currency} />
        <MoneyField label="A savings goal to reach (optional)" value={target} onChange={setTarget} currency={currency} />
        <Field label="Savings you already have" htmlFor="wi-start" hint="Counts toward the goal above. Only used here; nothing is recorded.">
          <select id="wi-start" className="input" value={startMode} onChange={(e) => setStartMode(e.target.value)}>
            <option value="none">Start from zero</option>
            <option value="manual">An amount I enter</option>
            {goals.map((g) => <option key={g.id} value={g.id}>Saved so far for {g.name}</option>)}
          </select>
        </Field>
        {startMode === 'manual' && <MoneyField label="Amount already saved" value={startText} onChange={setStartText} currency={currency} />}
        <Field label="Look ahead" htmlFor="wi-months">
          <select id="wi-months" className="input" value={months} onChange={(e) => setMonths(Number(e.target.value))}>{HORIZONS.map((h) => <option key={h} value={h}>{h} months</option>)}</select>
        </Field>
      </div>
      {!invalidIncome && <div className="tnum mt-3 border-t border-line pt-3" aria-live="polite">
        <p className="text-[15px]">Kept each month: {m(r.monthlyKeptBeforeMinor)} → <strong>{r.monthlyKeptAfterMinor < 0 ? `−${m(-r.monthlyKeptAfterMinor)}` : m(r.monthlyKeptAfterMinor)}</strong></p>
        {r.extraOverPeriodMinor !== 0 && <p className="text-[15px]">Over {months} months that is {r.extraOverPeriodMinor < 0 ? `${m(-r.extraOverPeriodMinor)} less` : `${m(r.extraOverPeriodMinor)} more`} than at your current pace.</p>}
        {startLabel && <p className="muted text-[13px]">Starting with {startLabel}.</p>}
        {r.monthsToTarget !== null && <p className="text-[15px]">Goal reached in {r.monthsToTarget === 0 ? '0 months' : `${r.monthsToTarget} months`}{r.monthsToTargetBefore === null ? ' (never at today’s pace)' : r.monthsToTargetBefore !== r.monthsToTarget ? ` instead of ${r.monthsToTargetBefore}` : ''}.</p>}
        {r.monthsToTarget === null && tgt.ok && tgt.minor > 0 && <p className="text-[15px]">At this pace the goal isn’t reached.</p>}
      </div>}
      </details>
    </Card>
  );
}
