import { alerts, type AlertKind } from './alertProtocol';
import { addDays, todayIn } from './dates';
import { formatMoney } from './money';
import { savingsAlerts, type SavingsData } from './savingsAlerts';
import { openingReminders } from './reminders';

/** Days of alerts sent at once, so they keep coming for about five weeks without opening the app. */
export const HORIZON_DAYS = 35;
/** The worker keeps at most this many alerts; the earliest are sent. */
export const MAX_ALERTS = 250;
/** The single-phone worker of 0.54.18 takes at most 7 alerts within the next 7 days. */
export const OLD_WORKER_MAX = 7;
export const OLD_WORKER_DAYS = 7;
/** Reminder alerts on warning and due days, and the "add today's transactions" checks each evening, as [hour, minute]. */
export const NIGHTLY_TIMES = [alerts.EVENING_REVIEW.at] as const;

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
 * Alert times for the next five weeks: 9 AM on reminder warning and due days and, with
 * `nightly`, 7 PM every day to review transactions, even after logging entries.
 */
export function pushPlan(input: Parameters<typeof openingReminders>[0], zone: string, now = Date.now(), opts: { morning?: boolean; nightly?: boolean; locale?: string; savings?: SavingsData } = {}) {
  const today = todayIn(zone, new Date(now));
  const reminders = openingReminders({ ...input, today, leadDays: input.leadDays + HORIZON_DAYS });
  const inRange = (d: string) => d >= today && d < addDays(today, HORIZON_DAYS);
  const slots = new Map<number, AlertKind>();
  const add = (time: number, kind: AlertKind) => {
    if (!slots.has(time) || kind === 'PAYMENT_DUE') slots.set(time, kind);
  };
  // Local only. The scheduler receives the timestamps, never these previews.
  const previews: Record<number, string[]> = {};
  const dates = new Intl.DateTimeFormat(opts.locale, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  for (const r of reminders) {
    if (r.tone === 'review') continue;
    for (const d of [r.dueDate, ...(input.leadDays && r.daysUntil > 0 ? [addDays(r.dueDate, -input.leadDays)] : [])]) {
      if (inRange(d)) {
        const kind = d === r.dueDate ? 'PAYMENT_DUE' : 'PAYMENT_UPCOMING';
        const time = at(d, zone, alerts[kind].at);
        add(time, kind);
        const amount = r.amountMinor === null ? ' · amount unknown' : ' · ' + formatMoney(r.amountMinor, r.currency, opts.locale);
        const when = dates.format(new Date(r.dueDate + 'T00:00:00Z'));
        const due = d === r.dueDate ? 'due today (' + when + ')' : 'due ' + when;
        (previews[time] ??= []).push((r.estimated ? 'Estimated · ' : '') + r.title + amount + ' · ' + due);
      }
    }
  }
  const payments = [...slots.keys()].sort((a, b) => a - b);
  if (opts.savings?.goals.length) {
    for (let i = 0; i < HORIZON_DAYS; i++) {
      const day = addDays(today, i);
      if (savingsAlerts(opts.savings, day, opts.locale).length) add(at(day, zone, alerts.SAVINGS_CONTRIBUTION.at), 'SAVINGS_CONTRIBUTION');
    }
  }
  if (opts.morning) {
    for (let i = 0; i < HORIZON_DAYS; i++) add(at(addDays(today, i), zone, alerts.SAFE_TO_SPEND.at), 'SAFE_TO_SPEND');
  }
  if (opts.nightly) {
    for (let i = 0; i < HORIZON_DAYS; i++) for (const t of NIGHTLY_TIMES) add(at(addDays(today, i), zone, t), 'EVENING_REVIEW');
  }
  // Opening the app replaces the server queue. Keep any due alert in place
  // through three five-minute delivery attempts, including the cutoff before it.
  const pending = [...slots.keys()].find(time => time <= now + 5000 && time + 16 * 60_000 > now);
  const future = [...slots.keys()].filter(t => t > now + 5000).sort((a, b) => a - b).slice(0, MAX_ALERTS);
  return {
    times: future,
    kinds: future.map(time => slots.get(time)!),
    previews,
    nextPayment: payments.find(time => future.includes(time)),
    refreshAfter: pending === undefined ? undefined : pending + 16 * 60_000,
  };
}

export function pushTimes(...args: Parameters<typeof pushPlan>) {
  return pushPlan(...args).times;
}
