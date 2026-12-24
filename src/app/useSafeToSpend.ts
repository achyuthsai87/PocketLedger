import { useMemo } from 'react';
import { useLedger } from './ledger';
import { safeToSpend, type SafeToSpend, type SafeToSpendInput } from '@/domain/safeToSpend';
import { readCushions, readPaySchedule } from '@/domain/payday';

/** Everything Safe to spend reads, for the main currency: the books, your plans, your payday and your cushion. */
export function useSafeToSpendInput(): SafeToSpendInput {
  const L = useLedger();
  const { payday: storedPayday, cushions } = L.settings;
  return useMemo(() => ({
    state: L.state, recurring: L.recurring, budgets: L.plans.budgets, goals: L.plans.goals, contributions: L.plans.contributions,
    today: L.today, currency: L.base, prefs: L.prefs, leadDays: L.settings.reminderLeadDays,
    payday: readPaySchedule(storedPayday), cushionMinor: readCushions(cushions)[L.base] ?? 0,
  }), [L.state, L.recurring, L.plans, L.today, L.base, L.prefs, L.settings.reminderLeadDays, storedPayday, cushions]);
}

export function useSafeToSpend(): SafeToSpend {
  const input = useSafeToSpendInput();
  return useMemo(() => safeToSpend(input), [input]);
}
