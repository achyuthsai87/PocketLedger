import { captureScrollPosition } from './scrollMemory';
import { clearDraft } from './draft';
import { useSyncExternalStore, type Dispatch, type SetStateAction } from 'react';

const storageKey = 'pl-views-v1';
type Value = string | boolean | number;
const values = new Map<string, Value>();
const listeners = new Set<() => void>();
const resets = new Set<() => void>();

// The launch script distinguishes a resumed tab from a new session.
try {
  if (document.documentElement.dataset.launch === 'resume') {
    const saved: unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? '{}');
    if (saved && typeof saved === 'object') {
      for (const [key, value] of Object.entries(saved)) {
        if (typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number') values.set(key, value);
      }
    }
  } else {
    sessionStorage.removeItem(storageKey);
  }
} catch { /* A restricted or damaged session starts with defaults. */ }

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function onSessionReset(fn: () => void) {
  resets.add(fn);
  return () => { resets.delete(fn); };
}

export function clearSessionState() {
  clearDraft();
  values.clear();
  for (const key of [storageKey, 'pl-place']) {
    try { sessionStorage.removeItem(key); } catch { /* Memory was still cleared. */ }
  }
  resets.forEach(fn => fn());
  listeners.forEach(fn => fn());
}

function persist() {
  try { sessionStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(values))); }
  catch { /* Keep working in memory when storage is unavailable. */ }
}

export function rememberPositions(positions: [string, number][]) {
  if (!positions.length) return;
  for (const [key, y] of positions) values.set('scroll:' + key, y);
  persist();
}

export function rememberView(key: string, value: Value) {
  if (key === 'budget.tab' || key === 'analytics.view') captureScrollPosition();
  values.set(key, value);
  persist();
  listeners.forEach(fn => fn());
}

export function savedOffset(key: string) {
  const value = values.get('scroll:' + key);
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0;
}

/** The shell and the screen read the same selection before restoring scroll. */
export function useSessionState<T extends Value>(key: string, initial: T, allowed?: readonly T[]): [T, Dispatch<SetStateAction<T>>] {
  const read = () => {
    const value = values.get(key);
    return typeof value === typeof initial && (!allowed || allowed.includes(value as T)) ? value as T : initial;
  };
  const value = useSyncExternalStore(subscribe, read);
  return [value, next => rememberView(key, typeof next === 'function' ? next(read()) : next)];
}

export const useBudgetTab = () => useSessionState<'budgets' | 'goals' | 'plan'>('budget.tab', 'budgets', ['budgets', 'goals', 'plan']);
export const useAnalyticsView = () => useSessionState<'overview' | 'insights' | 'spending' | 'worth' | 'trends'>('analytics.view', 'overview', ['overview', 'insights', 'spending', 'worth', 'trends']);
