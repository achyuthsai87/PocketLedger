import { describe, expect, it } from 'vitest';
import initSqlJs from 'sql.js';
import { createCheckedBackup, readData } from '@/data/backup';
import { PocketLedgerDB } from '@/data/db';
import { prepare } from '@/data/import/auto';
import { commitImport } from '@/data/import/commit';
import { openExport } from '@/data/import/open';
import { kindFromName, withTypes, type Plan } from '@/data/import/plan';
import { frequencyOf, planRepeats, type Repeat } from '@/data/import/repeats';
import { buildItems } from '@/features/transactions/items';
import { expenseCharges } from '@/domain/purchases';
import type { Account, Category } from '@/domain/types';
import { cashewFile, transfer, tx, type CashewRow } from '../fixtures/cashew';

const SQL = await initSqlJs();
const next = (days: number) => Math.floor(Date.now() / 1000) + days * 86400;
const repeat = (amount: number, name: string, unit: number, every: number, extra: CashewRow = {}) =>
  tx(amount,{ name, type: 2, paid: 0, reoccurrence: unit, period_length: every, date_created: next(5), ...extra });
async function read(rows: CashewRow[]): Promise<Plan> {
  const opened = await openExport(cashewFile(SQL,rows).bytes,'cashew.sql',async () => SQL);
  const p = prepare(opened,{ currency: 'USD' });
  if (!('plan' in p)) throw Error('asked ' + p.question.kind);
  return p.plan;
}
const named = (p: Plan, name: string) => p.state.accounts.find(a => a.name === name)!;

describe('account types', () => {
  it.each([
    ['Cash','cash'],['HDFC Credit Card','credit_card'],['Debit card','checking'],['My Savings','savings'],['Home loan','other_debt'],['Zerodha stocks','investment'],
    ['Credit Union','checking'],['Gift card',null],['Cashew','' as never],['HDFC',null],['Discard',null],
  ])('reads %s as %s', (name,kind) => expect(kindFromName(name)).toBe(kind || null));

  it('asks about an account below zero that nothing names, and saves the answer', async () => {
    const p = await read([tx(-50,{ name: 'Shoes' }),tx(100,{ name: 'Gift', wallet_fk: 'w-cash', category_fk: '2' })]);
    expect(named(p,'Cash').accountType).toBe('cash');
    // "Bank" says what it is, even overdrawn.
    expect(p.askType).toEqual([]);
    const q = await read([tx(-50,{ wallet_fk: 'w-eur' })]);
    expect(q.askType).toEqual([named(q,'Euro').id]);
    const chosen = withTypes(q,{ Euro: 'credit_card' });
    expect(chosen.askType).toEqual([]);
    const db = new PocketLedgerDB('types');
    await commitImport(db,chosen);
    expect((await db.accounts.toArray()).find(a => a.name === 'Euro')!.accountType).toBe('credit_card');
    await createCheckedBackup(db,'test'); // throws if anything doesn't add up
    await db.delete();
  });
});

describe('titles', () => {
  it('imports a short title as the merchant or payer', async () => {
    const p = await read([tx(-20,{ name: 'Chai' }),tx(900,{ name: 'December pay', category_fk: '2' })]);
    expect(p.state.entries.find(e => e.kind === 'expense')).toMatchObject({ merchant: 'Chai', description: null });
    expect(p.state.entries.find(e => e.kind === 'income')).toMatchObject({ payer: 'December pay', description: null });
  });
  it('shows and groups entries imported before by their title', async () => {
    const p = await read([tx(-20,{ name: 'Chai' })]);
    const state = { ...p.state, entries: p.state.entries.map(e => ({ ...e, merchant: null, description: 'Chai' })) };
    expect(expenseCharges(state,'USD','2030-01-01')[0]!.merchant).toBe('Chai');
    const L = { state, accountsById: new Map(state.accounts.map(a => [a.id,a])), categoriesById: new Map(state.categories.map(c => [c.id,c])), settings: { locale: 'en-US' } };
    expect(buildItems(L as never)[0]!.title).toBe('Chai');
  });
});

describe('repeating payments', () => {
  it('reads Cashew’s intervals and names what Plan can’t repeat', async () => {
    const p = await read([
      tx(-10,{ name: 'Tea' }),
      repeat(-1200,'House Rent',3,1), repeat(3000,'Salary',3,1,{ category_fk: '2' }), repeat(-15,'Netflix',3,1,{ type: 1 }),
      repeat(-90,'Insurance',4,1), repeat(-5,'Paper',1,7), repeat(-60,'Gym',3,3),
      repeat(-7,'Milk',1,1), repeat(-8,'Skipped',3,1,{ skip_paid: 1 }), repeat(-9,'Paid one',3,1,{ paid: 1 }),
    ]);
    expect(p.rules.map(r => [r.name,r.kind,r.amountMinor,r.frequency,r.isSubscription])).toEqual([
      ['House Rent','expense',120000,'monthly',false],['Salary','income',300000,'monthly',false],['Netflix','expense',1500,'monthly',true],
      ['Insurance','expense',9000,'yearly',false],['Paper','expense',500,'weekly',false],['Gym','expense',6000,'quarterly',false],
    ]);
    expect(p.excluded.join('\n')).toContain('Repeating “Milk”: repeats every day, which Plan can’t do');
    expect(p.count).toBe(2);
    const db = new PocketLedgerDB('repeats');
    await commitImport(db,p);
    expect(await db.recurring.count()).toBe(6);
    const saved = await readData(db);
    for (const r of saved.recurring) expect(saved.categories.some(c => c.id === r.categoryId)).toBe(true);
    await createCheckedBackup(db,'test'); // throws if anything doesn't add up
    await db.delete();
  });
  it('joins a repeating transfer and says when a type change rules one out', async () => {
    const halves = transfer('0','w-cash',50,50,4).map(r => ({ ...r, type: 2, paid: 0, reoccurrence: 3, period_length: 1, date_created: next(3) }));
    const p = await read([tx(100,{ wallet_fk: 'w-cash', category_fk: '2' }),...halves,repeat(40,'Allowance',2,2,{ wallet_fk: 'w-cash', category_fk: '2' })]);
    expect(p.rules.map(r => [r.kind,r.frequency,r.amountMinor])).toEqual([['transfer','monthly',5000],['income','biweekly',4000]]);
    expect(p.rules[0]!.toAccountId).toBe(named(p,'Cash').id);
    const card = withTypes(p,{ Cash: 'credit_card' });
    expect(card.rules).toHaveLength(1);
    expect(card.excluded.at(-1)).toContain('Allowance');
  });
  it('asks about one overdue date, not every date since, and keeps the day of the month', () => {
    const accounts = [{ id: 'a', name: 'Bank', accountType: 'checking', currencyCode: 'INR', isArchived: false }] as Account[];
    const categories = [{ id: 'c', type: 'expense' }] as Category[];
    const run = (r: Partial<Repeat>) => planRepeats([{ title: 'Rent', category: 'Home', note: '', amount: '-19000.00', accountId: 'a', date: '2026-01-31', unit: 'month', every: 1, subscription: false, ...r }],
      { accounts, categories, account: () => accounts[0], category: () => 'c', today: '2026-12-25', meta: { now: '2026-12-25T00:00:00Z', newId: () => 'r' } });
    expect(run({}).rules[0]).toMatchObject({ startDate: '2026-10-31', amountMinor: 1900000 });
    expect(run({ date: '2027-01-05' }).rules[0]!.startDate).toBe('2027-01-05');
    expect(run({ endDate: '2025-01-01' }).excluded[0]).toContain('already ended');
    expect(run({ unit: '', every: 0 }).excluded[0]).toContain('doesn’t say how often');
    expect(run({ correction: true }).excluded[0]).toContain('balance correction');
    expect(frequencyOf('month',2)).toBeNull();
    expect(frequencyOf('month',12)).toBe('yearly');
  });
});
