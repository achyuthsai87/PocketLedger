import { dueOccurrences, upcomingOccurrences } from './recurring';
import { upcomingPayments, paymentRequired, recentEstimateReview } from './debt';
import { diffDays, type ISODate } from './dates';
import type { LedgerState, RecurringRule } from './types';

/**
 * What to tell the person when the app opens: payments and bills that are late,
 * due today, or due within their "due soon" warning. Nothing here records or
 * changes anything; it only reads. The app can't send notifications while it is
 * closed, so this is shown when it is opened.
 */

export type ReminderTone = 'overdue' | 'today' | 'soon' | 'review';

export interface OpeningReminder {
  /** Stable for the same payment and due date, so a dismissed one stays dismissed. */
  id: string;
  tone: ReminderTone;
  title: string;
  /** Plain sentence with the date; the amount is added by the caller, which knows the currency format. */
  dueDate: ISODate;
  amountMinor: number | null;
  currency: string;
  /** 'estimate' when the amount or date is a guess from the usual due day. */
  estimated: boolean;
  /** Days until due; negative when late. */
  daysUntil: number;
  /** What the reminder is about, so the alert can offer the matching action. */
  source: { kind: 'payment'; accountId: string; statementId?: string } | { kind: 'review'; accountId: string } | { kind: 'bill'; ruleId: string };
}

/**
 * The attention ladder. Late, due today and estimates to check are money that must move: they float over Home once a
 * day and stay in Notifications until resolved. Due soon is a heads-up, shown inline and in Notifications only.
 */
export function needsAction(r: OpeningReminder): boolean {
  return r.tone !== 'soon';
}

type Input = {
  state: Pick<LedgerState, 'accounts' | 'entries' | 'postings' | 'statements'>;
  recurring: readonly RecurringRule[];
  today: ISODate;
  leadDays: number;
};

const toneOf = (days: number): ReminderTone => (days < 0 ? 'overdue' : days === 0 ? 'today' : 'soon');

export function openingReminders({ state, recurring, today, leadDays }: Input): OpeningReminder[] {
  const accounts = new Map(state.accounts.map((a) => [a.id, a]));
  const out: OpeningReminder[] = [];

  for (const p of upcomingPayments(state, today, leadDays, leadDays)) {
    const days = diffDays(today, p.dueDate);
    if (days > leadDays || !paymentRequired(p)) continue;
    const name = accounts.get(p.accountId)?.name ?? 'Account';
    const what = p.label === 'installment' ? 'payment' : 'minimum payment';
    out.push({ id: `pay:${p.statementId ?? p.accountId}:${p.dueDate}:${p.label}`, tone: toneOf(days), title: `${name} ${what}`, dueDate: p.dueDate, amountMinor: p.amountMinor, currency: p.currency, estimated: p.source === 'estimate', daysUntil: days, source: { kind: 'payment', accountId: p.accountId, statementId: p.statementId } });
  }

  for (const card of state.accounts) {
    const review = recentEstimateReview(card, state, today, leadDays);
    if (!review) continue;
    out.push({ id: `review:${card.id}:${review.dueDate}`, tone: 'review', title: `${card.name} minimum payment`,
      ...review, currency: card.currencyCode, estimated: true, daysUntil: diffDays(today, review.dueDate), source: { kind: 'review', accountId: card.id } });
  }

  const rules = recurring.filter((r) => r.kind === 'expense');
  for (const o of dueOccurrences(rules, today)) {
    out.push(recurringItem(o.rule, o.date, o.daysUntil, accounts));
  }
  for (const o of upcomingOccurrences(rules, today, leadDays)) {
    out.push(recurringItem(o.rule, o.date, o.daysUntil, accounts));
  }

  // Late first (the longest-late at the top), then today, then the soonest.
  return out.sort((a, b) => Number(a.tone === 'review') - Number(b.tone === 'review') || a.daysUntil - b.daysUntil || a.title.localeCompare(b.title));
}

function recurringItem(rule: RecurringRule, date: ISODate, days: number, accounts: Map<string, { currencyCode: string }>): OpeningReminder {
  return { id: `rec:${rule.id}:${date}`, tone: toneOf(days), title: rule.name, dueDate: date, amountMinor: rule.amountMinor, currency: accounts.get(rule.accountId)?.currencyCode ?? 'USD', estimated: false, daysUntil: days, source: { kind: 'bill', ruleId: rule.id } };
}

/** The reminders not yet dismissed today. `seen` is what was dismissed, with the day it was dismissed. */
export function unseenReminders(all: readonly OpeningReminder[], seen: { day: ISODate; ids: readonly string[] } | null, today: ISODate): OpeningReminder[] {
  if (!seen || seen.day !== today) return [...all];
  const done = new Set(seen.ids);
  return all.filter((r) => !done.has(r.id));
}
