import { addMinor } from './money';
import { addDays, addMonths, makeDate, diffDays, inPeriod, shiftPeriod, type ISODate, type Period, type PeriodPrefs } from './dates';
import { entriesById, isCounted } from './journal';
import { categoryTotals, periodSummary } from './reports';
import type { LedgerState } from './types';

type Books = Pick<LedgerState, 'entries' | 'postings' | 'categories' | 'accounts'>;

export function throughToday(period: Period, today: ISODate): Period {
  return period.end > today ? { ...period, end: today } : period;
}

export function calendarQuarter(year:number, quarter:number):Period {
  const start=makeDate(year,3*quarter-2,1);
  return {kind:'custom',start,end:addDays(addMonths(start,3),-1)};
}

export function isCalendarQuarter(p:Period) {
  return p.kind==='custom' && /^\d{4}-(01|04|07|10)-01$/.test(p.start) &&
    p.end===addDays(addMonths(p.start,3),-1);
}

// Compare complete periods as units. During a period compare only elapsed
// days, and withhold the delta when the previous period was too short.
export function comparisonWindow(period: Period, today: ISODate, prefs: PeriodPrefs) {
  const current = throughToday(period, today);
  const prior:Period = isCalendarQuarter(period)
    ? {kind:'custom',start:addMonths(period.start,-3),end:addDays(period.start,-1)}
    : shiftPeriod(period, -1, prefs);
  const partial = today < period.end;
  const days = diffDays(current.start, current.end) + 1;
  const previous = partial ? throughToday(prior, addDays(prior.start, days - 1)) : prior;
  const comparable = days > 0 && (!partial || diffDays(previous.start, previous.end) + 1 === days);
  return { current, previous, comparable, partial, days };
}

export function periodInsights(state: Books, period: Period, today: ISODate, currency: string, prefs: PeriodPrefs) {
  const { current, previous, comparable, partial, days } = comparisonWindow(period, today, prefs);
  const summary = periodSummary(state, current, currency);
  const before = periodSummary(state, previous, currency);
  const activity = (s: typeof summary) => !!(s.income || s.grossSpending || s.refunds);
  const compare = comparable && activity(summary) && activity(before)
    && !(partial && period.kind === 'month' && days < 7);
  const categories = (kind: 'income' | 'expense') => {
    const rows = categoryTotals(state, current, currency, kind);
    const prior = compare ? categoryTotals(state, previous, currency, kind) : [];
    const now = new Map(rows.map(r => [r.categoryId, r.amountMinor]));
    const then = new Map(prior.map(r => [r.categoryId, r.amountMinor]));
    const changes = compare ? [...new Set([...now.keys(), ...then.keys()])].map(id => {
      const amount = now.get(id) ?? 0, old = then.get(id) ?? 0;
      return { id, kind, amount, old, delta: addMinor(amount, -old) };
    }).filter(r => r.delta !== 0) : [];
    return { rows, changes };
  };
  const spending = categories('expense'), income = categories('income');
  const moves = [...spending.changes, ...income.changes].sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  return { current, previous, summary, before: compare ? before : null, moves, spending: spending.rows, income: income.rows };
}

// Use the category portion of a split, and the refund's own reporting date.
export function categoryEvidence(state: Books, period: Period, currency: string, id: string) {
  const entries = entriesById(state.entries);
  const direction = state.categories.find(c => c.id === id)?.type === 'income' ? -1 : 1;
  const amounts = new Map<string, number>();
  for (const line of state.postings) {
    if (line.ledgerKind !== 'category' || line.ledgerId !== id || line.currencyCode !== currency) continue;
    const entry = entries.get(line.entryId);
    if (!entry || !isCounted(entry) || !inPeriod(entry.date, period)) continue;
    amounts.set(entry.id, addMinor(amounts.get(entry.id) ?? 0, direction * line.amountMinor));
  }
  return [...amounts].map(([entryId, amount]) => ({ entry: entries.get(entryId)!, amount }))
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
}
