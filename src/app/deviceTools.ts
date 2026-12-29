import type { SavedReport } from "@/features/analytics/reportFilters";
import { useSyncExternalStore } from 'react';

export type DeviceTools = {
  merchantBadges?: Record<string,string>;
  activityViews?: {name:string; filters:Record<string,string>}[];
  reports?: SavedReport[];
  primary?: string;
  filters?: Record<string, string[]>;
  favorites?: string[];
  cards?: Record<string, { color: string; icon: string; digits?: number; logo?: string }>;
  order?: string[];
  tabs?: string[];
  shortcuts?: string[];
  collapsed?: string[];
  rules?: { merchant: string; account: string; category: string }[];
  automatic?: string[];
  rates?: Record<string, { value: number; date: string; checked?: string }>;
};
const key = 'pl-tools-v1';
function read(): DeviceTools {
  try {
    return JSON.parse(localStorage.getItem(key) || '{}') ?? {};
  } catch {
    return {};
  }
}
let current = read();
const listeners = new Set<() => void>();
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
export const deviceTools = () => current;
export const useTools = () => useSyncExternalStore(subscribe, deviceTools);
export function updateTools(patch: DeviceTools) {
  const next = { ...current, ...patch };
  try {
    localStorage.setItem(key, JSON.stringify(next));
  } catch {
    throw new Error('Unable to save device preferences. Check available storage.');
  }
  current = next;
  listeners.forEach((fn) => fn());
}
export function resetTools() {
  current = {};
  try {
    localStorage.removeItem(key);
  } catch {
    /* Storage blocked */
  }
  listeners.forEach((fn) => fn());
}
