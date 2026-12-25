import { diffDays, isISODate, parts, type ISODate } from '@/domain/dates';
import { currencyExponent } from '@/domain/money';
import { occurrenceDate, validateRule } from '@/domain/recurring';
import type { Account, Category, PaymentFrequency, RecurringRule } from '@/domain/types';

/** A payment the other app was set to repeat, from its next date that isn't paid yet. */
export interface Repeat {
  title: string; category: string; note: string;
  /** Signed: money in is positive. */
  amount: string;
  accountId: string; toAccountId?: string;
  date: ISODate; endDate?: ISODate;
  unit: 'day' | 'week' | 'month' | 'year' | ''; every: number;
  subscription: boolean;
  /** A balance correction, which isn't income or spending. */
  correction?: boolean;
}

/** The matching interval here, or null when PocketLedger has none. */
export function frequencyOf(unit: Repeat['unit'], every: number): PaymentFrequency | null {
  const days = unit === 'day' ? every : unit === 'week' ? every * 7 : 0;
  const months = unit === 'month' ? every : unit === 'year' ? every * 12 : 0;
  return days === 7 ? 'weekly' : days === 14 ? 'biweekly' : months === 1 ? 'monthly' : months === 3 ? 'quarterly' : months === 12 ? 'yearly' : null;
}

/** The latest date already due, so an old series asks about one payment, not every one since. Keeps the day of the month. */
function startOf(date: ISODate, frequency: PaymentFrequency, today: ISODate): ISODate {
  let start = date;
  for (let n = 1; n < 5000; n++) {
    const d = occurrenceDate(date,frequency,n);
    if (d > today) break;
    if (frequency === 'weekly' || frequency === 'biweekly' || parts(d).d === parts(date).d) start = d;
  }
  return start;
}

function minorOf(amount: string, currency: string): number {
  const [whole = '',frac = ''] = amount.replace('-','').split('.');
  return Number(whole + frac.padEnd(currencyExponent(currency),'0'));
}

interface Context {
  account(id: string): Account | undefined;
  category(type: 'income' | 'expense', label: string): string;
  accounts: Account[]; categories: Category[]; today: ISODate;
  meta: { now: string; newId(): string };
}

/** Recurring rules for them. Anything that can't be one is named in `excluded`, never dropped quietly. */
export function planRepeats(list: Repeat[], ctx: Context): { rules: RecurringRule[]; excluded: string[] } {
  const rules: RecurringRule[] = [];
  const excluded: string[] = [];
  for (const r of list) {
    const label = r.title || r.category || 'payment';
    const skip = (why: string) => excluded.push(`Repeating “${label}”: ${why}`);
    if (r.correction && !r.toAccountId) { skip('is a balance correction, which Plan can’t repeat'); continue; }
    const frequency = frequencyOf(r.unit,r.every);
    if (!frequency) { skip(r.unit && r.every ? `repeats every ${r.every === 1 ? r.unit : `${r.every} ${r.unit}s`}, which Plan can’t do` : 'the file doesn’t say how often it repeats'); continue; }
    if (r.endDate && isISODate(r.endDate) && r.endDate < r.date) { skip('has already ended'); continue; }
    const account = ctx.account(r.accountId);
    const to = r.toAccountId ? ctx.account(r.toAccountId) : undefined;
    if (!account || (r.toAccountId && !to)) { skip('its account isn’t in the file'); continue; }
    const amountMinor = minorOf(r.amount,account.currencyCode);
    if (!(amountMinor > 0)) { skip('has no amount'); continue; }
    if (to && to.currencyCode !== account.currencyCode) { skip('moves money between two currencies, which Plan can’t repeat'); continue; }
    let startDate = startOf(r.date,frequency,ctx.today);
    if (r.endDate && startDate > r.endDate) startDate = r.date;
    if (diffDays(startDate,ctx.today) > 366) { skip('was last due over a year ago'); continue; }
    const kind = to ? 'transfer' : r.amount.startsWith('-') ? 'expense' : 'income';
    const name = label.length > 60 ? label.slice(0,59).trim() + '…' : label;
    const rule: RecurringRule = {
      id: ctx.meta.newId(), name, kind, accountId: account.id, toAccountId: to?.id ?? null, amountMinor,
      categoryId: kind === 'transfer' ? null : ctx.category(kind,r.category), merchant: kind !== 'transfer' && r.title && r.title.length <= 60 ? r.title : null,
      frequency, startDate, endDate: r.endDate ?? null, isPaused: false, isSubscription: kind === 'expense' && r.subscription,
      handled: [], notes: r.note.slice(0,200).trim() || null, createdAt: ctx.meta.now, updatedAt: ctx.meta.now,
    };
    const issue = Object.values(validateRule(rule,{ accounts: ctx.accounts, categories: ctx.categories },ctx.today))[0];
    if (issue) skip(issue); else rules.push(rule);
  }
  return { rules, excluded };
}
