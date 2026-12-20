import type { ISODate } from './dates';
import type { Account, PaymentFrequency, RecurringRule } from './types';

/**
 * Subscriptions are recurring bills you have marked as subscriptions. The
 * tracker only reads them. Payments that look like bills but have no rule
 * yet are suggested by billSuggestions (billQuestions.ts).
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
