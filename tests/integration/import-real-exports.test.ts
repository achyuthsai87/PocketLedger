import { afterEach, describe, expect, it, vi } from 'vitest';
import initSqlJs from 'sql.js';
import { PocketLedgerDB } from '@/data/db';
import { readData } from '@/data/backup';
import { commitImport } from '@/data/import/commit';
import { decodeText, parseText, readSQLite, type Tables } from '@/data/import/files';
import { suggest } from '@/data/import/fields';
import { columns, planImport, type Options } from '@/data/import/plan';

function plan(tables: Tables, extra: Partial<Options> = {}, notes: string[] = []) {
  const table = extra.table ?? 'transactions';
  return planImport(tables,{ table, mapping: suggest(columns(tables.get(table)!)), currency: 'USD', minor: false, fallback: 'Imported', ...extra }, notes);
}
const csv = (text: string, extra: Partial<Options> = {}) => { const notes: string[] = []; return plan(parseText(text,'x.csv',notes),extra,notes); };
const balances = (p: ReturnType<typeof plan>) => Object.fromEntries(p.state.accounts.map(a => [a.name, p.balances.get(a.id)]));
const kinds = (p: ReturnType<typeof plan>) => p.state.entries.map(e => e.kind);
const dates = (p: ReturnType<typeof plan>) => p.state.entries.map(e => e.date);
afterEach(() => vi.unstubAllEnvs());

describe('dates', () => {
  it.each([
    ['24/12/2026\n03/04/2026', ['2026-12-24','2026-04-03']],
    ['12/24/2026\n03/04/2026', ['2026-12-24','2026-03-04']],
    ['24.12.2026 18:30\n1.2.2026 07:05', ['2026-12-24','2026-02-01']],
    ['24 Dec 2026\n3-Apr-26', ['2026-12-24','2026-04-03']],
    ['"Thu, Dec 24, 2026"\n"April 3, 2026"', ['2026-12-24','2026-04-03']],
    ['20261224\n2026/4/3', ['2026-12-24','2026-04-03']],
    ['2026-12-24T23:59:00\n2026-12-24T23:59:00+05:30', ['2026-12-24','2026-12-24']],
  ])('reads %j', (list, expected) => {
    expect(dates(csv('date,amount\n' + list.split('\n').map(d => d + ',1').join('\n')))).toEqual(expected);
  });
  it('asks when day and month could be swapped, and obeys the answer', () => {
    const text = 'date,amount\n03/04/2026,1\n05/06/2026,1';
    expect(() => csv(text)).toThrow(/Record 1: .*day first or month first/);
    expect(dates(csv(text,{ dateOrder: 'dmy' }))).toEqual(['2026-04-03','2026-06-05']);
    expect(dates(csv(text,{ dateOrder: 'mdy' }))).toEqual(['2026-03-04','2026-05-06']);
    expect(() => csv('date,amount\n26-12-24,1')).toThrow(/Choose the date order/);
    expect(() => csv('date,amount\n13/01/2026,1\n01/13/2026,1')).toThrow(/Choose the date order/);
    expect(() => csv('date,amount\n31/02/2026,1')).toThrow(/Record 1/);
  });
  it('puts timestamps on the local day, but keeps plain dates stored as midnight UTC', () => {
    vi.stubEnv('TZ','America/New_York');
    expect(dates(csv('date,amount\n2026-12-25T02:00:00Z,1'))).toEqual(['2026-12-24']);
    const ms = Date.UTC(2026,11,25,2);
    for (const v of [ms, ms/1000, ms/1000 - 978307200]) {
      const p = csv(`date,amount\n${v},1`);
      expect(dates(p)).toEqual(['2026-12-24']);
      expect(p.notices.join()).toContain('time zone');
    }
    expect(dates(csv('date,amount\n2026-12-25T00:00:00Z,1\n2026-12-26T00:00:00.000Z,1'))).toEqual(['2026-12-25','2026-12-26']);
  });
});

describe('amounts', () => {
  it.each([
    ['1,250.50', 125050], ['1.250,50', 125050], ['"1,25,000.00"', 12500000], ["1'250.50", 125050], ['1 250,5', 125050], ['(12.50)', -1250],
    ['12.50-', -1250], ['−$12.50', -1250], ['$-12.50', -1250], ['12.50 USD', 1250], ['1,250.00 Dr', -125000], ['1,250.00Cr', 125000],
    ['0.30000000000000004', 30], ['20.149999999999998579', 2015], ['12.5000', 1250], ['+7', 700], ['.5', 50],
  ])('reads %s', (value, minor) => {
    expect(balances(csv(`date;amount\n2026-01-01;${value.replaceAll('"','')}`))).toEqual({ Imported: minor });
  });
  it('asks when the mark could mean thousands or decimals', () => {
    expect(() => csv('date;amount\n2026-01-01;1,250')).toThrow(/two ways/);
    expect(balances(csv('date;amount\n2026-01-01;1,250',{ decimal: '.' }))).toEqual({ Imported: 125000 });
    expect(balances(csv('date;amount\n2026-01-01;1.250',{ decimal: ',' }))).toEqual({ Imported: 125000 });
    expect(balances(csv('date;amount\n2026-01-01;1,250\n2026-01-01;3.75'))).toEqual({ Imported: 125375 });
    expect(balances(csv('date;amount\n2026-01-01;1.250',{ currency: 'KWD' }))).toEqual({ Imported: 1250 });
  });
  it.each(['1.123456','12,34.5','abc','1-2','12 apples','--5','1e5'])('refuses %s', value => {
    expect(() => csv(`date;amount\n2026-01-01;${value}`)).toThrow(/Record 1/);
  });
  it('uses the currency written in the amount and refuses a different one', () => {
    const p = csv('date,amount\n2026-01-01,₹50.25');
    expect(p.state.accounts[0]!.currencyCode).toBe('INR');
    expect(() => csv('date,amount,account,currency\n2026-01-01,€5.00,Bank,USD')).toThrow(/is in EUR/);
    expect(() => csv('date,amount\n2026-01-01,€5.00\n2026-01-02,$5.00')).toThrow(/Record 2: .*isn’t in EUR/);
    expect(balances(csv('date,amount\n2026-01-01,Rs. 5.50',{ currency: 'INR' }))).toEqual({ Imported: 550 });
  });
  it('reads money out and money in columns, and refuses unclear ones', () => {
    const p = csv('Date,Narration,Withdrawal Amt.,Deposit Amt.\n24/12/2026,Shop,"1,250.00",\n25/12/2026,Pay,0.00,"2,000.00"',{ currency: 'INR' });
    expect(kinds(p)).toEqual(['expense','income']);
    expect(balances(p)).toEqual({ Imported: 75000 });
    expect(p.state.entries[0]!.description).toBe('Shop');
    expect(() => csv('date,debit,credit\n2026-01-01,1.00,2.00')).toThrow(/both filled/);
    expect(() => csv('date,debit,credit\n2026-01-01,1.00,\n2026-01-01,-2.00,')).toThrow(/either direction/);
  });
});

describe('nothing is lost or counted twice', () => {
  it('joins a transfer written as two rows', () => {
    const p = csv(`date,type,account,amount,note
2026-01-01,Transfer-Out,Bank,100,to cash
2026-01-01,Transfer-In,Cash,100,from bank
2026-01-02,expense,Cash,30,`);
    expect([p.read,p.count,p.merged,p.leftOut]).toEqual([3,2,1,0]);
    expect(balances(p)).toEqual({ Bank: -10000, Cash: 7000 });
    expect(p.state.entries[0]!.notes).toBe('to cash\nfrom bank');
    const signed = csv('date,type,account,to account,amount\n2026-01-01,transfer,Bank,Cash,-100\n2026-01-01,transfer,Cash,Bank,100');
    expect([signed.count,signed.merged]).toEqual([1,1]);
    expect(balances(signed)).toEqual({ Bank: -10000, Cash: 10000 });
  });
  it('keeps the balance right when the other side is missing, and says so', () => {
    const p = csv('date,type,account,amount\n2026-01-01,transfer out,Bank,100');
    expect(kinds(p)).toEqual(['adjustment']);
    expect(balances(p)).toEqual({ Bank: -10000 });
    expect(p.notices.join()).toMatch(/other side.*record 1/);
    expect(() => csv('date,type,account,amount\n2026-01-01,transfer,Bank,100')).toThrow(/no destination/);
  });
  it('keeps both amounts of a transfer between currencies', () => {
    const p = csv('date,type,account,amount,currency,to account,received amount\n2026-01-01,transfer,Bank,100.00,USD,Wise,€92.10');
    expect(balances(p)).toEqual({ Bank: -10000, Wise: 9210 });
  });
  it('turns opposite-sign expenses into refunds instead of more spending', () => {
    const p = csv('date,type,amount\n2026-01-01,Expense,-50\n2026-01-02,Expense,-20\n2026-01-03,Expense,20');
    expect(kinds(p)).toEqual(['expense','expense','refund']);
    expect(balances(p)).toEqual({ Imported: -5000 });
    expect(p.notices.join()).toMatch(/refunds: record 3/);
  });
  it('lists every record it leaves out', () => {
    const p = csv(`id,date,amount,status,deleted
1,2026-01-01,5,Cleared,0
1,2026-01-01,5,Cleared,0
2,2026-01-01,6,pending,0
3,2026-01-01,7,Cleared,1
4,2026-01-01,0.00,Cleared,0`);
    expect([p.read,p.count,p.leftOut]).toEqual([5,1,4]);
    expect(p.excluded.join('\n')).toMatch(/same ID\): record 2/);
    expect(p.excluded.join('\n')).toMatch(/not posted\): records 3, 4/);
    expect(p.excluded.join('\n')).toMatch(/zero amount\): record 5/);
  });
  it('moves long text and unused columns to the notes', () => {
    const long = 'd'.repeat(150);
    const p = csv(`date,amount,description,tags\n2026-01-01,-5,${long},trip`,{ keepExtra: true });
    expect(p.state.entries[0]!.notes).toBe(`${long}\ntags: trip`);
    expect(p.excluded).toEqual([]);
    const cut = csv(`date,amount,notes\n2026-01-01,-5,${'n'.repeat(600)}`);
    expect(cut.notices.join()).toMatch(/shortened: record 1/);
  });
  it('asks what an unknown type means, then uses the answer', () => {
    const text = 'date,type,amount\n2026-01-01,0,5\n2026-01-01,1,9\n2026-01-01,7,3';
    expect(() => csv(text)).toThrow(/Unknown transaction type “0”/);
    const p = csv(text,{ types: { '0': 'expense', '1': 'income', '7': 'skip' } });
    expect(kinds(p)).toEqual(['expense','income']);
    expect(p.leftOut).toBe(1);
  });
  it('names accounts apart: by letter case, currency and suffix', () => {
    expect(balances(csv('date,amount,account\n2026-01-01,1,Cash\n2026-01-02,1,cash'))).toEqual({ Cash: 200 });
    expect(balances(csv('date,amount,account,currency\n2026-01-01,1,Trip,USD\n2026-01-02,1,Trip,EUR',{ suffix: '(old)' }))).toEqual({ 'Trip (old)': 100, 'Trip (EUR) (old)': 100 });
  });
  it('blocks on a balance the file disagrees with unless told otherwise', () => {
    const t = parseText(JSON.stringify({ accounts: [{ id: 1, name: 'Bank', type: 'Bank', initial_balance: 10, balance: 99 }, { id: 2, name: 'Empty' }], transactions: [{ account_id: 1, date: '2026-01-01', amount: -4 }] }),'x.json');
    expect(() => plan(t)).toThrow(/Balance mismatch for Bank: the file says 99.00 USD, its transactions add up to 6.00/);
    const p = plan(t,{ ignoreBalances: true });
    expect(balances(p)).toEqual({ Bank: 600, Empty: 0 });
    expect(p.notices.join()).toContain('mismatch');
  });
});

it('won’t pool several accounts into one', () => {
  expect(() => plan(parseText(JSON.stringify({ accounts: [{ name: 'A' }, { name: 'B' }], transactions: [{ date: '2026-01-01', amount: 1 }] }),'x.json'))).toThrow(/stay separate/);
});

describe('files', () => {
  it('reads bank CSVs with lines above the headings, semicolons and older encodings', () => {
    const notes: string[] = [];
    const bytes = Uint8Array.from('Kontoauszug;;\nInhaber;Test;\nDate;Amount;Payee\n24.12.2026;-1.250,50;Caf\xe9\n', c => c.charCodeAt(0));
    const p = plan(parseText(decodeText(bytes,notes),'export.txt',notes),{},notes);
    expect(balances(p)).toEqual({ Imported: -125050 });
    expect(p.state.entries[0]!.merchant).toBe('Café');
    expect(p.excluded.join()).toMatch(/2 lines above.*|.*UTF-8/);
    const utf16 = new Uint8Array([0xff,0xfe,...[...'date\tamount\n2026-01-01\t5\n'].flatMap(c => [c.charCodeAt(0),0])]);
    expect(balances(plan(parseText(decodeText(utf16),'x.tsv')))).toEqual({ Imported: 500 });
  });
  it('explains files it cannot read', () => {
    expect(() => decodeText(new Uint8Array([0xd0,0xcf,0x11,0xe0]))).toThrow(/old Excel/);
    expect(() => decodeText(new Uint8Array([0x41,0,1,2]))).toThrow(/encrypted/);
    expect(() => parseText('{"format":"pocketledger-backup","data":{}}','x.json')).toThrow(/PocketLedger backup/);
    expect(() => parseText('date,amount,note\n2026-01-01,5,ok\n2026-01-02,1','x.csv')).toThrow(/Record 2 has 2 columns/);
  });
  it('reads JSON with a wrapper, settings and nested records', () => {
    const notes: string[] = [];
    const t = parseText(JSON.stringify({ version: 3, data: { transactions: [{ date: '2026-01-01', amount: -5.25, account: { name: 'Bank' }, tags: ['a'] }] } }),'x.json',notes);
    const p = plan(t,{},notes);
    expect(balances(p)).toEqual({ Bank: -525 });
    expect(p.excluded.join()).toMatch(/version.*tags/);
  });
  it('reads an app database with images, long IDs and other tables', async () => {
    const SQL = await initSqlJs();
    const db = new SQL.Database();
    db.run(`CREATE TABLE photos(id INTEGER, data BLOB); INSERT INTO photos VALUES(1,x'00ff');
      CREATE TABLE transactions(id INTEGER, date INTEGER, amount REAL);
      INSERT INTO transactions VALUES(9007199254740992,1767225600000,-20.15),(9007199254740993,1767225600000,0.1+0.2)`);
    const bytes = db.export();
    db.close();
    const notes: string[] = [];
    const p = plan(readSQLite(SQL,bytes,notes),{},notes);
    expect(p.count).toBe(2);
    expect(balances(p)).toEqual({ Imported: -1985 });
    expect(p.excluded.join()).toMatch(/photos.data.*photos \(1 rows\)/);
  });
  it('reads a full sqlite dump with counters, indexes and binary values', () => {
    const p = plan(parseText(`PRAGMA foreign_keys=OFF; BEGIN TRANSACTION;
CREATE TABLE transactions (id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT, amount REAL CHECK (amount <> 0), pic BLOB);
INSERT INTO transactions VALUES(1,'2026-01-01',-20.149999999999998578,X'00ff');
DELETE FROM sqlite_sequence; INSERT INTO sqlite_sequence VALUES('transactions',1);
CREATE UNIQUE INDEX i ON transactions (date, id); COMMIT;`,'x.sql'));
    expect(balances(p)).toEqual({ Imported: -2015 });
  });
});

it('saves exactly the preview, and rolls back when a stored record differs', async () => {
  const db = new PocketLedgerDB('import-verify');
  try {
    await db.open();
    const before = await readData(db);
    const p = csv('date,amount,account\n24/12/2026,-5.25,Bank\n25/12/2026,9,Bank');
    const real = db.postings.bulkAdd.bind(db.postings);
    const spy = vi.spyOn(db.postings,'bulkAdd').mockImplementationOnce(((rows: never[]) => real(rows.slice(0,-2))) as never);
    await expect(commitImport(db,p)).rejects.toThrow(/match the preview/);
    spy.mockRestore();
    expect(await readData(db)).toEqual(before);
    await commitImport(db,p);
    expect(await db.entries.count()).toBe(2);
  } finally { await db.delete(); }
});

it('reads the largest allowed file quickly enough for the 30-second limit', () => {
  const rows = Array.from({ length: 25000 }, (_, i) => `${i},${1 + i % 28}/12/2026,"-1,0${10 + i % 90}.25",Bank ${i % 5},pending-review`);
  const started = performance.now();
  const p = csv('id,date,amount,account,status\n' + rows.join('\n'));
  expect(p.count).toBe(25000);
  expect(performance.now() - started).toBeLessThan(15000);
});
