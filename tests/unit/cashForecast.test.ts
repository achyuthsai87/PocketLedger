import { describe, expect, it } from 'vitest';
import { Book, NOW } from '../helpers';
import { cashForecast, estimatePay, usualMonth } from '@/domain/cashForecast';
import { DEFAULT_PERIOD_PREFS, addDays } from '@/domain/dates';
import type { PaySchedule } from '@/domain/payday';
import { safeToSpend, type SafeToSpendInput } from '@/domain/safeToSpend';
import type { RecurringRule } from '@/domain/types';

const TODAY = '2026-12-10';
const on15: PaySchedule = { frequency: 'monthly', days: [15], weekend: 'same' };
let n = 0;
const rule = (o: Partial<RecurringRule> & Pick<RecurringRule, 'accountId'>): RecurringRule => ({
  id: `r${++n}`, name: 'Rent', kind: 'expense', amountMinor: 10_000, frequency: 'monthly', startDate: '2026-12-14', isPaused: false, handled: [], createdAt: NOW, updatedAt: NOW, ...o,
});

/** Paid 2,000 / 2,100 / 1,900 on the last three paydays; 930 of groceries each month. */
function setup() {
  const b = new Book();
  const chk = b.account('Checking', 'checking');
  const sav = b.account('Ally Savings', 'savings', 500_000);
  // Records began in August, so September is a whole month.
  b.entry({ type: 'expense', accountId: chk.id, amountMinor: 100, date: '2026-08-20', categoryId: 'sys-dining' });
  for (const [date, amount] of [['2026-09-15', 200_000], ['2026-10-15', 210_000], ['2026-11-16', 190_000]] as const) {
    b.entry({ type: 'income', accountId: chk.id, amountMinor: amount, date, categoryId: 'sys-salary' });
  }
  for (const date of ['2026-09-20', '2026-10-20', '2026-11-20']) b.entry({ type: 'expense', accountId: chk.id, amountMinor: 93_000, date, categoryId: 'sys-groceries' });
  return { b, chk, sav };
}
const run = (b: Book, o: Partial<SafeToSpendInput> = {}) => cashForecast({
  state: b.state, recurring: [], budgets: [], goals: [], contributions: [], today: TODAY, currency: 'USD', prefs: DEFAULT_PERIOD_PREFS, leadDays: 5, payday: on15, ...o,
});

describe('pay estimate', () => {
  it('reads the pay recorded near each recent payday as a range', () => {
    const { b } = setup();
    expect(estimatePay(b.state, 'USD', on15, TODAY)).toEqual({ lowMinor: 190_000, typicalMinor: 200_000, highMinor: 210_000, count: 3 });
    expect(estimatePay(b.state, 'USD', { frequency: 'monthly', days: [1] }, TODAY)).toBeNull(); // nothing near the 1st
  });
});

describe('a usual month', () => {
  it('averages the last three completed months: in, bills and loans, to savings, everyday', () => {
    const { b, chk, sav } = setup();
    const loan = b.account('Car loan', 'auto_loan', -1_000_000);
    const card = b.account('Visa', 'credit_card', 0);
    b.transfer({ fromAccountId: chk.id, toAccountId: loan.id, amountMinor: 30_000, date: '2026-10-05' });
    b.transfer({ fromAccountId: chk.id, toAccountId: sav.id, amountMinor: 60_000, date: '2026-11-01' });
    b.entry({ type: 'expense', accountId: card.id, amountMinor: 9_000, date: '2026-11-03', categoryId: 'sys-dining' });
    b.transfer({ fromAccountId: chk.id, toAccountId: card.id, amountMinor: 9_000, date: '2026-11-25' }); // paying the card isn't spending again
    const u = usualMonth(b.state, 'USD', TODAY, DEFAULT_PERIOD_PREFS)!;
    expect(u.months.map((m) => m.start)).toEqual(['2026-09-01', '2026-10-01', '2026-11-01']);
    expect(u.inMinor).toBe(200_000);
    expect(u.billsMinor).toBe(10_000);
    expect(u.goalsMinor).toBe(20_000);
    expect(u.everydayMinor).toBe(96_000);
    expect(u.netMinor).toBe(200_000 - 10_000 - 20_000 - 96_000);
    expect(u.everydayPerDayMinor).toBe(Math.round(288_000 / 91));
  });

  it('counts a payment made by hand as everyday spending until it is linked to a bill', () => {
    const { b, chk } = setup();
    const paid = [['2026-09-05', 8_000], ['2026-10-06', 11_000], ['2026-11-05', 9_500]].map(([date, amount]) =>
      b.entry({ type: 'expense', accountId: chk.id, amountMinor: amount as number, date: date as string, categoryId: 'sys-utilities', merchant: 'City Power' }));
    // Never guessed from the pattern alone.
    expect(usualMonth(b.state, 'USD', TODAY, DEFAULT_PERIOD_PREFS)!.billsMinor).toBe(0);
    // Once you add it to Bills, its linked payments are bills.
    const power = rule({ accountId: chk.id, name: 'City Power', categoryId: 'sys-utilities', startDate: '2026-09-05', handled: paid.map((e, i) => ({ date: ['2026-09-05', '2026-10-05', '2026-11-05'][i]!, outcome: 'posted' as const, entryId: e.id })) });
    const u = usualMonth(b.state, 'USD', TODAY, DEFAULT_PERIOD_PREFS, [power])!;
    expect(u.billsMinor).toBe(Math.round(28_500 / 3));
    expect(u.everydayMinor).toBe(93_000);
  });

  it('is empty with nothing recorded yet', () => {
    const b = new Book();
    b.account('Checking', 'checking', 100_000);
    expect(usualMonth(b.state, 'USD', TODAY, DEFAULT_PERIOD_PREFS)).toBeNull();
  });
});

describe('cash forecast', () => {
  it('runs to the end of next month, spends the usual pace each day and counts only the low end of the pay', () => {
    const { b } = setup();
    const f = run(b);
    expect(f.to).toBe('2027-01-31');
    expect(f.paydays).toEqual(['2026-12-15', '2027-01-15']);
    expect(f.pay?.lowMinor).toBe(190_000);
    const pays = f.events.filter((e) => e.kind === 'pay');
    expect(pays).toHaveLength(2);
    expect(pays[0]).toMatchObject({ date: '2026-12-15', amountMinor: 190_000, estimated: true, range: { lowMinor: 190_000, highMinor: 210_000 } });
    const pace = f.paceMinor!;
    expect(pace).toBe(Math.round(279_000 / 91));
    const at = (d: string) => f.points.find((p) => p.date === d)!.balanceMinor;
    expect(at(TODAY)).toBe(f.startMinor);
    expect(at('2026-12-14')).toBe(f.startMinor - 4 * pace);
    expect(at('2026-12-15')).toBe(f.startMinor - 5 * pace + 190_000);
    expect(f.status).toBe('ok');
    expect(f.stayAbove).toBeNull();
  });

  it('finds the lowest point before payday and offers two ways to stay above zero', () => {
    const { b, chk, sav } = setup();
    const recurring = [
      rule({ accountId: chk.id, amountMinor: 320_000, endDate: '2026-12-31' }), // a big bill on the 14th
      rule({ accountId: chk.id, kind: 'transfer', toAccountId: sav.id, name: 'To goals', amountMinor: 10_000, startDate: '2026-12-12' }),
    ];
    const f = run(b, { recurring });
    expect(f.lowest.date).toBe('2026-12-14');
    expect(f.lowest.balanceMinor).toBeLessThan(0);
    expect(f.status).toBe('short');
    const { slowDown, fromSavings } = f.stayAbove!;
    expect(fromSavings).toMatchObject({ fromAccountId: sav.id, toAccountId: chk.id, byDate: '2026-12-13', usesGoalMoney: false });
    expect(fromSavings!.amountMinor % 1_000).toBe(0);
    expect(fromSavings!.amountMinor).toBeGreaterThanOrEqual(-f.lowest.balanceMinor);
    expect(slowDown!.skipped.map((e) => e.label)).toEqual(['To goals']);
    expect(slowDown!.paceMinor).toBeLessThan(f.paceMinor!);
    expect(slowDown!.newLowestMinor).toBeGreaterThanOrEqual(0);
    expect(slowDown!.paceMinor % 100).toBe(0); // a whole amount a day
  });

  it('uses a recurring income rule near a payday instead of an estimate', () => {
    const { b, chk } = setup();
    const f = run(b, { recurring: [rule({ accountId: chk.id, kind: 'income', name: 'Acme Co.', amountMinor: 205_000, startDate: '2026-12-15' })] });
    const pays = f.events.filter((e) => e.kind === 'pay');
    expect(pays.map((e) => [e.date, e.label, e.amountMinor, e.estimated])).toEqual([
      ['2026-12-15', 'Acme Co.', 205_000, false],
      ['2027-01-15', 'Acme Co.', 205_000, false],
    ]);
  });

  it('counts no pay for "it varies" or no payday, and says so', () => {
    const { b } = setup();
    for (const payday of [undefined, { frequency: 'varies' } as PaySchedule]) {
      const f = run(b, { payday });
      expect(f.paydays).toEqual([]);
      expect(f.events.some((e) => e.kind === 'pay')).toBe(false);
      if (payday) expect(f.limitations.some((l) => /payday/i.test(l))).toBe(true); // no payday at all is a link on the screen
      // Without pay the balance only goes down.
      expect(f.lowest.date).toBe(f.to);
      expect(f.points.every((p, i) => i === 0 || p.balanceMinor <= f.points[i - 1]!.balanceMinor)).toBe(true);
    }
  });

  it('reports dipping into the cushion separately from going below zero', () => {
    const { b } = setup();
    const low = run(b).lowest.balanceMinor;
    expect(low).toBeGreaterThan(0);
    expect(run(b, { cushionMinor: low }).status).toBe('ok');
    const f = run(b, { cushionMinor: low + 1 });
    expect(f.status).toBe('cushion');
    expect(addDays(f.from, 0)).toBe(TODAY);
  });
});

describe('spending by day', () => {
  it('runs this month to today and last month by day, ending at the month totals', async () => {
    const { spendingByDay } = await import('@/domain/monthStory');
    const { b, chk } = setup();
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 5_000, date: '2026-12-03', categoryId: 'sys-dining' });
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 2_000, date: '2026-12-10', categoryId: 'sys-dining' });
    const s = spendingByDay(b.state, 'USD', TODAY, DEFAULT_PERIOD_PREFS);
    expect(s.days).toBe(31);
    expect(s.current).toHaveLength(10);
    expect(s.current[1]).toBe(0);
    expect(s.current[2]).toBe(5_000);
    expect(s.current[9]).toBe(7_000);
    expect(s.previous).toHaveLength(30);
    expect(s.previous[18]).toBe(0);
    expect(s.previous[19]).toBe(93_000); // groceries on Nov 20
    expect(spendingByDay(new Book().state, 'USD', TODAY, DEFAULT_PERIOD_PREFS).previous).toEqual([]);
  });
});

describe('forecast gaps closed in the audit', () => {
  it('counts money already recorded for a date after the Safe to spend period', () => {
    const { b, chk } = setup();
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 45_000, date: '2027-01-05', categoryId: 'sys-groceries', description: 'Booked flight' });
    const f = run(b);
    expect(f.events).toContainEqual(expect.objectContaining({ date: '2027-01-05', kind: 'recorded', amountMinor: -45_000 }));
  });

  it('puts a bill charged to a card on that card’s next due date', () => {
    const { b } = setup();
    const visa = b.account('Visa', 'credit_card', 0, { debt: { statementCloseDay: 25, paymentDueDay: 18 } });
    const f = run(b, { recurring: [rule({ accountId: visa.id, name: 'Streaming', amountMinor: 1_599, startDate: '2026-12-14' })] });
    expect(f.events).toContainEqual(expect.objectContaining({ date: '2027-01-18', kind: 'card', amountMinor: -1_599, estimated: true, label: 'Streaming (paid with Visa)' }));
  });

  it('says so when a card has no statement or due day to place its bills', () => {
    const { b } = setup();
    const visa = b.account('Visa', 'credit_card', 0);
    const f = run(b, { recurring: [rule({ accountId: visa.id, name: 'Streaming', amountMinor: 1_599 })] });
    expect(f.events.some((e) => e.label.startsWith('Streaming'))).toBe(false);
    expect(f.limitations.join(' ')).toMatch(/charged to Visa/);
  });
});

describe('cash commitments across payday boundaries', () => {
  function fixture(dueDate = TODAY, checking = 4_000, currency = 'USD') {
    const b = new Book();
    const chk = b.account('Checking', 'checking', checking, { currencyCode: currency });
    const card = b.account('Card', 'credit_card', -60_000, { currencyCode: currency });
    const st = b.statement({ accountId: card.id, statementDate: '2026-11-30', dueDate, statementBalanceMinor: 60_000, minimumPaymentMinor: 3_500 });
    const payment = { fromAccountId: chk.id, toAccountId: card.id, statementId: st.id, date: TODAY };
    const input: SafeToSpendInput = {
      state: b.state, currency, today: TODAY, prefs: DEFAULT_PERIOD_PREFS, leadDays: 5,
      recurring: [], budgets: [], goals: [], contributions: [], payday: { frequency: 'weekly', anchor: '2026-12-14' },
    };
    return { b, input, chk, card, payment };
  }

  it.each([1_000, 3_500])('counts %i pending principal once and leaves the reminder open', amountMinor => {
    const { b, input, payment } = fixture();
    const entry = b.transfer({ ...payment, amountMinor, status: 'pending' });
    expect(safeToSpend(input).commitments[0]?.amountMinor).toBe(3_500);
    expect(safeToSpend(input).restOfMonthMinor).toBe(500);
    expect(cashForecast(input)).toMatchObject({ lowest: { balanceMinor: 500 }, status: 'ok', stayAbove: null });
    entry.status = 'posted';
    expect(cashForecast(input).lowest.balanceMinor).toBe(500);
    entry.status = 'void';
    expect(cashForecast(input).lowest.balanceMinor).toBe(500);
  });

  it('keeps fees, matches split payments and isolates currencies', () => {
    const { b, input, payment } = fixture(TODAY, 4_000, 'INR');
    b.account('USD cash', 'cash', 100_000);
    b.transfer({ ...payment, amountMinor: 1_000, feeMinor: 100, status: 'pending' });
    b.transfer({ ...payment, amountMinor: 2_500, status: 'pending' });
    expect(cashForecast(input).lowest.balanceMinor).toBe(400);
    expect(safeToSpend(input).restOfMonthMinor).toBe(400);
  });

  it('matches a recurring transfer after payday only once across two statements', () => {
    const { b, input, chk, card } = fixture('2026-12-20');
    b.statement({ accountId: card.id, statementDate: '2026-12-31', dueDate: '2027-01-20', statementBalanceMinor: 50_000, minimumPaymentMinor: 2_000 });
    const recurring = [rule({ accountId: chk.id, toAccountId: card.id, kind: 'transfer', amountMinor: 3_500, startDate: '2026-12-19', endDate: '2026-12-19' })];
    const f = cashForecast({ ...input, recurring });
    expect(f.events.filter(e => e.kind === 'card').map(e => [e.date, e.amountMinor])).toEqual([
      ['2026-12-19', -3_500], ['2027-01-20', -2_000],
    ]);
  });

  it('includes a known minimum after the second payday without extending Home', () => {
    const { input } = fixture('2026-12-28', 2_000);
    expect(safeToSpend(input).restOfMonthMinor).toBe(2_000);
    expect(cashForecast(input)).toMatchObject({ status: 'short', lowest: { date: '2026-12-28', balanceMinor: -1_500 } });
  });

  it('matches future recorded transfers by deadline and keeps later transfers separate', () => {
    const { b, payment, input } = fixture('2026-12-28');
    b.transfer({ ...payment, date: '2026-12-27', amountMinor: 1_000 });
    b.transfer({ ...payment, date: '2026-12-29', amountMinor: 2_500 });
    expect(cashForecast(input).events.find(e => e.kind === 'card')?.amountMinor).toBe(-2_500);
  });

  it('projects installments through month two without a payday and consumes a transfer once', () => {
    const b = new Book();
    const chk = b.account('Checking', 'checking', 10_000);
    const loan = b.account('Car', 'auto_loan', -60_000, { debt: { nextPaymentDate: '2026-12-31', paymentFrequency: 'monthly', minimumPaymentMinor: 3_500 } });
    b.transfer({ fromAccountId: chk.id, toAccountId: loan.id, amountMinor: 3_500, date: '2026-12-29' });
    const f = run(b, { payday: null });
    expect(f.events.filter(e => e.kind === 'loan').map(e => e.date)).toEqual(['2027-01-31']);
    expect(f.lowest.balanceMinor).toBe(3_000);
  });

  it('excludes missed pay and incoming savings moves, retaining future income', () => {
    const { b, input, chk } = fixture('2026-12-20', 2_000);
    const savings = b.account('Savings', 'savings', 50_000);
    const recurring = [
      rule({ accountId: chk.id, kind: 'income', categoryId: 'sys-salary', startDate: '2026-10-01', amountMinor: 3_500 }),
      rule({ accountId: savings.id, toAccountId: chk.id, kind: 'transfer', startDate: '2026-12-08' }),
    ];
    const f = cashForecast({ ...input, recurring });
    expect(f.lowest.balanceMinor).toBe(-1_500);
    expect(f.events.some(e => e.date === TODAY && (e.amountMinor ?? 0) > 0)).toBe(false);
    expect(f.events.some(e => e.date === '2027-01-01' && e.amountMinor === 3_500)).toBe(true);
  });
});

it('keeps source amounts and charges in a usual month across foreign transfers', () => {
  const { b, chk } = setup();
  const loan = b.account('Loan', 'auto_loan', -1_000_000, { currencyCode: 'INR' });
  const savings = b.account('Savings', 'savings', 0, { currencyCode: 'INR' });
  const card = b.account('Card', 'credit_card', -100_000);
  const date = '2026-11-05';
  b.transfer({ fromAccountId: chk.id, toAccountId: loan.id, date, amountMinor: 9000,
    toAmountMinor: 750_000, interestMinor: 300, feeMinor: 60 });
  b.transfer({ fromAccountId: chk.id, toAccountId: savings.id, date, amountMinor: 6000,
    toAmountMinor: 500_000, feeMinor: 90 });
  b.transfer({ fromAccountId: chk.id, toAccountId: card.id, date, amountMinor: 1200, interestMinor: 150 });
  expect(usualMonth(b.state, 'USD', TODAY, DEFAULT_PERIOD_PREFS)).toMatchObject({
    billsMinor: 3200, goalsMinor: 2000, everydayMinor: 93000, netMinor: 101800,
  });
});

it('finds a safe daily pace above the signed 32-bit range', () => {
  const b = new Book();
  const chk = b.account('Checking', 'checking', 450_000_000_000);
  b.entry({ type: 'expense', accountId: chk.id, amountMinor: 300_000_000_000,
    date: '2026-09-01', categoryId: 'sys-dining' });
  const forecast = run(b);
  expect(forecast.paceMinor).toBeGreaterThan(2 ** 31);
  expect(forecast.stayAbove?.slowDown?.paceMinor).toBeGreaterThan(2 ** 31);
  expect(forecast.stayAbove?.slowDown?.newLowestMinor).toBeGreaterThanOrEqual(0);
});

it.each(['legacy', 'linked'])('nets a %s recurring refund against bills without lowering the daily spending pace', mode => {
  const { b, chk } = setup();
  const categoryId = 'sys-utilities';
  const date = '2026-10-11';
  const purchase = b.entry({ type: 'expense', accountId: chk.id, categoryId, amountMinor: 9_000, date });
  const recurring = [];
  if (mode === 'legacy') purchase.recurringOccurrenceId = 'power';
  else recurring.push(rule({ accountId: chk.id, categoryId, startDate: date,
    handled: [{ date, entryId: purchase.id, outcome: 'posted' }] }));
  b.entry({ type: 'refund', accountId: chk.id, categoryId, amountMinor: 3_000,
    date: '2026-11-01', refundOfId: purchase.id });
  expect(usualMonth(b.state, 'USD', TODAY, DEFAULT_PERIOD_PREFS, recurring)).toMatchObject({
    billsMinor: 2_000, everydayMinor: 93_000, everydayPerDayMinor: Math.round(279_000 / 91),
  });
});
