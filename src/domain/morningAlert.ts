import { formatMoney } from './money';
import type { SafeToSpend } from './safeToSpend';

export function morningAlert(r: SafeToSpend, locale: string) {
  const money = (n: number) => formatMoney(n, r.currency, locale);
  if (r.status === 'none') return 'Safe to Spend needs a checking or cash account in ' + r.currency + '.';
  if (r.status === 'short') return 'Safe to Spend · ' + money(r.shortfallMinor) + ' short after reserves.';
  if (r.status === 'cushion') return 'Safe to Spend · Using ' + money(r.shortfallMinor) + ' of your cushion.';
  const end = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: 'UTC' })
    .format(new Date(r.period.end + 'T00:00:00Z'));
  const total = 'Safe to Spend · ' + money(r.restOfMonthMinor) + (r.payday ? ' until payday' : ' through ' + end);
  const missing = r.commitments.some(c => !c.optional && !c.afterPayday && c.date <= r.period.end && c.amountMinor === null);
  return total + (missing ? ' · Excludes payments with unknown amounts' : ' · About ' + money(r.perDayMinor) + ' a day');
}
