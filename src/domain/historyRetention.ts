/**
 * How long device-only history is kept: one week, but never fewer than the latest
 * two entries, so a quiet device still shows its last sync or backup. Saved
 * versions from sync conflicts stay 30 days so a wrong choice can still be undone.
 */
export const HISTORY_DAYS = 7;
export const RECOVERY_DAYS = 30;
export const HISTORY_MIN_KEPT = 2;

const DAY_MS = 86_400_000;

export interface Dated { id: string; at: string; keepDays?: number }

/** Ids to delete, given rows in any order. */
export function expiredHistory(rows: Dated[], now: Date, days = HISTORY_DAYS, minKept = HISTORY_MIN_KEPT): string[] {
  const newest = [...rows].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return newest
    .slice(minKept)
    .filter((r) => now.getTime() - Date.parse(r.at) > (r.keepDays ?? days) * DAY_MS)
    .map((r) => r.id);
}
