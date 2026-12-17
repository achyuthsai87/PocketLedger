import { useSyncExternalStore } from 'react';
import type { ISODate } from '@/domain/dates';

/**
 * Which reminders were closed or read today, on this device only. It never enters backups or sync, and a new
 * day starts empty, so an unresolved payment comes back the next time the app opens.
 */
const KEY = 'pl-reminders-seen';
type Seen = { day: ISODate; ids: string[] } | null;
const listeners = new Set<() => void>();
let cache: { raw: string | null; value: Seen } = { raw: undefined as unknown as null, value: null };

export function readSeen(): Seen {
  let raw: string | null = null;
  try { raw = localStorage.getItem(KEY); } catch { /* storage blocked: nothing is remembered */ }
  if (raw === cache.raw) return cache.value;
  let value: Seen;
  try {
    const v = JSON.parse(raw ?? 'null') as Seen;
    value = v && typeof v.day === 'string' && Array.isArray(v.ids) ? v : null;
  } catch { value = null; }
  cache = { raw, value };
  return value;
}

export function markSeen(day: ISODate, ids: readonly string[]) {
  if (!ids.length) return;
  const seen = readSeen();
  const previous = seen?.day === day ? seen.ids : [];
  try { localStorage.setItem(KEY, JSON.stringify({ day, ids: [...new Set([...previous, ...ids])] })); } catch { /* the alert just shows again next time */ }
  listeners.forEach((l) => l());
}

export function useSeen(): Seen {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, readSeen, () => null);
}
