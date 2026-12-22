import { addDays, todayIn } from './dates';
import { openingReminders } from './reminders';

/** Days of alerts sent at once, so they keep coming for about five weeks without opening the app. */
export const HORIZON_DAYS = 35;
/** The worker keeps at most this many alerts; the earliest are sent. */
export const MAX_ALERTS = 250;
/** The single-phone worker of 0.54.18 takes at most 7 alerts within the next 7 days. */
export const OLD_WORKER_MAX = 7;
export const OLD_WORKER_DAYS = 7;
/** Reminder alerts on warning and due days, and the "add today's transactions" checks each evening, as [hour, minute]. */
export const PAYMENT_TIMES = [[9, 0], [10, 0], [20, 0]] as const;
export const NIGHTLY_TIMES = [[19, 0], [21, 0], [21, 30], [21, 50]] as const;

// Resolve the time on each local calendar date separately, including DST changes.
function at(date: string, zone: string, [hour, minute]: readonly [number, number]) {
  const target = Date.parse(`${date}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00Z`);
  const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  let time = target;
  for (let i = 0; i < 2; i++) {
    const p = Object.fromEntries(fmt.formatToParts(time).map(v => [v.type, v.value]));
    time += target - Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`);
  }
  return time;
}

/**
 * Alert times for the next five weeks: 9 AM, 10 AM and 8 PM on reminder warning and due days and, with
 * `nightly`, 7 PM, 9 PM, 9:30 PM and 9:50 PM each day to add that day's transactions. Tonight's are left out once
 * anything was recorded today, so the phone (which sends this list whenever it changes) cancels them.
 */
export function pushPlan(input: Parameters<typeof openingReminders>[0], zone: string, now = Date.now(), opts: { morning?: boolean; nightly?: boolean } = {}) {
  const today = todayIn(zone, new Date(now));
  const reminders = openingReminders({ ...input, today, leadDays: input.leadDays + HORIZON_DAYS });
  const inRange = (d: string) => d >= today && d < addDays(today, HORIZON_DAYS);
  const times = new Set<number>();
  for (const r of reminders) {
    if (r.tone === 'review') continue;
    for (const d of [r.dueDate, ...(input.leadDays && r.daysUntil > 0 ? [addDays(r.dueDate, -input.leadDays)] : [])]) {
      if (inRange(d)) for (const t of PAYMENT_TIMES) times.add(at(d, zone, t));
    }
  }
  const payments = [...times].sort((a, b) => a - b);
  // Keep this slot separate from the 9 and 10 AM payment alerts (pushes have no payload).
  if (opts.morning) {
    for (let i = 0; i < HORIZON_DAYS; i++) times.add(at(addDays(today, i), zone, [9, 30]));
  }
  if (opts.nightly) {
    const addedToday = input.state.entries.some(e => !e.deletedAt && todayIn(zone, new Date(e.createdAt)) === today);
    for (let i = addedToday ? 1 : 0; i < HORIZON_DAYS; i++) for (const t of NIGHTLY_TIMES) times.add(at(addDays(today, i), zone, t));
  }
  // Opening the app replaces the server queue. Keep any due alert in place
  // through three five-minute delivery attempts, including the cutoff before it.
  const pending = [...times].find(time => time <= now + 5000 && time + 16 * 60_000 > now);
  const future = [...times].filter(t => t > now + 5000).sort((a, b) => a - b).slice(0, MAX_ALERTS);
  return {
    times: future,
    nextPayment: payments.find(time => future.includes(time)),
    refreshAfter: pending === undefined ? undefined : pending + 16 * 60_000,
  };
}

export function pushTimes(...args: Parameters<typeof pushPlan>) {
  return pushPlan(...args).times;
}
