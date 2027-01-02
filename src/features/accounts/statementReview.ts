import { addDays, addMonths } from '@/domain/dates';
import type { Account } from '@/domain/types';

export const eligible = (a: Account) => !a.isArchived && ['checking','savings','credit_card'].includes(a.accountType);

export function period(a: Account, today: string) {
  const first = today.slice(0,7) + '-01';
  const day = a.debt?.statementCloseDay;
  const close = day ? addMonths(first, 0, day) : first;
  const end = day ? (close < today ? close : addMonths(first,-1,day)) : addDays(first,-1);
  return { start: day ? addDays(addMonths(end,-1,day),1) : addMonths(first,-1), end };
}

export function reviewKey(a: Account) { return 'pl.statement.' + a.id; }
export function lastReview(a: Account) {
  try { return localStorage.getItem(reviewKey(a)) ?? ''; } catch { return ''; }
}
export function needsReview(a: Account, today: string) {
  if (!eligible(a) || a.isSample) return false;
  const { end } = period(a,today);
  return a.openingDate <= end && lastReview(a) < end;
}
