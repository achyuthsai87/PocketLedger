import { isSupportedCurrency } from './money';
import type { CurrencyTracking, LedgerState, PlanState, Settings } from './types';

export function validTracking(t: CurrencyTracking | undefined): t is CurrencyTracking {
  if (!t || !Array.isArray(t.currencies)) return false;
  const codes = new Set(t.currencies);
  return codes.size === t.currencies.length && codes.has(t.active) && t.currencies.every(isSupportedCurrency)
    && (t.mode === 'single' ? codes.size === 1 : (t.mode === 'together' || t.mode === 'separate') && codes.size >= 2);
}

/** Keep the synced base and its payday intact when switching the local view. */
export function viewSettings(s: Settings): Settings {
  if (!validTracking(s.tracking)) {
    const { tracking: _tracking, ...legacy } = s;
    return legacy;
  }
  const baseCurrency = s.tracking.active;
  if (baseCurrency === s.baseCurrency) return s;
  const { payday: _payday, ...rest } = s;
  const payday = s.otherPaydays?.[baseCurrency];
  return { ...rest, baseCurrency, ...(payday !== undefined ? { payday } : {}) };
}

/** Read-only projection. Never split the postings of a historical transfer. */
export function trackedState(state: LedgerState, tracking: CurrencyTracking): LedgerState {
  const accounts = state.accounts.filter(a => tracking.currencies.includes(a.currencyCode));
  if (accounts.length === state.accounts.length) return state;
  const ids = new Set(accounts.map(a => a.id));
  const entries = new Set(state.postings.filter(p => p.ledgerKind === 'account' && ids.has(p.ledgerId)).map(p => p.entryId));
  return {
    accounts, categories: state.categories,
    entries: state.entries.filter(e => entries.has(e.id)),
    postings: state.postings.filter(p => entries.has(p.entryId)),
    statements: state.statements.filter(s => ids.has(s.accountId)),
  };
}

export function trackedPlans(plans: PlanState, tracking: CurrencyTracking): PlanState {
  const currencies = tracking.mode === 'separate' ? [tracking.active] : tracking.currencies;
  const goals = plans.goals.filter(g => currencies.includes(g.currencyCode));
  const ids = new Set(goals.map(g => g.id));
  return { goals, budgets: plans.budgets.filter(b => currencies.includes(b.currencyCode)),
    contributions: plans.contributions.filter(c => ids.has(c.goalId)) };
}
