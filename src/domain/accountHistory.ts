import { addDays, diffDays } from './dates';
import { isCounted } from './journal';
import { addMinor } from './money';
import type { LedgerState } from './types';

/** Closing balances sampled over at most 365 intervals, including both endpoints. */
export function accountHistory(state: LedgerState, id: string, start: string, end: string, liability: boolean) {
  const days = diffDays(start, end);
  if (days < 0) return [];
  const entries = new Map(state.entries.filter((e) => isCounted(e) && e.date <= end).map((e) => [e.id, e.date]));
  // Carry the opening balance and every earlier posting into the first closing balance.
  const steps = Math.min(days, 365);
  const deltas = Array<number>(steps + 1).fill(0);
  for (const line of state.postings) {
    if (line.ledgerKind !== 'account' || line.ledgerId !== id) continue;
    const date = entries.get(line.entryId);
    if (!date) continue;
    const index = date <= start ? 0 : Math.ceil((diffDays(start, date) * steps) / days);
    deltas[index] = addMinor(deltas[index] ?? 0, line.amountMinor);
  }
  let balance = 0;
  let first = 0;
  return deltas.map((v, i) => {
    balance = addMinor(balance, v);
    const value = liability ? -balance : balance;
    if (i === 0) first = value;
    return {
      date: addDays(start, Math.floor((i * days) / (steps || 1))),
      value,
      change: addMinor(value, -first),
    };
  });
}
