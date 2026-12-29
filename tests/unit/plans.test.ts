import { describe, expect, it } from 'vitest';
import { Book, NOW } from '../helpers';
import { budgetDays, budgetRows, budgetAmountFor, budgetHistory, budgetPeriod, budgetProgress, daysLeft, NEAR_LIMIT, spendingByCategory, statusFor, validateBudget, withAmountFrom } from '@/domain/budgets';
import { customPeriod, periodContaining, type PeriodPrefs } from '@/domain/dates';
import { allocatedByAccount, goalProgress, monthsUntil, validateContribution, validateGoal } from '@/domain/goals';
import { checkPlanIntegrity, clearDanglingContributionLinks } from '@/domain/plans';
import { periodSummary } from '@/domain/reports';
import type { Budget, Goal, GoalContribution } from '@/domain/types';

const PREFS: PeriodPrefs = { weekStartsOn: 0, monthStartDay: 1 };
const DEC = periodContaining('month', '2026-12-15', PREFS);

const budget = (p: Partial<Budget> & { amount?: number }): Budget => ({
  id: p.id ?? 'b1', categoryId: p.categoryId === undefined ? 'sys-dining' : p.categoryId, currencyCode: 'USD', period: p.period ?? 'monthly',
  startDate: p.startDate ?? null, endDate: p.endDate ?? null,
  amounts: p.amounts ?? [{ effectiveFrom: '2026-01-01', amountMinor: p.amount ?? 25_000 }],
  notes: null, createdAt: NOW, updatedAt: NOW,
});

function ledger() {
  const b = new Book();
  const chk = b.account('Checking', 'checking', 500_000);
  const sav = b.account('Savings', 'savings', 0);
  const card = b.account('Visa', 'credit_card', -10_000);
  return { b, chk, sav, card };
}

describe('budgets read actual spending from the journal', () => {
  it('Dining $250, spent $180 → $70 left, 72%, on track', () => {
    const { b, chk, card } = ledger();
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 10_000, date: '2026-12-03', categoryId: 'sys-dining' });
    b.entry({ type: 'expense', accountId: card.id, amountMinor: 8_000, date: '2026-12-09', categoryId: 'sys-dining' });
    const p = budgetProgress(budget({ amount: 25_000 }), b.state, DEC)!;
    expect(p).toMatchObject({ amountMinor: 25_000, spentMinor: 18_000, remainingMinor: 7_000, status: 'ok' });
    expect(p.ratio).toBeCloseTo(0.72, 10);
  });

  it('refunds reduce spending, splits count per category, transfers and card payments never count', () => {
    const { b, chk, sav, card } = ledger();
    const buy = b.entry({ type: 'expense', accountId: card.id, amountMinor: 10_000, date: '2026-12-02', splits: [{ categoryId: 'sys-dining', amountMinor: 7_000 }, { categoryId: 'sys-household', amountMinor: 3_000 }] });
    b.entry({ type: 'expense', accountId: card.id, amountMinor: 5_000, date: '2026-12-04', categoryId: 'sys-dining' });
    const ref = b.entry({ type: 'expense', accountId: chk.id, amountMinor: 2_000, date: '2026-12-05', categoryId: 'sys-dining' });
    b.entry({ type: 'refund', accountId: chk.id, amountMinor: 2_000, date: '2026-12-06', categoryId: 'sys-dining', refundOfId: ref.id });
    b.transfer({ fromAccountId: chk.id, toAccountId: card.id, amountMinor: 15_000, date: '2026-12-20' }); // card payment
    b.transfer({ fromAccountId: chk.id, toAccountId: sav.id, amountMinor: 50_000, date: '2026-12-21' }); // to savings
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 9_999, date: '2026-12-22', categoryId: 'sys-dining', status: 'pending' });
    expect(buy).toBeTruthy();
    const byCat = spendingByCategory(b.state, DEC, 'USD');
    expect(byCat.get('sys-dining')).toBe(12_000);
    expect(byCat.get('sys-household')).toBe(3_000);
    expect(budgetProgress(budget({}), b.state, DEC)!.spentMinor).toBe(12_000);
    // An overall budget counts all spending, exactly as the reports do.
    const all = budgetProgress(budget({ categoryId: null, amount: 100_000 }), b.state, DEC)!;
    expect(all.spentMinor).toBe(15_000);
    expect(all.spentMinor).toBe(periodSummary(b.state, DEC, 'USD').spending);
  });

  it('a refund counts in the period it happened, not the purchase’s', () => {
    const { b, chk } = ledger();
    const buy = b.entry({ type: 'expense', accountId: chk.id, amountMinor: 6_000, date: '2026-11-28', categoryId: 'sys-dining' });
    b.entry({ type: 'refund', accountId: chk.id, amountMinor: 6_000, date: '2026-12-02', categoryId: 'sys-dining', refundOfId: buy.id });
    const nov = periodContaining('month', '2026-11-10', PREFS);
    expect(budgetProgress(budget({}), b.state, nov)!.spentMinor).toBe(6_000);
    const dec = budgetProgress(budget({}), b.state, DEC)!;
    expect(dec.spentMinor).toBe(-6_000);
    expect(dec.ratio).toBe(0);
    expect(dec.remainingMinor).toBe(31_000);
  });

  it('status: on track below 80%, near from 80% through exactly 100%, over above it', () => {
    expect(NEAR_LIMIT).toBe(0.8);
    expect(statusFor(19_999, 25_000)).toBe('ok');
    expect(statusFor(20_000, 25_000)).toBe('near');
    expect(statusFor(25_000, 25_000)).toBe('near');
    expect(statusFor(25_001, 25_000)).toBe('over');
  });

  it('month boundaries, leap days and a custom month start day', () => {
    const { b, chk } = ledger();
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 100, date: '2026-11-30', categoryId: 'sys-dining' });
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 200, date: '2026-12-01', categoryId: 'sys-dining' });
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 400, date: '2026-12-31', categoryId: 'sys-dining' });
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 800, date: '2027-01-01', categoryId: 'sys-dining' });
    expect(budgetProgress(budget({}), b.state, DEC)!.spentMinor).toBe(600);
    const leap = periodContaining('month', '2028-02-10', PREFS);
    expect(leap.end).toBe('2028-02-29');
    // Months that start on the 15th.
    const p15: PeriodPrefs = { weekStartsOn: 0, monthStartDay: 15 };
    const period = budgetPeriod(budget({}), '2026-12-01', p15);
    expect(period).toMatchObject({ start: '2026-11-15', end: '2026-12-14' });
    expect(budgetProgress(budget({}), b.state, period)!.spentMinor).toBe(300);
  });

  it('editing a monthly amount applies from this month on; earlier months keep theirs', () => {
    const amounts = withAmountFrom([{ effectiveFrom: '2026-10-01', amountMinor: 20_000 }], '2026-12-01', 30_000);
    const b = budget({ amounts });
    expect(budgetAmountFor(b, periodContaining('month', '2026-11-05', PREFS))).toBe(20_000);
    expect(budgetAmountFor(b, DEC)).toBe(30_000);
    expect(budgetAmountFor(b, periodContaining('month', '2026-09-05', PREFS))).toBeNull();
    // A second edit in the same month replaces, not stacks.
    expect(withAmountFrom(amounts, '2026-12-01', 35_000)).toEqual([{ effectiveFrom: '2026-10-01', amountMinor: 20_000 }, { effectiveFrom: '2026-12-01', amountMinor: 35_000 }]);
    const { b: book } = ledger();
    const hist = budgetHistory(b, book.state, '2026-12-15', PREFS, 6);
    expect(hist.map((h) => [h.period.start, h.amountMinor])).toEqual([['2026-12-01', 30_000], ['2026-11-01', 20_000], ['2026-10-01', 20_000]]);
  });

  it('custom-period budgets cover exactly their dates', () => {
    const { b, chk } = ledger();
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 50_000, date: '2026-12-10', categoryId: 'sys-travel' });
    b.entry({ type: 'expense', accountId: chk.id, amountMinor: 70_000, date: '2026-12-26', categoryId: 'sys-travel' });
    const trip = budget({ categoryId: 'sys-travel', period: 'custom', startDate: '2026-12-20', endDate: '2027-01-05', amounts: [{ effectiveFrom: '2026-12-20', amountMinor: 60_000 }] });
    const p = budgetProgress(trip, b.state, budgetPeriod(trip, '2026-12-27', PREFS))!;
    expect(p).toMatchObject({ spentMinor: 70_000, remainingMinor: -10_000, status: 'over' });
    expect(daysLeft(p.period, '2026-12-27')).toBe(10);
    expect(daysLeft(p.period, '2027-01-06')).toBe(0);
  });

  it('validation refuses zero amounts, income categories, duplicates and backwards dates', () => {
    const { b } = ledger();
    const ctx = { categories: b.state.categories, budgets: [budget({ id: 'existing' })] };
    const ok = { categoryId: 'sys-groceries', currencyCode: 'USD', period: 'monthly' as const, amountMinor: 40_000 };
    expect(validateBudget(ok, ctx)).toEqual({});
    expect(validateBudget({ ...ok, amountMinor: 0 }, ctx).amountMinor).toBeTruthy();
    expect(validateBudget({ ...ok, amountMinor: 12.5 }, ctx).amountMinor).toBeTruthy();
    expect(validateBudget({ ...ok, categoryId: 'sys-salary' }, ctx).categoryId).toMatch(/spending category/);
    expect(validateBudget({ ...ok, categoryId: 'sys-dining' }, ctx).categoryId).toMatch(/already has a monthly budget/);
    expect(validateBudget({ ...ok, categoryId: 'sys-dining' }, ctx, 'existing')).toEqual({});
    expect(validateBudget({ ...ok, period: 'custom', startDate: '2026-12-10', endDate: '2026-12-01' }, ctx).endDate).toBeTruthy();
  });
});

describe('savings goals are allocations, never income or spending', () => {
  const goal = (p: Partial<Goal> = {}): Goal => ({ id: 'g1', name: 'Emergency fund', targetMinor: 300_000, currencyCode: 'USD', targetDate: '2027-06-13', description: null, accountId: null, isArchived: false, createdAt: NOW, updatedAt: NOW, ...p });
  const c = (amountMinor: number, id = `c${amountMinor}`): GoalContribution => ({ id, goalId: 'g1', date: '2026-12-01', amountMinor, createdAt: NOW });

  it('progress, remaining and the monthly amount needed (an estimate)', () => {
    const p = goalProgress(goal(), [c(50_000), c(25_000), c(-15_000)], '2026-12-13');
    expect(p).toMatchObject({ savedMinor: 60_000, remainingMinor: 240_000, reached: false, overdue: false });
    expect(p.ratio).toBeCloseTo(0.2, 10);
    expect(monthsUntil('2026-12-13', '2027-06-13')).toBe(6);
    expect(p.perMonthMinor).toBe(40_000);
    expect(goalProgress(goal(), [c(300_000)], '2026-12-13')).toMatchObject({ reached: true, perMonthMinor: null, remainingMinor: 0 });
    expect(goalProgress(goal({ targetDate: '2026-12-01' }), [c(1_000)], '2026-12-13')).toMatchObject({ overdue: true, perMonthMinor: null });
    // Rounds up, so following the estimate never falls short.
    expect(goalProgress(goal({ targetMinor: 100_000, targetDate: '2027-03-13' }), [], '2026-12-13').perMonthMinor).toBe(33_334);
  });

  it('allocations add up per account without touching any balance', () => {
    const { b, sav } = ledger();
    const goals = [goal({ accountId: sav.id }), goal({ id: 'g2', accountId: sav.id }), goal({ id: 'g3' })];
    const contributions = [c(40_000), { ...c(10_000), goalId: 'g2' }, { ...c(5_000), goalId: 'g3' }];
    expect(allocatedByAccount(goals, contributions).get(sav.id)).toBe(50_000);
    // Goals live outside the journal: nothing in the ledger changed.
    expect(b.state.postings.some((p) => p.ledgerId === sav.id)).toBe(false);
  });

  it('validation: money stays in asset accounts of the same currency; withdrawals can’t exceed what’s set aside', () => {
    const { b, card, sav } = ledger();
    const accounts = b.state.accounts;
    expect(validateGoal({ name: 'Laptop', targetMinor: 150_000, currencyCode: 'USD', accountId: sav.id }, accounts)).toEqual({});
    expect(validateGoal({ name: '', targetMinor: 0, currencyCode: 'USD' }, accounts)).toMatchObject({ name: expect.any(String), targetMinor: expect.any(String) });
    expect(validateGoal({ name: 'Trip', targetMinor: 1, currencyCode: 'USD', accountId: card.id }, accounts).accountId).toMatch(/not a card or loan/);
    expect(validateGoal({ name: 'Trip', targetMinor: 1, currencyCode: 'EUR', accountId: sav.id }, accounts).accountId).toMatch(/in USD/);
    expect(validateContribution({ goalId: 'g1', date: '2026-12-13', amountMinor: -20_000 }, goal(), [c(10_000)]).amountMinor).toMatch(/more than is set aside/);
    expect(validateContribution({ goalId: 'g1', date: '2026-12-13', amountMinor: 0 }, goal(), []).amountMinor).toBeTruthy();
    expect(validateContribution({ goalId: 'g1', date: '2026-12-13', amountMinor: -10_000 }, goal(), [c(10_000)])).toEqual({});
  });
});

describe('plan integrity check (backup import)', () => {
  it('reports broken references without repairing anything', () => {
    const { b } = ledger();
    const data = {
      budgets: [budget({ categoryId: 'missing' }), budget({ id: 'b2', amounts: [] })],
      goals: [{ id: 'g1', name: 'Fund', targetMinor: 100, currencyCode: 'USD', isArchived: false, createdAt: NOW, updatedAt: NOW } as Goal],
      goalContributions: [{ id: 'c1', goalId: 'nope', date: '2026-12-01', amountMinor: 5, createdAt: NOW }, { id: 'c2', goalId: 'g1', date: '2026-12-01', amountMinor: -5, createdAt: NOW }],
      savedFilters: [{ id: 'f1', name: ' ', spec: {}, sortOrder: 0, createdAt: NOW, updatedAt: NOW }],
    };
    const before = JSON.stringify(data);
    const problems = checkPlanIntegrity(data, b.state).join('\n');
    expect(problems).toMatch(/budget b1: Choose a spending category/);
    expect(problems).toMatch(/budget b2: no amount/);
    expect(problems).toMatch(/goal contribution c1: its goal is missing/);
    expect(problems).toMatch(/goal g1: more taken out than was set aside/);
    expect(problems).toMatch(/saved filter f1: no name/);
    expect(JSON.stringify(data)).toBe(before);
    expect(checkPlanIntegrity({ budgets: [budget({})], goals: [], goalContributions: [], savedFilters: [] }, b.state)).toEqual([]);
    expect(customPeriod('2026-12-01', '2026-12-31').end).toBe('2026-12-31');
  });
});

describe('goal contribution links to transfers', () => {
  const goal = { id: 'g1', name: 'Fund', targetMinor: 100_000, currencyCode: 'USD', isArchived: false, createdAt: NOW, updatedAt: NOW } as Goal;
  const contrib = (entryId: string | null | undefined): GoalContribution => ({ id: 'c1', goalId: 'g1', date: '2026-12-01', amountMinor: 5_000, entryId, createdAt: NOW } as GoalContribution);
  const data = (c: GoalContribution) => ({ budgets: [], goals: [goal], goalContributions: [c], savedFilters: [] });

  it('accepts a link to an entry that exists (even one in the trash), a cleared link, and no link', () => {
    const { b, chk } = ledger();
    const e = b.entry({ type: 'expense', accountId: chk.id, amountMinor: 100, date: '2026-12-01', categoryId: 'sys-dining' });
    expect(checkPlanIntegrity(data(contrib(e.id)), b.state)).toEqual([]);
    e.deletedAt = NOW;
    expect(checkPlanIntegrity(data(contrib(e.id)), b.state)).toEqual([]);
    expect(checkPlanIntegrity(data(contrib(null)), b.state)).toEqual([]);
    expect(checkPlanIntegrity(data(contrib(undefined)), b.state)).toEqual([]);
  });

  it('reports a link to an entry that does not exist, and ignores the check when no entries are given', () => {
    const { b } = ledger();
    expect(checkPlanIntegrity(data(contrib('ghost')), b.state).join('\n')).toMatch(/goal contribution c1: its transfer is missing/);
    const { entries: _e, ...noEntries } = b.state;
    expect(checkPlanIntegrity(data(contrib('ghost')), noEntries)).toEqual([]);
  });

  it('clearing dangling links keeps every other field, and changes nothing when all links are good', () => {
    const { b, chk } = ledger();
    const e = b.entry({ type: 'expense', accountId: chk.id, amountMinor: 100, date: '2026-12-01', categoryId: 'sys-dining' });
    const keep = contrib(e.id), drop = { ...contrib('ghost'), id: 'c2' };
    const r = clearDanglingContributionLinks([keep, drop], b.state.entries);
    expect(r.cleared).toBe(1);
    expect(r.list[0]).toBe(keep);
    expect(r.list[1]).toMatchObject({ id: 'c2', goalId: 'g1', amountMinor: 5_000, date: '2026-12-01', entryId: null });
    expect(clearDanglingContributionLinks([keep], b.state.entries).cleared).toBe(0);
  });
});


it('filters flexible budgets without changing spending reports', () => {
  const { b, chk, card } = ledger();
  const purchase = {type:'expense' as const, accountId:chk.id, date:'2026-12-03', amountMinor:500, categoryId:'sys-dining'};
  b.entry({...purchase,assignedBudget:'b1'});
  b.entry({...purchase,categoryId:'sys-household'});
  b.entry({...purchase,accountId:card.id});
  b.entry({...purchase,excludeBudget:true});
  const rules = {name:'Trip',accounts:[chk.id],categories:['sys-dining','sys-household'],manual:false,exclude:false};
  const limit = {...budget({categoryId:null}),rules};
  expect(budgetProgress(limit,b.state,DEC)?.spentMinor).toBe(1000);
  expect(budgetProgress({...limit,rules:{...rules,manual:true}},b.state,DEC)?.spentMinor).toBe(500);
  expect(budgetProgress({...limit,rules:{...rules,exclude:true}},b.state,DEC)?.spentMinor).toBe(0);
  expect(budgetProgress(budget({categoryId:null}),b.state,DEC)?.spentMinor).toBe(1500);
  expect(periodSummary(b.state,DEC,'USD').spending).toBe(2000);
  const weekly = {...limit,period:'custom' as const,startDate:'2026-12-01',endDate:'2026-12-07',rules:{...rules,repeat:true}};
  expect(budgetPeriod(weekly,'2026-12-16',PREFS)).toMatchObject({start:'2026-12-15',end:'2026-12-21'});
});

it('rule budgets separate future purchases and chart only eligible posted spending',()=>{
  const {b,chk,card}=ledger();
  const plan={...budget({categoryId:null}),rules:{name:'Dining',accounts:[chk.id],categories:['sys-dining'],exclude:false,manual:false}};
  for(const [id,date] of [[chk.id,'2026-12-01'],[card.id,'2026-12-02'],[chk.id,'2026-12-18']] as const)
    b.entry({type:'expense',accountId:id,amountMinor:15000,date,categoryId:'sys-dining'});
  const p=budgetRows([plan],b.state,'2026-12-10',PREFS).rows[0]!;
  expect(p).toMatchObject({spentMinor:15000,laterMinor:15000,remainingMinor:10000,status:'ok'});
  expect([...budgetDays(b.state,p,'2026-12-10')]).toEqual([['2026-12-01',15000]]);
});
