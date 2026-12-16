import { describe, expect, it } from 'vitest';
import { Book, NOW } from '../helpers';
import { openingReminders, unseenReminders } from '@/domain/reminders';
import type { RecurringRule } from '@/domain/types';

let n = 0;
const rule = (o: Partial<RecurringRule> & Pick<RecurringRule, 'accountId'>): RecurringRule => ({
  id: `r${++n}`, name: 'Rule', kind: 'expense', amountMinor: 10_000, frequency: 'monthly', startDate: '2026-12-20', isPaused: false, handled: [], createdAt: NOW, updatedAt: NOW, ...o,
});
const TODAY = '2026-12-12';

describe('opening reminders', () => {
  it('lists late, due-today and due-soon payments and bills, most urgent first, and nothing further out', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 500_000);
    const loan = b.account('Car loan', 'auto_loan', -300_000, { debt: { nextPaymentDate: '2026-12-08', paymentFrequency: 'monthly', minimumPaymentMinor: 15_000 } });
    const rules = [
      rule({ accountId: chk.id, name: 'Phone', amountMinor: 6_000, startDate: '2026-12-12' }),
      rule({ accountId: chk.id, name: 'Internet', amountMinor: 5_000, startDate: '2026-12-15' }),
      rule({ accountId: chk.id, name: 'Insurance', amountMinor: 9_000, startDate: '2026-12-28' }), // beyond the 5-day warning
      rule({ accountId: chk.id, name: 'Paycheck', kind: 'income', amountMinor: 200_000, startDate: '2026-12-13' }), // not a bill
      rule({ accountId: chk.id, name: 'Paused', amountMinor: 1_000, startDate: '2026-12-13', isPaused: true }),
    ];
    const out = openingReminders({ state: b.state, recurring: rules, today: TODAY, leadDays: 5 });
    expect(out.map((r) => [r.title, r.tone])).toEqual([['Car loan payment', 'overdue'], ['Phone', 'today'], ['Internet', 'soon']]);
    expect(out[0]).toMatchObject({ amountMinor: 15_000, daysUntil: -4, estimated: false });
    expect(loan.id).toBeTruthy();
  });

  it('flags a card reminder that is a guess from the usual due day', () => {
    const b = new Book();
    b.account('Visa', 'credit_card', -50_000, { debt: { paymentDueDay: 14, minimumPaymentMinor: 2_500 } });
    const [r] = openingReminders({ state: b.state, recurring: [], today: TODAY, leadDays: 5 });
    expect(r).toMatchObject({ title: 'Visa minimum payment', tone: 'soon', estimated: true, amountMinor: 2_500, dueDate: '2026-12-14' });
  });

  it('does not remind about a card whose usual minimum is already paid this cycle', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 500_000);
    const card = b.account('Visa', 'credit_card', -50_000, { debt: { paymentDueDay: 14, minimumPaymentMinor: 2_500 } });
    b.transfer({ fromAccountId: chk.id, toAccountId: card.id, amountMinor: 2_500, date: '2026-12-10' });
    expect(openingReminders({ state: b.state, recurring: [], today: TODAY, leadDays: 5 })).toEqual([]);
  });

  it('is empty when nothing is near, and a confirmed or skipped date does not come back', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 500_000);
    expect(openingReminders({ state: b.state, recurring: [], today: TODAY, leadDays: 5 })).toEqual([]);
    const done = rule({ accountId: chk.id, name: 'Phone', startDate: '2026-12-12', handled: [{ date: '2026-12-12', outcome: 'skipped' }] });
    expect(openingReminders({ state: b.state, recurring: [done], today: TODAY, leadDays: 5 })).toEqual([]);
  });

  it('only shows what was not closed today; a new day or a new item shows again', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 500_000);
    const a = rule({ accountId: chk.id, name: 'Phone', startDate: '2026-12-12' });
    const all = openingReminders({ state: b.state, recurring: [a], today: TODAY, leadDays: 5 });
    expect(unseenReminders(all, null, TODAY)).toHaveLength(1);
    const seen = { day: TODAY, ids: all.map((r) => r.id) };
    expect(unseenReminders(all, seen, TODAY)).toEqual([]);
    expect(unseenReminders(all, seen, '2026-12-13')).toHaveLength(1);
    const more = openingReminders({ state: b.state, recurring: [a, rule({ accountId: chk.id, name: 'Rent', startDate: '2026-12-13' })], today: TODAY, leadDays: 5 });
    expect(unseenReminders(more, seen, TODAY).map((r) => r.title)).toEqual(['Rent']);
  });
});
