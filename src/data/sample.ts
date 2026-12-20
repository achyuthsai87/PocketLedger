import { addDays, addMonths, DEFAULT_PERIOD_PREFS, parts, makeDate, type ISODate } from '@/domain/dates';
import type { PocketLedgerDB } from './db';
import * as repo from './repo';
import { addContribution, saveBudget, saveGoal } from './plans';

/**
 * Clearly labelled example data for exploring the app. Every sample
 * account is named "Sample …" and flagged, and "Remove sample data"
 * deletes them with all their entries. All entries go through the same
 * validated use cases as real ones.
 */
export async function loadSampleData(db: PocketLedgerDB, today: ISODate, currency: string): Promise<void> {
  // Publish the entire example ledger at once so observers never see partial balances.
  await db.transaction('rw', db.tables, () => writeSample(db, today, currency));
}

async function writeSample(db: PocketLedgerDB, today: ISODate, currency: string) {
  const start = addMonths(makeDate(parts(today).y, parts(today).m, 1), -2);
  const s = { isSample: true };
  const chk = await repo.createAccount(db, { name: 'Sample Checking', accountType: 'checking', currencyCode: currency, openingBalanceMinor: 245_000, openingDate: start, institutionLabel: 'Example Bank' }, s);
  const sav = await repo.createAccount(db, { name: 'Sample Savings', accountType: 'savings', currencyCode: currency, openingBalanceMinor: 500_000, openingDate: start, institutionLabel: 'Example Bank' }, s);
  const card = await repo.createAccount(db, {
    name: 'Sample Visa', accountType: 'credit_card', currencyCode: currency, openingBalanceMinor: -32_000, openingDate: start, institutionLabel: 'Example Card Co.',
    debt: { last4: '0000', creditLimits: [{ effectiveDate: start, limitMinor: 300_000 }], aprBp: 2499, minimumPaymentMinor: 3_500, paymentDueDay: 25, statementCloseDay: 28 },
  }, s);
  const loan = await repo.createAccount(db, {
    name: 'Sample Car loan', accountType: 'auto_loan', currencyCode: currency, openingBalanceMinor: -840_000, openingDate: start, institutionLabel: 'Example Credit Union',
    debt: { aprBp: 690, minimumPaymentMinor: 28_500, originalAmountMinor: 1_200_000, paymentFrequency: 'monthly', nextPaymentDate: addDays(start, 14), interestMethod: 'monthly_apr' },
  }, s);
  const add = (d: Parameters<typeof repo.addEntry>[1]) => (d.date <= today ? repo.addEntry(db, d) : Promise.resolve(''));
  for (let m = 0; m < 3; m++) {
    const mStart = addMonths(start, m);
    const day = (n: number) => addDays(mStart, n);
    await add({ type: 'income', accountId: chk, amountMinor: 182_000, date: day(0), categoryId: 'sys-salary', payer: 'Example Employer' });
    await add({ type: 'income', accountId: chk, amountMinor: 182_000, date: day(14), categoryId: 'sys-salary', payer: 'Example Employer' });
    await add({ type: 'expense', accountId: chk, amountMinor: 95_000, date: day(1), categoryId: 'sys-housing', merchant: 'Example Apartments' });
    await add({ type: 'expense', accountId: card, amountMinor: 8_540 + m * 311, date: day(3), categoryId: 'sys-groceries', merchant: 'Corner Market' });
    await add({ type: 'expense', accountId: card, amountMinor: 3_275, date: day(6), categoryId: 'sys-dining', merchant: 'Noodle Bar' });
    await add({ type: 'expense', accountId: card, amountMinor: 1_599, date: day(9), categoryId: 'sys-subscriptions', merchant: 'Music Stream' });
    await add({ type: 'expense', accountId: chk, amountMinor: 6_400, date: day(11), categoryId: 'sys-transport', merchant: 'City Transit' });
    await add({ type: 'expense', accountId: card, amountMinor: 6_000, date: day(17), splits: [{ categoryId: 'sys-groceries', amountMinor: 4_200 }, { categoryId: 'sys-household', amountMinor: 1_800 }], merchant: 'Big Box Store' });
    if (day(20) <= today) await repo.addTransfer(db, { fromAccountId: chk, toAccountId: sav, amountMinor: 30_000, date: day(20) });
    if (day(14) <= today) await repo.addTransfer(db, { fromAccountId: chk, toAccountId: loan, amountMinor: 23_670, interestMinor: 4_830, date: day(14) });
  }
  const lastClose = addMonths(start, 1);
  const st = await repo.saveStatement(db, { accountId: card, statementDate: addDays(lastClose, 27), statementBalanceMinor: 51_216, minimumPaymentMinor: 3_500, dueDate: addMonths(addDays(lastClose, 27), 1, 25), interestChargedMinor: 640 });
  const stDate = addDays(lastClose, 27);
  if (stDate <= today) {
    await add({ type: 'expense', accountId: card, amountMinor: 640, date: stDate, categoryId: 'sys-interest', notes: 'Statement interest' });
    if (addDays(stDate, 5) <= today) await repo.addTransfer(db, { fromAccountId: chk, toAccountId: card, amountMinor: 20_000, date: addDays(stDate, 5), statementId: st });
  }
  // A budget and a goal, so Budget isn't empty while exploring. The flags are written inside the same transaction.
  const budget = await saveBudget(db, { categoryId: 'sys-groceries', currencyCode: currency, period: 'monthly', amountMinor: 25_000, notes: repo.SAMPLE_NOTE }, { today, prefs: DEFAULT_PERIOD_PREFS });
  const goal = await saveGoal(db, { name: 'Sample trip', targetMinor: 200_000, currencyCode: currency, accountId: sav, description: repo.SAMPLE_NOTE });
  await db.budgets.update(budget, { isSample: true });
  await db.goals.update(goal, { isSample: true });
  await addContribution(db, { goalId: goal, date: today, amountMinor: 60_000 });
  await repo.updateSettings(db, { onboarded: true });
}
