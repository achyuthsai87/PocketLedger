import { describe, expect, it } from 'vitest';
import initSqlJs from 'sql.js';
import { prepare, type Answers } from '@/data/import/auto';
import { openExport } from '@/data/import/open';
import { samples } from '../fixtures/apps';
import { cashewFile, transfer, tx } from '../fixtures/cashew';

const run = async (data: string | Uint8Array | object, a: Partial<Answers> = {}, file = data instanceof Uint8Array || typeof data === 'string' ? 'My bank.csv' : 'data.json') => {
  const bytes = data instanceof Uint8Array ? data : new TextEncoder().encode(typeof data === 'string' ? data : JSON.stringify(data));
  const r = prepare(await openExport(bytes,file,() => initSqlJs()),{ currency: 'INR', ...a });
  if ('question' in r) return { ask: r.question, balances: undefined, kinds: undefined, plan: undefined };
  return { ask: undefined, plan: r.plan, balances: Object.fromEntries(r.plan.state.accounts.map(x => [x.name,r.plan.balances.get(x.id)])), kinds: r.plan.state.entries.map(e => e.kind) };
};

describe('importing without matching columns', () => {
  it.each(samples.map(s => [s.app || 'Toshl',s.file,s] as const))('%s (%s): nothing to fill in', async (_a,_f,s) => {
    let r = await run(s.text,{},s.file);
    // The only questions any of them may need: a date like 06/12/2026, and which money “$” is.
    const asked: string[] = [];
    const answers: Partial<Answers> = {};
    while (r.ask) {
      asked.push(r.ask.kind);
      if (r.ask.kind === 'dateOrder') answers.dateOrder = s.options!.dateOrder;
      else if (r.ask.kind === 'currency') answers.currency = 'USD';
      else throw Error('Asked about ' + r.ask.kind);
      r = await run(s.text,answers,s.file);
    }
    expect(new Set(asked).size).toBe(asked.length);
    expect(r.balances).toEqual(s.balances);
  });
  it('reads a Cashew data file with no questions at all', async () => {
    const { bytes } = cashewFile(await initSqlJs(),[tx(1000,{ category_fk: '0' }),tx(-4.75),...transfer('0','w-cash',200,200,4)]);
    expect((await run(bytes,{},'cashew.sql')).balances).toMatchObject({ Bank: 79525, Cash: 20000 });
  });
  it('links accounts and categories kept in separate tables', async () => {
    const r = await run({
      accounts: [{ id: 0, name: 'HDFC', currency: 'INR', color: 5 },{ id: 1, name: 'Cash', currency: 'INR', color: 6 }],
      categories: [{ id: 1, name: 'Food' },{ id: 2, name: 'Pay' }],
      records: [
        { id: 1, account_fk: 0, category_fk: 2, value: 5000, created_at: '2026-01-02', kind: 'income', remark: 'x' },
        { id: 2, account_fk: 0, category_fk: 1, value: 120.5, created_at: '2026-01-03', kind: 'expense', remark: 'y' },
      ],
    });
    expect(r.balances).toEqual({ HDFC: 487950, Cash: 0 });
    expect(r.plan!.state.categories.map(c => c.name).sort()).toEqual(['Food','Pay']);
  });
  it('puts separate expense and income lists together', async () => {
    const r = await run({ expenses: [{ id: 1, date: '2026-01-02', amount: 50, account: 'Cash' }], incomes: [{ id: 1, date: '2026-01-01', amount: 80, account: 'Cash' }] });
    expect(r.balances).toEqual({ Cash: 3000 });
    expect(r.kinds!.sort()).toEqual(['expense','income']);
  });
  it('reads a bank statement and names the account after the file', async () => {
    const r = await run('Txn Date,Narration,Withdrawal Amt.,Deposit Amt.,Closing Balance\n13/01/2026,UPI,"1,250.00",,8750.00\n14/01/2026,NEFT,,500.00,9250.00');
    expect(r.balances).toEqual({ 'My bank': -75000 });
    expect(r.plan!.assumedCurrency).toBe(true);
  });
  it('reads headings with a currency, and headings in other languages', async () => {
    expect((await run('Date,Amount (INR),Details\n2026-01-01,-5.00,Tea')).balances).toEqual({ 'My bank': -500 });
    expect((await run('Fecha;Importe;Categoría;Cuenta\n13/01/2026;-5,00;Comida;Banco',{ currency: 'EUR' })).balances).toEqual({ Banco: -500 });
  });
});

describe('questions', () => {
  it('shows both dates, and settles with the answer', async () => {
    const text = 'date,amount\n01/01/2026,-1\n03/04/2026,-5';
    expect((await run(text)).ask).toEqual({ kind: 'dateOrder', sample: '03/04/2026', options: [{ order: 'dmy', date: '2026-04-03' },{ order: 'mdy', date: '2026-03-04' }] });
    expect((await run(text,{ dateOrder: 'dmy' })).plan!.last).toBe('2026-04-03');
  });
  it('doesn’t ask when either reading gives the same day', async () => {
    expect((await run('date,amount\n01/01/2026,-1\n02/02/2026,-5')).plan!.last).toBe('2026-02-02');
  });
  it('asks how to read 1,250', async () => {
    expect((await run('date;amount\n2026-01-01;-1,250')).ask).toEqual({ kind: 'decimal', sample: '1,250' });
  });
  it('asks once about every unknown type, with an example', async () => {
    const text = 'date,amount,type,title\n2026-01-01,5,0,Tea\n2026-01-01,6,0,Milk\n2026-01-02,9,1,Pay';
    expect((await run(text)).ask).toEqual({ kind: 'types', values: [{ value: '0', count: 2, example: 'Tea · 5' },{ value: '1', count: 1, example: 'Pay · 9' }] });
    expect((await run(text,{ types: { 0: 'expense', 1: 'income' } })).balances).toEqual({ 'My bank': -200 });
  });
  it('never takes unsigned amounts for income without asking', async () => {
    const text = 'date,amount,title\n2026-01-01,5,Tea\n2026-01-02,6,Milk';
    expect((await run(text)).ask).toEqual({ kind: 'direction', examples: ['Tea · 5','Milk · 6'] });
    expect((await run(text,{ direction: 'expense' })).balances).toEqual({ 'My bank': -1100 });
  });
  it('asks which column is the amount only when several could be', async () => {
    const text = 'date,cost,price\n2026-01-01,-5.50,-6.00';
    const { ask } = await run(text);
    expect(ask).toMatchObject({ kind: 'column', field: 'amount', options: [{ column: 'cost' },{ column: 'price' }] });
    expect((await run(text,{ columns: { amount: 'cost' } })).balances).toEqual({ 'My bank': -550 });
  });
  it('shows balances that don’t add up, then lets them through', async () => {
    const data = { accounts: [{ id: 1, name: 'Bank', currency: 'INR', balance: 99 }], transactions: [{ id: 1, date: '2026-01-01', amount: -5, account_id: 1 }] };
    expect((await run(data)).ask).toMatchObject({ kind: 'balances' });
    expect((await run(data,{ ignoreBalances: true })).balances).toEqual({ Bank: -500 });
  });
  it('says plainly when a file has no transactions', async () => {
    await expect(run('name,colour\nFood,red')).rejects.toThrow(/look for “Export”/);
  });
});
