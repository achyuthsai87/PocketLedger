import { addDays, diffDays, type ISODate } from './dates';
import { isCounted, linesByEntry } from './journal';
import type { Account, LedgerState, PaymentFrequency, RecurringRule } from './types';

/**
 * Subscriptions are recurring bills you have marked as subscriptions. The
 * tracker only reads them. "Candidates" are charges that repeat like a
 * subscription but have no recurring rule yet; they are suggestions to look
 * at, never recorded for you.
 */

const PER_YEAR: Record<PaymentFrequency, number> = { weekly: 52, biweekly: 26, monthly: 12, quarterly: 4, yearly: 1 };

export interface SubscriptionRow { rule: RecurringRule; yearlyMinor: number; monthlyMinor: number }

export function subscriptionSummary(rules: readonly RecurringRule[], accounts: readonly Account[], currency: string, today: ISODate): { rows: SubscriptionRow[]; monthlyMinor: number; yearlyMinor: number; pausedCount: number } {
  const cur = new Map(accounts.map((a) => [a.id, a.currencyCode]));
  const mine = rules.filter((r) => r.kind === 'expense' && r.isSubscription && cur.get(r.accountId) === currency);
  const rows = mine.filter((r) => !r.isPaused && !(r.endDate && r.endDate < today)).map((rule) => {
    const yearlyMinor = rule.amountMinor * PER_YEAR[rule.frequency];
    return { rule, yearlyMinor, monthlyMinor: Math.round(yearlyMinor / 12) };
  }).sort((a, b) => b.yearlyMinor - a.yearlyMinor || a.rule.name.localeCompare(b.rule.name));
  return { rows, monthlyMinor: rows.reduce((s, r) => s + r.monthlyMinor, 0), yearlyMinor: rows.reduce((s, r) => s + r.yearlyMinor, 0), pausedCount: mine.length - rows.length };
}

export interface SubscriptionCandidate {
  merchant: string;
  /** The usual charge (the middle value of the repeats). */
  amountMinor: number;
  count: number;
  lastDate: ISODate;
  /** Estimated cost per year at that amount, one charge a month. */
  yearlyMinor: number;
}

const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m]! : Math.round((s[m - 1]! + s[m]!) / 2); };

export interface Charge { entryId: string; date: ISODate; amountMinor: number; merchant: string }

/** Counted expense entries in one currency, with the merchant they were paid to. */
export function expenseCharges(state: Pick<LedgerState, 'categories' | 'entries' | 'postings'>, currency: string): Charge[] {
  const cats = new Set(state.categories.filter((c) => c.type === 'expense').map((c) => c.id));
  const lines = linesByEntry(state.postings);
  const out: Charge[] = [];
  for (const e of state.entries) {
    if (e.kind !== 'expense' || !isCounted(e)) continue;
    let amount = 0;
    for (const l of lines.get(e.id) ?? []) if (l.ledgerKind === 'category' && l.currencyCode === currency && cats.has(l.ledgerId) && l.amountMinor > 0) amount += l.amountMinor;
    if (amount > 0) out.push({ entryId: e.id, date: e.date, amountMinor: amount, merchant: (e.merchant ?? '').trim() });
  }
  return out;
}

/** Three or more charges to the same merchant, about a month apart and about the same size, in the last 7 months. */
export function subscriptionCandidates(state: Pick<LedgerState, 'categories' | 'entries' | 'postings'>, rules: readonly RecurringRule[], currency: string, today: ISODate): SubscriptionCandidate[] {
  const known = new Set(rules.flatMap((r) => [norm(r.name), norm(r.merchant)]).filter(Boolean));
  const since = addDays(today, -210);
  const groups = new Map<string, Charge[]>();
  for (const c of expenseCharges(state, currency)) {
    const key = norm(c.merchant);
    if (!key || c.date < since || c.date > today || known.has(key)) continue;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  const out: SubscriptionCandidate[] = [];
  for (const list of groups.values()) {
    if (list.length < 3) continue;
    const sorted = [...list].sort((a, b) => (a.date < b.date ? -1 : 1));
    const mid = median(sorted.map((c) => c.amountMinor));
    if (!sorted.every((c) => Math.abs(c.amountMinor - mid) <= mid * 0.1)) continue;
    const gaps = sorted.slice(1).map((c, i) => diffDays(sorted[i]!.date, c.date));
    if (!gaps.every((g) => g >= 25 && g <= 35)) continue;
    const last = sorted[sorted.length - 1]!;
    out.push({ merchant: last.merchant, amountMinor: mid, count: sorted.length, lastDate: last.date, yearlyMinor: mid * 12 });
  }
  return out.sort((a, b) => b.yearlyMinor - a.yearlyMinor || a.merchant.localeCompare(b.merchant));
}
