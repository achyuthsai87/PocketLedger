import { describe, expect, it } from 'vitest';
import initSqlJs from 'sql.js';
import { createCheckedBackup, readData } from '@/data/backup';
import { PocketLedgerDB } from '@/data/db';
import { readCashew } from '@/data/import/cashew';
import { commitImport } from '@/data/import/commit';
import { suggest } from '@/data/import/fields';
import { parseText, readSQLite, type Tables } from '@/data/import/files';
import { columns, planImport } from '@/data/import/plan';
import { at, cashewFile, sample, transfer, tx, type CashewRow } from '../fixtures/cashew';

const SQL = await initSqlJs();
function plan(tables: Tables, currency = 'USD') {
  const c = readCashew(tables)!;
  return planImport(c.tables,{ table: 'transactions', mapping: suggest(columns(c.tables.get('transactions')!)), currency, minor: false, fallback: '' },c.notes,c.notices);
}
const file = (rows: CashewRow[]) => { const f = cashewFile(SQL,rows); return { p: plan(readSQLite(SQL,f.bytes)), shown: f.shown }; };
const balances = (p: ReturnType<typeof plan>) => Object.fromEntries(p.state.accounts.map(a => [a.name,p.balances.get(a.id)]));
const find = (p: ReturnType<typeof plan>, text: string) => p.state.entries.find(e => (e.merchant || e.payer || e.description) === text);

describe('Cashew data file', () => {
  it('keeps every balance, date, transfer and note, and says what it leaves out', () => {
    const { p, shown } = file(sample());
    expect(balances(p)).toEqual({ Bank: 303575, Cash: 20000, Euro: 9322 });
    expect(shown.Bank).toBeCloseTo(3035.75);
    expect(p.reconciled).toBe(3);
    expect(p.state.entries.filter(e => e.kind === 'transfer')).toHaveLength(2);
    expect(find(p,'Latte')).toMatchObject({ kind: 'expense', date: '2026-12-03', notes: 'with Sam\nSubcategory: Coffee' });
    expect(find(p,'December pay')).toMatchObject({ kind: 'income' });
    for (const d of ['Starting balance','Lent to Sam','Instalment']) expect(find(p,d)?.kind).toBe('adjustment');
    expect(find(p,'Instalment')!.notes).toContain('Loan: Car loan');
    for (const d of ['Repaid','Next month']) expect(find(p,d)).toBeUndefined();
    expect(p.leftOut).toBe(2);
    expect(p.state.categories.map(c => c.name).sort()).toEqual(['Dining','Salary']);
    expect(p.excluded.join(' · ')).toMatch(/1 category without transactions.*goals and long-term loans.*app settings.*Empty account Coins/);
    expect(p.notices.join(' · ')).toMatch(/2 transfers joined.*1 amount had.*2 open loan records.*1 settled loan left out/);
  });
  it('joins older transfers without a link, but never guesses or joins unequal ones', () => {
    expect(file(transfer('0','w-cash',5,5,1,false)).p.state.entries.map(e => e.kind)).toEqual(['transfer']);
    const wrong = file(transfer('0','w-cash',5,6,1));
    expect(wrong.p.state.entries.map(e => e.kind)).toEqual(['adjustment','adjustment']);
    expect(balances(wrong.p)).toMatchObject({ Bank: -500, Cash: 600 });
    const [into,out] = transfer('0','w-eur',5,4,1,false) as [CashewRow,CashewRow];
    const unclear = file([into,out,{ ...into, transaction_pk: 'other', amount: 3 }]);
    expect(balances(unclear.p)).toMatchObject({ Bank: -500, Euro: 700 });
  });
  it('explains fractions Cashew adds up but doesn’t show, and ignores deleted accounts', () => {
    const { p } = file([tx(-0.333),tx(-0.333),tx(-0.333),tx(-0.333),tx(-9,{ wallet_fk: 'gone' })]);
    expect(balances(p).Bank).toBe(-132);
    expect(p.notices.join()).toMatch(/Bank comes to -1\.32; Cashew may show -1\.33.*4 amounts/);
    expect(p.excluded.join()).toContain('1 transaction of deleted accounts');
  });
  it('refuses an account in an unsupported currency instead of changing its money', () => {
    expect(() => file([tx(1,{ wallet_fk: 'w-btc' })])).toThrow(/BTC/);
    expect(() => file([])).toThrow(/no transactions/);
  });
  it('matches Cashew’s own totals for many random files', () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let f = 0; f < 60; f++) {
      const rows: CashewRow[] = [];
      for (let i = 0; i < 60; i++) {
        const w = ['0','w-cash','w-eur'] as const, from = rnd(3), cents = (rnd(999999) + 1) / 100;
        if (rnd(4) === 0) rows.push(...transfer(w[from]!,w[(from + 1 + rnd(2)) % 3]!,cents,cents,1 + rnd(3),!!rnd(2)));
        else rows.push(tx(rnd(2) ? cents : -cents,{ wallet_fk: w[from]!, category_fk: ['0','1','2'][rnd(3)]!, paid: rnd(5) ? 1 : 0, type: rnd(4) ? null : rnd(5), date_created: at(1 + rnd(28),rnd(24),rnd(60)), sub_category_fk: rnd(3) ? null : '1a' }));
      }
      const { p, shown } = file(rows);
      for (const a of p.state.accounts) expect(p.balances.get(a.id)).toBe(Math.round(shown[a.name]! * 100));
    }
  });
  it('saves, and the result can be backed up', async () => {
    const db = new PocketLedgerDB('import-cashew');
    try {
      await db.open();
      const { p } = file(sample());
      await commitImport(db,p);
      expect((await readData(db)).entries).toHaveLength(p.count);
      await createCheckedBackup(db,'test');
    } finally { await db.delete(); }
  });
});

describe('Cashew CSV', () => {
  const head = 'account,amount,currency,title,note,date,income,type,category name,subcategory name,color,icon,emoji,budget,objective\r\n';
  const csv = (rows: string) => parseText(head + rows,'cashew-2026.csv');
  it('reads it like the data file', () => {
    const p = plan(csv([
      'Bank,1000.0,USD,Start,,2026-12-01 08:00:31.000,true,null,Balance Correction,,,charts.png,,,',
      'Bank,-4.75,USD,Latte,"with Sam, late",2026-12-03 23:59:59.123456,false,null,Dining,Coffee,0xff,a.png,,,Holiday',
      'Cash,200.0,USD,Cash Transfer In,"Transferred Balance\nBank → Cash",2026-12-04 09:30:31.000,true,null,Balance Correction,,,,,,',
      'Bank,-200.0,USD,Bank Transfer Out,"Transferred Balance\nBank → Cash",2026-12-04 09:30:30.000,false,null,Balance Correction,,,,,,',
      'Euro,90.0,EUR,In,"Transferred Balance\nBank → Euro",2026-12-05 09:30:31.000,true,null,My corrections,,,,,,',
      'Bank,-100.0,USD,Out,"Transferred Balance\nBank → Euro",2026-12-05 09:30:30.000,false,null,My corrections,,,,,,',
      'Bank,-50.0,USD,Lent,,2026-12-06 09:30:30.000,false,TransactionSpecialType.credit,Dining,,,,,,',
      'Bank,-9.99,USD,Music,home → work,2026-12-07 09:30:30.000,false,TransactionSpecialType.subscription,Dining,,,,,,',
    ].join('\r\n')));
    expect(balances(p)).toEqual({ Bank: 63526, Cash: 20000, Euro: 9000 });
    expect(p.state.entries.map(e => e.kind)).toEqual(['adjustment','expense','transfer','transfer','adjustment','expense']);
    expect(find(p,'Latte')).toMatchObject({ date: '2026-12-03', notes: 'with Sam, late\nSubcategory: Coffee' });
    expect(p.excluded.join()).toMatch(/leaves out of its CSV.*Unused transaction columns: goal/);
  });
  it('leaves other files, and a CSV changed in a spreadsheet, to the usual matching', () => {
    expect(readCashew(parseText('date,amount\n2026-12-01,1','x.csv'))).toBeNull();
    expect(readCashew(csv('Bank,1,USD,a,,12/1/2026,true,null,Dining,,,,,,'))).toBeNull();
  });
});
