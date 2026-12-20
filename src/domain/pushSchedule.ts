import { addDays, todayIn } from './dates';
import { openingReminders } from './reminders';

/** The worker keeps at most this many alerts; the earliest are sent. */
export const MAX_ALERTS = 7;
/** Payment alerts go out in the morning; the "add today's transactions" nudge in the evening. */
export const PAYMENT_HOUR = 9;
export const NIGHTLY_HOUR = 21;

// Resolve the hour on each local calendar date separately, including DST changes.
function at(date: string, zone: string, hour: number) {
  const target = Date.parse(`${date}T${String(hour).padStart(2, '0')}:00:00Z`);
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
 * Alert times for the next week: 9 AM on payment warning and due days and, with `nightly`, 9 PM each
 * day to add that day's transactions. Today's 9 PM is left out once anything was recorded today, so
 * the phone (which sends this list whenever it changes) cancels it. Only the earliest seven are kept.
 */
export function pushTimes(input: Parameters<typeof openingReminders>[0], zone: string, now = Date.now(), opts: { nightly?: boolean } = {}) {
  const today = todayIn(zone, new Date(now));
  const reminders = openingReminders({ ...input, today, leadDays: input.leadDays + 7 });
  const week = (d: string) => d >= today && d < addDays(today, 7);
  const times = new Set<number>();
  for (const r of reminders) {
    if (r.tone === 'review') continue;
    for (const d of [r.dueDate, ...(input.leadDays && r.daysUntil > 0 ? [addDays(r.dueDate, -input.leadDays)] : [])]) {
      if (week(d)) times.add(at(d, zone, PAYMENT_HOUR));
    }
  }
  if (opts.nightly) {
    const addedToday = input.state.entries.some(e => !e.deletedAt && todayIn(zone, new Date(e.createdAt)) === today);
    for (let i = addedToday ? 1 : 0; i < 7; i++) times.add(at(addDays(today, i), zone, NIGHTLY_HOUR));
  }
  return [...times].filter(t => t > now + 5000).sort((a, b) => a - b).slice(0, MAX_ALERTS);
}
