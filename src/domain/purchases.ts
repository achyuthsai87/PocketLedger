import type { ISODate } from './dates';
import { isCounted, linesByEntry } from './journal';
import { shownName } from './merchants';
import type { LedgerState } from './types';

// Charge matching needs the original amount. Rolling spending uses the net
// on the purchase date. Reports separately recognize refunds on their own dates.
export interface Charge { entryId: string; date: ISODate; amountMinor: number; netMinor: number; merchant: string }

/** Counted expense entries in one currency, with the merchant they were paid to. */
export function expenseCharges(state: Pick<LedgerState, 'categories' | 'entries' | 'postings'>, currency: string, asOf: ISODate): Charge[] {
  const cats = new Set(state.categories.filter((c) => c.type === 'expense').map((c) => c.id));
  const lines = linesByEntry(state.postings);
  const refunds = new Map<string, number>();
  for (const e of state.entries) {
    if (!e.refundOfId || e.kind !== 'refund' || !isCounted(e) || e.date > asOf) continue;
    for (const l of lines.get(e.id) ?? []) {
      if (l.ledgerKind !== 'category' || l.currencyCode !== currency || !cats.has(l.ledgerId) || l.amountMinor >= 0) continue;
      refunds.set(e.refundOfId, (refunds.get(e.refundOfId) ?? 0) - l.amountMinor);
    }
  }
  const out: Charge[] = [];
  for (const e of state.entries) {
    if (e.kind !== 'expense' || !isCounted(e) || e.date > asOf) continue;
    let amount = 0;
    for (const l of lines.get(e.id) ?? []) if (l.ledgerKind === 'category' && l.currencyCode === currency && cats.has(l.ledgerId) && l.amountMinor > 0) amount += l.amountMinor;
    if (amount > 0) out.push({ entryId: e.id, date: e.date, amountMinor: amount, netMinor: Math.max(0, amount - (refunds.get(e.id) ?? 0)), merchant: shownName(e) });
  }
  return out;
}

export interface MerchantSummary { count: number; totalMinor: number; averageMinor: number }

/**
 * Counted purchases at one merchant between two dates, in one currency.
 * Totals are net of refunds; the average is rounded to the nearest minor unit.
 */
export function merchantSummary(
  state: Pick<LedgerState, 'categories' | 'entries' | 'postings'>, merchant: string, currency: string, from: ISODate, to: ISODate,
): MerchantSummary | null {
  const key = merchant.trim().toLocaleLowerCase();
  if (!key) return null;
  const hits = expenseCharges(state, currency, to).filter((c) => c.date >= from && c.merchant.toLocaleLowerCase() === key);
  if (!hits.length) return null;
  const totalMinor = hits.reduce((s, c) => s + c.netMinor, 0);
  return { count: hits.length, totalMinor, averageMinor: Math.round(totalMinor / hits.length) };
}
