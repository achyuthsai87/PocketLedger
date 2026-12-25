import { describe, expect, it } from 'vitest';
import initSqlJs from 'sql.js';
import { createCheckedBackup } from '@/data/backup';
import { PocketLedgerDB } from '@/data/db';
import { commitImport } from '@/data/import/commit';
import { suggest } from '@/data/import/fields';
import { openExport } from '@/data/import/open';
import { columns, planImport, type Options } from '@/data/import/plan';
import { samples } from '../fixtures/apps';
import { workbook, type Cell } from '../fixtures/excel';

const open = (data: string | Uint8Array, file = 'x.csv') => openExport(typeof data === 'string' ? new TextEncoder().encode(data) : data,file,() => initSqlJs());
async function read(data: string | Uint8Array, file?: string, extra: Partial<Options> = {}) {
  const o = await open(data,file);
  const p = planImport(o.tables,{ table: 'transactions', mapping: suggest(columns(o.tables.get('transactions')!)), currency: 'USD', minor: false, fallback: 'Imported', ...extra },o.notes,o.notices);
  return { app: o.app, p, balances: Object.fromEntries(p.state.accounts.map(a => [a.name,p.balances.get(a.id)])), kinds: p.state.entries.map(e => e.kind) };
}

describe('exports from other apps', () => {
  it.each(samples.map(s => [s.app || 'Toshl (by its columns)',s.file,s] as const))('%s (%s)', async (_n,_f,s) => {
    const r = await read(s.text,s.file,s.options);
    expect(r.app).toBe(s.app);
    expect(r.balances).toEqual(s.balances);
    expect(r.kinds).toEqual(s.kinds);
    expect(r.p.leftOut).toBe(s.leftOut ?? 0);
    const db = new PocketLedgerDB('apps-' + crypto.randomUUID());
    try {
      await db.open();
      await commitImport(db,r.p);
      await createCheckedBackup(db,'test');
    } finally { await db.delete(); }
  });
  it('reads the same files saved with Windows line ends, a byte mark or as UTF-16', async () => {
    for (const s of samples) {
      const text = '\uFEFF' + s.text.replace(/\n/g,'\r\n');
      const wide = new Uint8Array(new Uint16Array([...text].flatMap(c => c.split('').map(x => x.charCodeAt(0)))).buffer);
      for (const data of [text,wide]) expect((await read(data,s.file,s.options)).balances).toEqual(s.balances);
    }
  });
  it('never doubles a transfer whose halves differ, and says the other side is missing', async () => {
    const head = 'Date,Account,Category,Subcategory,Note,INR,Income/Expense,Description,Amount,Currency,Account\n';
    const r = await read(head + '2026-01-02 10:00,Bank,Cash,,,500,Transfer-Out,,500,INR,500\n2026-01-02 10:00,Cash,Bank,,,400,Transfer-In,,400,INR,400');
    expect(r.balances).toEqual({ Bank: -50000, Cash: 40000 });
    expect(r.kinds).toEqual(['adjustment','adjustment']);
    expect(r.p.notices.join()).toMatch(/other side isn’t in the file/);
  });
  it('asks what a type in another language means, keeping transfers apart', async () => {
    const text = 'account;category;currency;amount;ref_currency_amount;type;payment_type;note;date;transfer;payee;labels\nA;Transferir;EUR;640;640;Gasto;Efectivo;;2026-06-16T17:44:03.000Z;true;;\nB;Transferir;EUR;640;640;Ingreso;Efectivo;;2026-06-16T17:44:03.000Z;true;;';
    await expect(read(text)).rejects.toThrow(/Unknown transaction type “Transfer: Gasto”/);
    const r = await read(text,'x.csv',{ types: { 'Transfer: Gasto': 'transferout', 'Transfer: Ingreso': 'transferin' } });
    expect(r.kinds).toEqual(['transfer']);
  });
  it('keeps one currency for an account Money Manager converts', async () => {
    const r = await read('Date,Account,Category,Subcategory,Note,INR,Income/Expense,Description,Amount,Currency,Account\n2026-01-02,Card,Food,,,900,Exp.,,10,USD,900\n2026-01-03,Card,Food,,,100,Exp.,,100,INR,100');
    expect(r.balances).toEqual({ Card: -100000 });
    expect(r.p.notices.join()).toContain('own INR amounts were used');
  });
  it('reads other countries’ money, by code or by symbol', async () => {
    const r = await read('date,amount,currency,account\n2026-01-01,-10.50,PEN,Lima\n2026-01-01,1500.00,ARS,Rosario\n2026-01-01,2500,XOF,Dakar');
    expect(r.balances).toEqual({ Lima: -1050, Rosario: 150000, Dakar: 2500 });
    for (const [amount,currency] of [['S/ 12.50','PEN'],['12.50 ₴','UAH'],['12,50 zł','PLN'],['12,50 Lei','RON'],['$ 12.50','COP']]) {
      const one = await read(`date;amount\n2026-01-01;${amount}`,'x.csv',{ currency });
      expect(one.p.state.accounts[0]!.currencyCode).toBe(currency);
      expect(one.balances).toEqual({ Imported: 1250 });
    }
  });
  it('leaves other files to column matching', async () => {
    const r = await read('date,amount,account\n2026-01-01,5,Bank');
    expect(r).toMatchObject({ app: '', balances: { Bank: 500 } });
  });
  it.each([
    ['a cut-off QIF','x.qif','!Type:Bank\nD1/13/2026\nT-5',/cut short/],
    ['a QIF split that doesn’t add up','x.qif','!Type:Bank\nD1/13/2026\nT-5\nSA\n$-4\n^',/add up/],
    ['a cut-off bank file','x.ofx','OFXHEADER:100\n<OFX><STMTRS><STMTTRN>',/ends early/],
    ['a web page','x.xls','<html><table><tr><td>Date</td></tr></table></html>',/web page/],
  ])('refuses %s', async (_name,file,text,message) => { await expect(read(text,file)).rejects.toThrow(message); });
  it('keeps the bank’s full account number out of the ledger', async () => {
    const { p } = await read(samples.at(-1)!.text,'x.ofx');
    expect(JSON.stringify(p.state)).not.toContain('000000001234');
    expect([...p.excluded,...p.notices].join()).not.toContain('000000001234');
  });
});

/** Write one random ledger in several apps' layouts; totals are kept separately from the importer. */
describe('random ledgers', () => {
  const names = ['Bank','Cash','Savings','Card'];
  function ledger(seed: number, count: number) {
    let x = seed;
    const next = (n: number) => { x = (x * 48271) % 2147483647; return x % n; };
    const balances: Record<string,number> = {};
    const add = (name: string, by: number) => { balances[name] = (balances[name] ?? 0) + by; };
    const items = Array.from({ length: count },(_,i) => {
      // Few distinct amounts and days, so many transfers look alike.
      const minor = (1 + next(9)) * 125;
      const from = names[next(4)]!;
      const to = names[(names.indexOf(from) + 1 + next(3)) % 4]!;
      const kind = (['expense','income','transfer'] as const)[next(3)]!;
      add(from,kind === 'income' ? minor : -minor);
      if (kind === 'transfer') add(to,minor);
      return { i, day: `2026-01-${String(13 + next(6)).padStart(2,'0')}`, time: `${String(next(24)).padStart(2,'0')}:${String(next(60)).padStart(2,'0')}:00`, value: (minor / 100).toFixed(2), from, to, kind };
    });
    return { items, balances, transfers: items.filter(t => t.kind === 'transfer').length };
  }
  type Item = ReturnType<typeof ledger>['items'][number];
  const layouts: Record<string,[string,(t: Item) => string[]]> = {
    'Money Manager': ['Date,Account,Category,Subcategory,Note,USD,Income/Expense,Description,Amount,Currency,Account',t => {
      const row = (a: string, c: string, type: string) => `${t.day} ${t.time},${a},${c},,,${t.value},${type},,${t.value},USD,${t.value}`;
      return t.kind === 'transfer' ? [row(t.to,t.from,'Transfer-In'),row(t.from,t.to,'Transfer-Out')] : [row(t.from,'Misc',t.kind === 'expense' ? 'Exp.' : 'Income')];
    }],
    'Wallet by BudgetBakers': ['account;category;currency;amount;ref_currency_amount;type;payment_type;note;date;transfer;payee;labels',t => {
      const row = (a: string, sign: string, move: boolean) => `${a};Misc;USD;${sign}${t.value};${sign}${t.value};${sign ? 'Expenses' : 'Income'};CASH;;${t.day} ${t.time};${move};;`;
      return t.kind === 'transfer' ? [row(t.from,'-',true),row(t.to,'',true)] : [row(t.from,t.kind === 'expense' ? '-' : '',false)];
    }],
    Monefy: ['date,account,category,amount,currency,converted amount,currency,description',t => {
      const row = (a: string, c: string, sign: string) => `${t.day},${a},${c},${sign}${t.value},USD,${sign}${t.value},USD,`;
      return t.kind === 'transfer' ? [row(t.from,`To '${t.to}'`,'-'),row(t.to,`From '${t.from}'`,'')] : [row(t.from,'Misc',t.kind === 'expense' ? '-' : '')];
    }],
    YNAB: ['Account,Flag,Date,Payee,Category Group/Category,Category Group,Category,Memo,Outflow,Inflow,Cleared',t => {
      const row = (a: string, p: string, out: boolean) => `${a},,${t.day},${p},,,,,$${out ? t.value : '0.00'},$${out ? '0.00' : t.value},Cleared`;
      return t.kind === 'transfer' ? [row(t.from,'Transfer : ' + t.to,true),row(t.to,'Transfer : ' + t.from,false)] : [row(t.from,'Shop',t.kind === 'expense')];
    }],
    'Ivy Wallet': ['Date,Title,Category,Account,Amount,Currency,Type,Transfer Amount,Transfer Currency,To Account,Receive Amount,Receive Currency,Description,Due Date,ID',t => [
      t.kind === 'transfer' ? `${t.day}T${t.time},,,${t.from},0.00,USD,TRANSFER,${t.value},USD,${t.to},${t.value},USD,,,${t.i}` : `${t.day}T${t.time},,Misc,${t.from},${t.value},USD,${t.kind.toUpperCase()},,,,,,,,${t.i}`]],
    QIF: ['',t => t.kind === 'transfer' ? [[t.from,t.to,'-'],[t.to,t.from,'']].map(([a,b,s]) => `!Account\nN${a}\n^\n!Type:Bank\nD${t.day}\nT${s}${t.value}\nL[${b}]\n^`) : [`!Account\nN${t.from}\n^\n!Type:Bank\nD${t.day}\nT${t.kind === 'expense' ? '-' : ''}${t.value}\nLMisc\n^`]],
  };
  it.each(Object.keys(layouts))('%s keeps every balance and transfer', async app => {
    const [head,write] = layouts[app]!;
    for (const seed of [11,222,3333,44444]) {
      const l = ledger(seed,400);
      const r = await read([head,...l.items.flatMap(write)].filter(Boolean).join('\n'));
      expect(r.app).toBe(app);
      expect(r.balances).toEqual(l.balances);
      expect(r.kinds.filter(k => k === 'transfer')).toHaveLength(l.transfers);
      expect(r.p.count).toBe(400);
      expect(r.p.leftOut).toBe(0);
    }
  });
});

describe('Excel', () => {
  const rows: Cell[][] = [
    ['Date','Account','Category','Subcategory','Note','EUR','Income/Expense','Description','Amount','Currency','Account'],
    [{ date: Date.UTC(2026,1,28,21,5) },'Giro','Food & drink','','Pizza <big>',23.5,'Exp.','',23.5,'EUR',23.5],
    [{ date: Date.UTC(2026,1,27) },'Giro','Pay','','',0.1 + 0.2,'Income','',0.30000000000000004,'EUR',0.3],
    [{ date: Date.UTC(2026,1,26,9) },'Giro','Cash','','',1e3,'Transfer-Out','',1e3,'EUR',1e3],
  ];
  it.each([['compressed',true],['stored',false]])('reads a %s workbook, dates included', async (_n,packed) => {
    const r = await read(await workbook([['Notes',[['About this file']]],['Data',rows]],packed),'export.xlsx');
    expect(r.app).toBe('Money Manager');
    expect(r.balances).toEqual({ Giro: -102320, Cash: 100000 });
    expect(r.p.state.entries.map(e => e.date)).toEqual(['2026-02-28','2026-02-27','2026-02-26']);
    expect(r.p.state.entries[0]!.description).toBe('Pizza <big>');
    expect(r.p.excluded.join()).toContain('Sheet “Notes” (1 rows)');
  });
  it('refuses damaged, password-protected and unrelated files', async () => {
    const good = await workbook([['Data',rows]],true);
    await expect(open(good.slice(0,good.length - 40))).rejects.toThrow(/damaged/);
    await expect(open(new Uint8Array([0xd0,0xcf,0x11,0xe0]))).rejects.toThrow(/old Excel/);
    await expect(open(await workbook([],true,{ 'data.csv': 'a,b' }))).rejects.toThrow(/Unzip it first/);
  });
});
