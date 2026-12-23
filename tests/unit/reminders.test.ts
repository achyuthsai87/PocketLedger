import { describe, expect, it } from 'vitest';
import { Book, NOW } from '../helpers';
import { openingReminders, unseenReminders } from '@/domain/reminders';
import type { RecurringRule } from '@/domain/types';

let n = 0;
const rule = (o: Partial<RecurringRule> & Pick<RecurringRule, 'accountId'>): RecurringRule => ({
  id: `r${++n}`, name: 'Rule', kind: 'expense', amountMinor: 10_000, frequency: 'monthly', startDate: '2026-12-20', isPaused: false, handled: [], createdAt: NOW, updatedAt: NOW, ...o,
});
const TODAY = '2026-12-12';

it('protects the five-day estimated card warning during delivery and keeps later slots', async () => {
  const { pushPlan } = await import('@/domain/pushSchedule');
  const b = new Book();
  b.account('Card', 'credit_card', -50_000, { debt: { paymentDueDay: 17, minimumPaymentMinor: 2_500 } });
  const input = { state: b.state, recurring: [], today: TODAY, leadDays: 5 };
  const slot = Date.parse('2026-12-12T16:00Z'); // 9 AM Denver
  const plan = (minutes: number) => pushPlan(input, 'America/Denver', slot + minutes * 60_000, { morning: true });
  expect(plan(-1).nextPayment).toBe(slot);
  expect(plan(2).refreshAfter).toBe(slot + 16 * 60_000);
  expect(plan(16).refreshAfter).toBeUndefined();
  expect(plan(16).nextPayment).toBe(Date.parse('2026-12-17T16:00Z'));
  expect(plan(405).nextPayment).toBe(Date.parse('2026-12-17T16:00Z')); // next milestone is the due date
});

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

describe('card reminder boundaries', () => {
  function setup() {
    const b = new Book();
    const bank = b.account('Bank', 'checking', 100_000);
    const card = b.account('Card', 'credit_card', -50_000, { debt: { paymentDueDay: 12, minimumPaymentMinor: 2_500 } });
    const pay = { fromAccountId: bank.id, toAccountId: card.id, amountMinor: 2_500 };
    const reminders = (today = TODAY) => openingReminders({ state: b.state, recurring: [], today, leadDays: 5 });
    return { b, card, pay, reminders };
  }

  it('does not use a late payment linked to November to clear December', () => {
    const { b, card, pay, reminders } = setup();
    const st = b.statement({ accountId: card.id, statementDate: '2026-10-25', dueDate: '2026-11-12', statementBalanceMinor: 50_000, minimumPaymentMinor: 2_500 });
    b.transfer({ ...pay, date: '2026-11-14', statementId: st.id });
    expect(reminders()).toMatchObject([{ amountMinor: 2_500, estimated: true, tone: 'today' }]);
  });

  it('does not request the statement remainder after the minimum posts', () => {
    const { b, card, pay, reminders } = setup();
    const st = b.statement({ accountId: card.id, statementDate: '2026-11-25', dueDate: TODAY, statementBalanceMinor: 50_000, minimumPaymentMinor: 2_500 });
    b.transfer({ ...pay, date: TODAY, statementId: st.id });
    expect(reminders()).toEqual([]);
    expect(reminders('2026-12-13')).toEqual([]);
  });

  it('asks for review after an estimated date without reporting confirmed arrears', () => {
    const { b, pay, reminders } = setup();
    b.transfer({ ...pay, date: TODAY, amountMinor: 1_000 });
    expect(reminders('2026-12-13')).toMatchObject([{ tone: 'review', amountMinor: 1_500, dueDate: TODAY, estimated: true }]);
    b.transfer({ ...pay, date: '2026-12-13', amountMinor: 1_500 });
    expect(reminders('2026-12-13')).toEqual([]);
  });
});

it('does not reissue a met minimum when the actual due date precedes the usual day', () => {
  const b = new Book();
  const card = b.account('Card', 'credit_card', -50_000, { debt: { paymentDueDay: 15, minimumPaymentMinor: 2_500 } });
  b.statement({ accountId: card.id, statementDate: '2026-11-22', dueDate: '2026-12-11', statementBalanceMinor: 50_000, minimumPaymentMinor: 0 });
  expect(openingReminders({ state: b.state, recurring: [], today: TODAY, leadDays: 5 })).toEqual([]);
});

it('reviews leap-day estimates only for cards owing on that date', () => {
  const b = new Book();
  const debt = { paymentDueDay: 31, minimumPaymentMinor: 2_500 };
  b.account('Earlier', 'credit_card', -1_000, { debt });
  b.account('New', 'credit_card', -5_000, { debt, openingDate: '2028-03-01' });
  const input = { state: b.state, recurring: [], leadDays: 2 };
  expect(openingReminders({ ...input, today: '2028-03-01' })).toMatchObject([{ tone: 'review', dueDate: '2028-02-29', amountMinor: 1_000 }]);
  expect(openingReminders({ ...input, today: '2028-03-03' })).toEqual([]);
});

it('does not clear a recorded minimum with a future payment', () => {
  const b = new Book();
  const bank = b.account('Bank', 'checking', 100_000);
  const card = b.account('Card', 'credit_card', -50_000);
  const st = b.statement({ accountId: card.id, statementDate: '2026-11-25', dueDate: TODAY, statementBalanceMinor: 50_000, minimumPaymentMinor: 2_500 });
  b.transfer({ fromAccountId: bank.id, toAccountId: card.id, date: '2026-12-14', amountMinor: 2_500, statementId: st.id });
  expect(openingReminders({ state: b.state, recurring: [], today: TODAY, leadDays: 5 })).toMatchObject([{ tone: 'today', amountMinor: 2_500 }]);
});

describe('private push schedule', () => {
  it('groups bills at 9am local and removes handled bills', async () => {
    const { pushTimes } = await import('@/domain/pushSchedule');
    const b = new Book();
    const a = b.account('Bank', 'checking');
    const bill = rule({ accountId: a.id, startDate: '2026-12-14' });
    const input = { state: b.state, recurring: [bill, { ...bill, id: 'another' }], today: TODAY, leadDays: 1 };
    const now = Date.parse('2026-12-12T12:00Z');
    // 9 AM local on the warning day (13th) and the due day (14th).
    const local = { 'America/Denver': (d: number, h: number) => Date.parse(`2026-12-${d}T00:00Z`) + (h + 7) * 3_600_000, 'Asia/Kolkata': (d: number, h: number) => Date.parse(`2026-12-${d}T00:00Z`) + (h - 5.5) * 3_600_000 };
    for (const zone of ['America/Denver', 'Asia/Kolkata'] as const) {
      const dec = [13, 14].map(day => local[zone](day, 9));
      const jan = dec.map(t => t + 31 * 86_400_000); // next month's bill is within the five weeks too
      expect(pushTimes(input, zone, now)).toEqual([...dec, ...jan]);
      expect(pushTimes({ ...input, recurring: [{ ...bill, handled: [{ date: '2026-12-14', outcome: 'skipped' }] }] }, zone, now)).toEqual(jan);
    }
  });

  it('adds one 7 PM check each day even after logging transactions', async () => {
    const { pushPlan, pushTimes } = await import('@/domain/pushSchedule');
    const b = new Book();
    const a = b.account('Bank', 'checking');
    const bill = rule({ accountId: a.id, startDate: '2026-12-14' });
    const now = Date.parse('2026-12-12T12:00Z'); // 5 AM in Denver
    const zone = 'America/Denver';
    const input = { state: { ...b.state, entries: b.state.entries.map((e) => ({ ...e, createdAt: '2026-12-01T12:00:00Z' })) }, recurring: [bill], today: TODAY, leadDays: 1 };
    const mornings = pushTimes({ ...input, recurring: [] }, zone, now, { morning: true });
    expect(mornings).toHaveLength(35);
    expect(mornings[0]).toBe(Date.parse('2026-12-12T16:30Z'));
    expect(pushTimes(input, zone, now, { morning: true })).toHaveLength(35 + 4);
    const seven = Date.parse('2026-12-13T02:00Z');
    const atOpen = (offset: number) => pushPlan(input, zone, seven + offset, { nightly: true });
    expect(atOpen(-60_000).times).toContain(seven);
    for (const offset of [-5000, 0, 2 * 60_000, 15 * 60_000]) {
      expect(atOpen(offset).refreshAfter).toBe(seven + 16 * 60_000);
    }
    expect(atOpen(16 * 60_000).refreshAfter).toBeUndefined();
    expect(pushPlan(input, zone, seven, { nightly: false }).refreshAfter).toBeUndefined();
    const t = pushTimes(input, zone, now, { nightly: true });
    expect(t).toHaveLength(4 + 35);
    expect(t[0]).toBe(seven);
    expect(t).toContain(Date.parse('2026-12-13T16:00Z')); // the bill's 9 AM warning stays
    expect(pushTimes(input, zone, now)).toHaveLength(4); // off: reminders only
    const added = { ...input, state: { ...input.state, entries: [...input.state.entries, { ...input.state.entries[0]!, id: 'new', createdAt: '2026-12-12T13:00:00Z' }] } };
    expect(pushTimes(added, zone, now, { nightly: true })).toEqual(t);
    expect(pushPlan(added, zone, seven, { nightly: true }).refreshAfter).toBe(seven + 16 * 60_000);
    expect(pushTimes(added, zone, now, { nightly: false })).not.toContain(seven);
  });
});

it('keeps amounts and names local, groups bills and labels estimates on warning and due dates', async () => {
  const { pushPlan } = await import('@/domain/pushSchedule');
  const b = new Book();
  b.account('Discover', 'credit_card', -50000, { debt: { paymentDueDay: 17, minimumPaymentMinor: 2500 } });
  const accountId = b.account('Checking', 'checking', 50000).id;
  const input = { state: b.state, recurring: [rule({ accountId, name: 'Phone', startDate: '2026-12-12' })], today: TODAY, leadDays: 5 };
  const slot = Date.parse('2026-12-12T16:00Z');
  const full = pushPlan(input, 'America/Denver', slot - 60000, { locale: 'en-US' });
  expect(full.previews[slot]).toEqual(['Phone · $100.00 · due today (Dec 12)', 'Estimated · Discover minimum payment · $25.00 · due Dec 17']);
  expect(full.previews[Date.parse('2026-12-17T16:00Z')]).toContain('Estimated · Discover minimum payment · $25.00 · due today (Dec 17)');
});

it('keeps typed local slots across both DST changes', async () => {
  const { pushPlan } = await import('@/domain/pushSchedule');
  const input = { state: new Book().state, recurring: [], today: TODAY, leadDays: 1 };
  for (const [start, hours] of [['2026-03-07', 23], ['2026-10-31', 25]] as const) {
    const { times, kinds } = pushPlan(input, 'America/New_York', Date.parse(start + 'T07:00Z'), { morning: true, nightly: true });
    expect(kinds.slice(0, 4)).toEqual(['SAFE_TO_SPEND', 'EVENING_REVIEW', 'SAFE_TO_SPEND', 'EVENING_REVIEW']);
    expect(times[2]! - times[0]!).toBe(hours * 3600000);
    expect(times[3]! - times[1]!).toBe(hours * 3600000);
  }
});
