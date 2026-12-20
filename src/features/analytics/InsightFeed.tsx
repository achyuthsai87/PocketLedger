import { useMemo, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ChevronRight } from 'lucide-react';
import { useFmt, useLedger } from '@/app/ledger';
import { useUI } from '@/app/ui';
import { StatusBadge } from '@/components/ui';
import { periodContaining } from '@/domain/dates';
import { monthlyBudgetSummary } from '@/domain/healthReport';
import { duplicateKey, spendingLeaks } from '@/domain/leaks';
import { billLikeIds } from '@/domain/billQuestions';
import { useBillSuggestions } from '@/features/recurring/BillSuggestions';
import { useAction } from '@/app/useAction';
import { getDb } from '@/data/db';
import { updateSettings } from '@/data/repo';
import { describeInsight, spendingInsights } from '@/domain/spendingInsights';

type Tone = 'warn' | 'bad' | 'good' | 'accent' | 'neutral';

interface Item {
  key: string;
  tag: string;
  tone: Tone;
  /** Money the pattern affects; the feed is ranked by it. */
  impactMinor: number;
  impactNote?: string;
  /** Rank by impact without showing it, when the amounts don't add up to one figure. */
  hideImpact?: boolean;
  title: string;
  body?: ReactNode;
  evidence?: ReactNode;
  actions?: ReactNode;
}

function InsightCard({ item, currency }: { item: Item; currency: string }) {
  const fmt = useFmt();
  return (
    <section className="card" aria-label={`${item.tag}: ${item.title}`}>
      <div className="flex items-center justify-between gap-3">
        <StatusBadge tone={item.tone}>{item.tag}</StatusBadge>
        {item.impactMinor > 0 && !item.hideImpact && <span className="muted text-[13px]"><strong className="tnum text-ink">{fmt.money(item.impactMinor, currency)}</strong>{item.impactNote ? ` ${item.impactNote}` : ''}</span>}
      </div>
      <h2 className="mt-3 text-[17px] font-semibold leading-snug [overflow-wrap:anywhere]">{item.title}</h2>
      {item.body && <div className="mt-2 text-[15px]">{item.body}</div>}
      {item.evidence && <div className="mt-3">{item.evidence}</div>}
      {item.actions && <div className="mt-4 flex flex-wrap gap-2">{item.actions}</div>}
    </section>
  );
}

const linkAction = 'flex min-h-11 items-center gap-1 text-[15px] font-semibold text-accent';

/** Patterns across months, ranked by how much money they affect, each with the entries that show it. */
export function useInsightItems(currency: string) {
  const L = useLedger();
  const fmt = useFmt();
  const { openSheet } = useUI();
  const action = useAction();
  const m = (n: number) => fmt.money(n, currency);
  const leaks = useMemo(() => spendingLeaks(L.state, currency, L.today, L.prefs, L.settings.notDuplicates), [L.state, currency, L.today, L.prefs, L.settings.notDuplicates]);
  const allSuggestions = useBillSuggestions();
  const suggestions = useMemo(() => allSuggestions.filter((x) => x.currency === currency), [allSuggestions, currency]);
  const billIds = useMemo(() => billLikeIds(L.recurring, allSuggestions), [L.recurring, allSuggestions]);
  const found = useMemo(() => spendingInsights(L.state, L.plans.budgets, L.today, currency, L.prefs, billIds).insights, [L.state, L.plans.budgets, currency, L.today, L.prefs, billIds]);
  const budgets = useMemo(() => monthlyBudgetSummary(L.state, L.plans.budgets, { ...periodContaining('month', L.today, L.prefs), end: L.today }, currency), [L.state, L.plans.budgets, L.today, L.prefs, currency]);
  const name = (id?: string) => (id ? L.categoriesById.get(id)?.name ?? 'Category' : 'Overall');
  const describe = (i: (typeof found)[number]) => describeInsight(i, { money: (n, c) => fmt.money(n, c), categoryName: (id) => name(id) });

  const items: Item[] = [];
  const urgent = budgets?.urgent;
  if (urgent && urgent.amountMinor > 0) {
    const over = urgent.remainingMinor < 0;
    const share = Math.min(1, urgent.spentMinor / urgent.amountMinor);
    items.push({
      key: 'budget', tag: over ? 'Over budget' : 'Budget near its limit', tone: over ? 'bad' : 'warn',
      impactMinor: Math.abs(urgent.remainingMinor),
      title: over ? `${name(urgent.budget.categoryId ?? undefined)} is ${m(-urgent.remainingMinor)} over its budget.` : `${name(urgent.budget.categoryId ?? undefined)} has ${m(urgent.remainingMinor)} left this month.`,
      evidence: (
        <>
          <div className="h-2.5 overflow-hidden rounded-full bg-chip" aria-hidden><div className={`h-full rounded-full ${over ? 'bg-bad' : 'bg-warn'}`} style={{ width: `${share * 100}%` }} /></div>
          <p className="muted mt-1.5 text-[13px]"><strong className="tnum text-ink">{m(urgent.spentMinor)}</strong> spent of {m(urgent.amountMinor)}</p>
        </>
      ),
      actions: <Link to="/budget" className="btn btn-primary">Review budget</Link>,
    });
  }
  if (leaks.interestMinor > 0 || leaks.feesMinor > 0) {
    items.push({
      key: 'interest', tag: 'Charges to review', tone: 'bad', impactMinor: leaks.interestMinor + leaks.feesMinor, impactNote: 'in 3 months',
      title: 'Interest and fees',
      body: <p className="tnum">{[leaks.interestMinor > 0 ? `${m(leaks.interestMinor)} interest` : '', leaks.feesMinor > 0 ? `${m(leaks.feesMinor)} fees` : ''].filter(Boolean).join(' and ')} across this month and the previous two.</p>,
      actions: <Link className={linkAction} to="/debt">Review debt costs<ChevronRight className="size-4" aria-hidden /></Link>,
    });
  }
  for (const d of leaks.duplicates) {
    items.push({
      key: 'dup' + d.secondEntryId, tag: 'Possible double charge', tone: 'warn', impactMinor: d.amountMinor,
      title: `${d.merchant}: ${m(d.amountMinor)} twice.`,
      body: <p className="muted text-[15px]">Same place and amount within a day. If you entered it twice, open one and delete it. Both still count until you do.</p>,
      actions: <>
        {[d.firstEntryId, d.secondEntryId].map((id, index) => (
          <button key={id} type="button" className="btn" onClick={() => openSheet({ kind: 'tx', id })}>{index ? 'Second' : 'First'} · {fmt.date(index ? d.secondDate : d.firstDate, 'short')}</button>
        ))}
        <button type="button" className="btn btn-primary" disabled={action.busy} onClick={() => void action.run(() => updateSettings(getDb(), { notDuplicates: [...(L.settings.notDuplicates ?? []), duplicateKey(d)] }), 'Kept both')}>Both are real</button>
      </>,
    });
  }
  if (suggestions.length > 0) {
    items.push({
      key: 'bills', tag: 'Looks like a bill', tone: 'accent', impactMinor: suggestions.reduce((s, x) => s + x.amountMinor, 0), hideImpact: true,
      title: `${suggestions.length === 1 ? 'One payee is' : `${suggestions.length} payees are`} paid by hand about once a month.`,
      body: <p className="muted text-[15px]">Until you add them to Bills, they count as everyday spending. Answer once in Bills or on Home.</p>,
      evidence: (
        <ul className="divide-y divide-line text-[15px]">
          {suggestions.map((x) => (
            <li key={x.key} className="flex justify-between gap-2 py-2 [overflow-wrap:anywhere]">
              <div>{x.name}<p className="muted text-xs">{x.charges.length} months in a row · Last {fmt.date(x.charges[x.charges.length - 1]!.date, 'short')}</p></div>
              <div className="tnum text-right font-semibold">{m(x.amountMinor)}<p className="muted text-xs font-normal">Last charge</p></div>
            </li>
          ))}
        </ul>
      ),
      actions: <Link className={linkAction} to="/recurring">Answer in Bills<ChevronRight className="size-4" aria-hidden /></Link>,
    });
  }
  for (const [n, i] of found.entries()) {
    if (i.kind === 'small_repeats') {
      items.push({ key: 'rep' + n, tag: 'Habit', tone: 'accent', impactMinor: i.currentMinor, impactNote: 'in 30 days', title: `${i.count} small purchases at ${i.merchant} add up to ${m(i.currentMinor)}.`, body: <p className="muted text-[15px]">{describe(i)}</p> });
    } else if (i.kind === 'large_expense') {
      items.push({
        key: 'big' + n, tag: 'One-off', tone: 'neutral', impactMinor: i.currentMinor, title: describe(i),
        actions: i.entryId && <button type="button" className={linkAction} onClick={() => openSheet({ kind: 'tx', id: i.entryId! })}>View purchase<ChevronRight className="size-4" aria-hidden /></button>,
      });
    } else if (i.kind === 'streak_down') {
      items.push({ key: 'down' + n, tag: 'Trend · 3 months', tone: 'good', impactMinor: Math.max(0, (i.previousMinor ?? 0) - i.currentMinor), title: describe(i) });
    } else if (i.kind === 'over_budget_streak') {
      items.push({
        key: 'streak' + n, tag: 'Over budget 3 months', tone: 'bad', impactMinor: Math.max(0, i.currentMinor - (i.previousMinor ?? 0)), title: describe(i),
        actions: <Link to="/budget" className={linkAction}>Review budget<ChevronRight className="size-4" aria-hidden /></Link>,
      });
    }
  }
  items.sort((a, b) => b.impactMinor - a.impactMinor);
  return items;
}

export function InsightFeed({ items, currency }: { items: Item[]; currency: string }) {
  if (!items.length) return null;
  return (
    <>
      <p className="muted -mb-1 px-1 text-[13px]">Patterns across months, largest amounts first.</p>
      {items.map((item) => <InsightCard key={item.key} item={item} currency={currency} />)}
    </>
  );
}
