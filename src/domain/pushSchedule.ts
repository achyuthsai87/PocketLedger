import { addDays, todayIn } from './dates';
import { openingReminders } from './reminders';

// Resolve 09:00 on each local calendar date separately, including DST changes.
function morning(date: string, zone: string) {
  const target = Date.parse(date + 'T09:00:00Z');
  const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  let time = target;
  for (let i = 0; i < 2; i++) {
    const p = Object.fromEntries(fmt.formatToParts(time).map(v => [v.type, v.value]));
    time += target - Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`);
  }
  return time;
}

export function pushTimes(input: Parameters<typeof openingReminders>[0], zone: string, now = Date.now()) {
  const today = todayIn(zone, new Date(now));
  const reminders = openingReminders({ ...input, today, leadDays: input.leadDays + 7 });
  const dates = new Set<string>();
  for (const r of reminders) {
    if (r.tone === 'review') continue;
    if (r.dueDate >= today) dates.add(r.dueDate);
    if (input.leadDays && r.daysUntil > 0) dates.add(addDays(r.dueDate, -input.leadDays));
  }
  return [...dates].filter(d => d >= today && d < addDays(today, 7))
    .map(d => morning(d, zone)).filter(t => t > now + 5000).sort((a, b) => a - b);
}
