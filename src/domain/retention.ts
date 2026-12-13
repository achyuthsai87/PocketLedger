/**
 * Which dated backups to keep: the latest 30 daily backups, plus the
 * newest backup of each of the last 12 weeks (Monday to Sunday) and of
 * each of the last 12 calendar months. The newest backup and today's are
 * always kept. Everything else may be removed, but only after a new
 * backup has been uploaded and verified (the caller's job).
 */

export interface RetentionPolicy {
  daily: number;
  weekly: number;
  monthly: number;
}
export const DEFAULT_RETENTION: RetentionPolicy = { daily: 30, weekly: 12, monthly: 12 };

export interface RetentionPlan {
  keep: string[];
  remove: string[];
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function epochDay(d: string): number {
  const m = DATE_RE.exec(d);
  if (!m) return NaN;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000;
}
/** Weeks start on Monday: 1970-01-05 (a Monday) begins week 1. */
const weekOf = (d: string) => Math.floor((epochDay(d) + 3) / 7);
const monthOf = (d: string) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)) - 1;

export function planRetention(dates: readonly string[], today: string, policy: RetentionPolicy = DEFAULT_RETENTION): RetentionPlan {
  const valid = [...new Set(dates.filter((d) => DATE_RE.test(d) && Number.isFinite(epochDay(d))))].sort().reverse();
  const keep = new Set<string>(valid.slice(0, policy.daily));
  if (valid[0]) keep.add(valid[0]);
  if (valid.includes(today)) keep.add(today);
  for (const d of valid) if (d > today) keep.add(d); // dated in the future (clock change): never removed
  const newestIn = (bucket: (d: string) => number, from: number, to: number) => {
    const seen = new Set<number>();
    for (const d of valid) {
      const b = bucket(d);
      if (b >= from && b <= to && !seen.has(b)) {
        seen.add(b);
        keep.add(d);
      }
    }
  };
  const w = weekOf(today), m = monthOf(today);
  newestIn(weekOf, w - policy.weekly + 1, w);
  newestIn(monthOf, m - policy.monthly + 1, m);
  return { keep: valid.filter((d) => keep.has(d)), remove: valid.filter((d) => !keep.has(d)) };
}
