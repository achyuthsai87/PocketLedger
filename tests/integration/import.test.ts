import { expect, it, vi } from 'vitest';
import initSqlJs from 'sql.js';
import { PocketLedgerDB } from '@/data/db';
import { readData } from '@/data/backup';
import { undoFromSafetySnapshot } from '@/data/safety';
import { parseText, readSQLite, type Tables } from '@/data/import/files';
import { suggest } from '@/data/import/fields';
import { columns, planImport } from '@/data/import/plan';
import { commitImport } from '@/data/import/commit';

const dump = `PRAGMA foreign_keys=OFF;
BEGIN TRANSACTION;
CREATE TABLE accounts (id INTEGER PRIMARY KEY,name TEXT,currency TEXT,opening_balance TEXT,balance TEXT);
INSERT INTO accounts VALUES (1,'Wallet','USD','100','108.25'),(2,'Bank','USD','0','10');
CREATE TABLE categories (id INTEGER PRIMARY KEY,name TEXT);
INSERT INTO categories VALUES(1,'Books');
CREATE TABLE transactions (id INTEGER,account_id INTEGER,date TEXT,type TEXT,amount TEXT,to_account_id INTEGER,category_id INTEGER,notes TEXT);
INSERT INTO transactions VALUES (1,1,'2025-02-03','expense','1.75',NULL,1,'O''Brien; books'),
(2,1,'2025-02-01','income','20',NULL,NULL,NULL),(3,1,'2025-02-02','transfer','10',2,NULL,NULL);
COMMIT;`;
function plan(tables: Tables) {
  return planImport(tables,{ table:'transactions', mapping:suggest(columns(tables.get('transactions')!)), currency:'USD', minor:false, fallback:'Imported' });
}

it('reads SQLite and SQL dumps with matching balances, dates, notes and linked records', async () => {
  const SQL = await initSqlJs();
  const source = new SQL.Database();
  source.run(dump);
  const file = source.export();
  source.close();
  for (const tables of [readSQLite(SQL,file),parseText(dump,'sample.sql')]) {
    const p = plan(tables);
    expect(p.count).toBe(3);
    expect([...p.balances.values()]).toEqual([10825,1000]);
    expect(p.reconciled).toBe(2);
    expect(p.state.categories[0]?.name).toBe('Books');
    expect(p.state.entries[0]?.notes).toBe("O'Brien; books");
    expect(p.state.accounts[0]?.openingDate).toBe('2025-02-01');
  }
});

it('reports excluded fields and repeated records in CSV and JSON', () => {
  for (const t of [parseText('date,amount,other\n2025-01-01,-1,x\n2025-01-01,-1,x','x.csv'),
    parseText(JSON.stringify(Array(2).fill({date:'2025-01-01',amount:-1,other:'x'})),'x.json')]) {
    const p = plan(t);
    expect(p.duplicates).toBe(1);
    expect(p.excluded.join()).toContain('other');
    expect([...p.balances.values()]).toEqual([-200]);
  }
});

it('blocks unsupported SQL, malformed records, missing links and balance mismatches', () => {
  expect(() => plan(parseText('date,amount,status\n2025-01-01,1,pending','x.csv'))).toThrow(/posted/);
  expect(() => parseText(dump+' DROP TABLE accounts;','x.sql')).toThrow();
  expect(() => plan(parseText(dump.replace('108.25','100'),'x.sql'))).toThrow(/mismatch/);
  expect(() => plan(parseText(dump.replace('1,1,','1,9,'),'x.sql'))).toThrow(/account/);
  expect(() => plan(parseText('date,amount\ninvalid,1\n2025-01-01,1.1234','x.csv'))).toThrow(/Record 1:.*\nRecord 2:/);
});

it('preserves existing records, prevents a repeat import and supports undo after a write failure', async () => {
  const db = new PocketLedgerDB('import-test');
  try {
    await db.open();
    const before = await readData(db);
    const p = plan(parseText(dump,'x.sql'));
    const fail = vi.spyOn(db.postings,'bulkAdd').mockRejectedValueOnce(Error('full'));
    await expect(commitImport(db,p)).rejects.toThrow();
    fail.mockRestore();
    expect(await readData(db)).toEqual(before);
    await commitImport(db,p);
    expect(await db.entries.count()).toBe(4);
    await expect(commitImport(db,p)).rejects.toThrow(/already exists/);
    await undoFromSafetySnapshot(db);
    expect((await readData(db)).accounts).toEqual(before.accounts);
    expect(await db.entries.count()).toBe(0);
  } finally { await db.delete(); }
});

it('keeps every row and minor unit in a 5,000-record export', () => {
  const lines = Array.from({ length: 5000 }, (_, i) => `${i},2025-01-01,0.01,Row ${i}`);
  const p = plan(parseText('id,date,amount,notes\n' + lines.join('\n'),'x.csv'));
  expect(p.state.entries).toHaveLength(5000);
  expect(p.state.postings).toHaveLength(10000);
  expect(p.state.entries.at(-1)?.notes).toBe('Row 4999');
  expect([...p.balances.values()]).toEqual([5000]);
});
