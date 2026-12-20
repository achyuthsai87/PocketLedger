import { addDays, todayIn } from './dates';
import { openingReminders } from './reminders';

/** The worker keeps at most this many alerts; the earliest are sent. A worker deployed before 0.54.18 takes 7. */
export const MAX_ALERTS = 40;
export const OLD_WORKER_MAX = 7;
/** Reminder alerts on warning and due days, and the "add today's transactions" checks each evening, as [hour, minute]. */
export const PAYMENT_TIMES = [[9, 0], [10, 0], [20, 0]] as const;
export const NIGHTLY_TIMES = [[21, 0], [21, 30], [21, 50]] as const;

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
 * Alert times for the next week: 9 AM, 10 AM and 8 PM on reminder warning and due days and, with
 * `nightly`, 9 PM, 9:30 PM and 9:50 PM each day to add that day's transactions. Tonight's are left out once
 * anything was recorded today, so the phone (which sends this list whenever it changes) cancels them.
 */
export function pushTimes(input: Parameters<typeof openingReminders>[0], zone: string, now = Date.now(), opts: { nightly?: boolean } = {}) {
  const today = todayIn(zone, new Date(now));
  const reminders = openingReminders({ ...input, today, leadDays: input.leadDays + 7 });
  const week = (d: string) => d >= today && d < addDays(today, 7);
  const times = new Set<number>();
  for (const r of reminders) {
    if (r.tone === 'review') continue;
    for (const d of [r.dueDate, ...(input.leadDays && r.daysUntil > 0 ? [addDays(r.dueDate, -input.leadDays)] : [])]) {
      if (week(d)) for (const t of PAYMENT_TIMES) times.add(at(d, zone, t));
    }
  }
  if (opts.nightly) {
    const addedToday = input.state.entries.some(e => !e.deletedAt && todayIn(zone, new Date(e.createdAt)) === today);
    for (let i = addedToday ? 1 : 0; i < 7; i++) for (const t of NIGHTLY_TIMES) times.add(at(addDays(today, i), zone, t));
  }
  return [...times].filter(t => t > now + 5000).sort((a, b) => a - b).slice(0, MAX_ALERTS);
}
