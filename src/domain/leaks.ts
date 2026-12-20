import { throughToday } from './analytics';
import { addDays, diffDays, lastMonths, type ISODate, type PeriodPrefs } from './dates';
import { categoryTotals } from './reports';
import { expenseCharges } from './purchases';
import { subscriptionCandidates, type SubscriptionCandidate } from './subscriptions';
import type { LedgerState, RecurringRule } from './types';

/**
 * Places money may be slipping away, from recorded transactions. These are
 * pointers to check, not verdicts: a "possible duplicate" can be two real
 * purchases.
 */

export interface PossibleDuplicate { merchant: string; amountMinor: number; firstDate: ISODate; secondDate: ISODate; firstEntryId: string; secondEntryId: string }

export interface Leaks {
  currency: string;
  /** Interest and fees charged over the last three months, with the month each fell in. */
  interestMinor: number;
  feesMinor: number;
  months: number;
  duplicates: PossibleDuplicate[];
  subscriptions: SubscriptionCandidate[];
}

const DUPLICATE_WINDOW_DAYS = 60;

/** Names a pair of charges, whichever was recorded first; stored when you say both are real. */
export const duplicateKey = (d: Pick<PossibleDuplicate, 'firstEntryId' | 'secondEntryId'>) => [d.firstEntryId, d.secondEntryId].sort().join('|');

/** Pairs you said are both real (`dismissed`, from Settings.notDuplicates) aren't flagged again. */
export function possibleDuplicates(state: Pick<LedgerState, 'categories' | 'entries' | 'postings'>, currency: string, today: ISODate, dismissed: readonly string[] = []): PossibleDuplicate[] {
  const since = addDays(today, -DUPLICATE_WINDOW_DAYS);
  const by = new Map<string, ReturnType<typeof expenseCharges>>();
  for (const c of expenseCharges(state, currency, today)) {
    if (!c.netMinor) continue;
    const m = c.merchant.trim().toLowerCase();
    if (!m || c.date < since || c.date > today) continue;
    const key = `${m}|${c.amountMinor}`;
    by.set(key, [...(by.get(key) ?? []), c]);
  }
  const out: PossibleDuplicate[] = [];
  const real = new Set(dismissed);
  for (const list of by.values()) {
    const s = [...list].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.entryId.localeCompare(b.entryId)));
    for (let i = 1; i < s.length; i++) {
      const a = s[i - 1]!, b = s[i]!;
      if (diffDays(a.date, b.date) <= 1 && !real.has(duplicateKey({ firstEntryId: a.entryId, secondEntryId: b.entryId }))) out.push({ merchant: b.merchant, amountMinor: b.amountMinor, firstDate: a.date, secondDate: b.date, firstEntryId: a.entryId, secondEntryId: b.entryId });
    }
  }
  return out.sort((x, y) => (x.secondDate < y.secondDate ? 1 : -1));
}

export function spendingLeaks(state: Pick<LedgerState, 'accounts' | 'categories' | 'entries' | 'postings'>, rules: readonly RecurringRule[], currency: string, today: ISODate, prefs: PeriodPrefs, notDuplicates: readonly string[] = []): Leaks {
  const key = (k: string) => state.categories.find((c) => c.systemKey === k)?.id;
  const interestId = key('interest'), feesId = key('fees');
  let interest = 0, fees = 0;
  const periods = lastMonths(3, today, prefs);
  for (const p of periods) for (const r of categoryTotals(state, throughToday(p, today), currency, 'expense')) {
    if (r.categoryId === interestId) interest += r.amountMinor;
    else if (r.categoryId === feesId) fees += r.amountMinor;
  }
  return { currency, interestMinor: interest, feesMinor: fees, months: periods.length, duplicates: possibleDuplicates(state, currency, today, notDuplicates), subscriptions: subscriptionCandidates(state, rules, currency, today) };
}
