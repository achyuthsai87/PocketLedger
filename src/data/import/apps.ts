import { readCashew, type Converted } from './cashew';
import { norm } from './fields';
import type { Row, Tables } from './files';
import { amountReader, knownType } from './values';
import { isSupportedCurrency } from '@/domain/money';

/*
 * Exports from other apps, recognized by the exact headings each one writes.
 * Only layouts confirmed from an app's own code or from real exports are here;
 * anything else still goes through column matching. Each reader turns the
 * app's rows into one common shape, so transfers, balances and everything
 * left out are then handled in one place.
 */

export interface Rec {
  date: string;
  /** Exact date and time as written; both halves of a transfer share it. */
  stamp: string;
  type: string;
  amount: string;
  currency: string;
  account: string;
  /** The other account of a transfer, when the app names it. */
  peer?: string;
  toAmount?: string;
  toCurrency?: string;
  category?: string;
  payee?: string;
  title?: string;
  note?: string;
  id?: string;
  pending?: boolean;
  status?: string;
  extra?: Row;
}
export interface AccountInfo { id?: string; name: string; currency: string; type?: string; openingMinor?: number; balanceMinor?: number }

const negative = (s: string) => /^[^\d]*[-−–(]/.test(s) || /[-−]\s*$/.test(s);
const positive = (s: string) => s.replace(/[-−–()+]/g,'').trim();
const minus = (s: string) => '-' + positive(s);
const isZero = (s: string) => !/[1-9]/.test(s);
const digits = (s: string) => s.replace(/[^\d.,]/g,'').replace(/([.,]\d*?)0+$/,'$1').replace(/[.,]$/,'');
const same = (a = '', b = '') => a.trim().toLowerCase() === b.trim().toLowerCase();
const bySign = (amount: string) => negative(amount) ? 'expense' : 'income';
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** Turn an app's records into the tables the importer reads, making one transfer of its two halves. */
export function build(recs: Rec[], o: { notes?: string[]; notices?: string[]; accounts?: AccountInfo[]; oneRowTransfers?: boolean } = {}): Converted {
  const notices = [...(o.notices ?? [])];
  const isOut = (r: Rec) => knownType(r.type) === 'transferout';
  const isIn = (r: Rec) => knownType(r.type) === 'transferin';
  const live = recs.filter(r => !r.pending);
  const outs = live.filter(isOut);
  const ins = live.filter(isIn);
  const slot = (r: Rec) => r.stamp + '|' + r.account.trim().toLowerCase();
  const waiting = new Map<string,Rec[]>();
  for (const r of ins) waiting.set(slot(r),[...(waiting.get(slot(r)) ?? []),r]);
  const joined = new Map<Rec,Rec>();
  const gone = new Set<Rec>();
  const join = (a: Rec, b: Rec) => { joined.set(a,b); gone.add(b); };
  for (const a of outs) {
    if (!a.peer) continue;
    const b = waiting.get(a.stamp + '|' + a.peer.trim().toLowerCase())?.find(r => !gone.has(r) && (!r.peer || same(r.peer,a.account))
      && (a.currency !== r.currency || digits(a.amount) === digits(r.amount)));
    if (b) join(a,b);
  }
  // Between currencies the amounts differ, so without names only a pair alone at its exact time is certain.
  const at = new Map<string,Rec[]>();
  for (const r of [...outs,...ins]) if (!joined.has(r) && !gone.has(r) && /\d:\d\d/.test(r.stamp)) at.set(r.stamp,[...(at.get(r.stamp) ?? []),r]);
  for (const list of at.values()) {
    const [a,b] = [list.find(isOut),list.find(isIn)];
    if (list.length === 2 && a && b && a.currency && b.currency && a.currency !== b.currency && !a.peer && !b.peer) join(a,b);
  }
  if (joined.size) notices.push(`${plural(joined.size,'transfer')} joined from the two records the app keeps for each`);

  const rows: Row[] = [];
  const withCurrency = (amount: string, currency: string) => currency && isSupportedCurrency(currency) && !/[a-z]{3}/i.test(amount) ? amount + ' ' + currency : amount;
  for (const r of recs) {
    if (gone.has(r)) continue;
    const other = joined.get(r);
    // Some versions write only the outgoing half. If any incoming half exists, a lone one is unexplained and stays apart.
    const lone = !other && !!r.peer && isOut(r) && !!o.oneRowTransfers && !ins.length && !r.pending;
    const whole = !!other || lone || (knownType(r.type) === 'transfer' && !!r.peer);
    const note = [r.note, other?.note !== r.note && other?.note].filter(Boolean).join('\n');
    const toCurrency = other?.currency ?? r.toCurrency ?? r.currency;
    const toAmount = other?.amount ?? r.toAmount;
    rows.push({
      ...r.extra,
      id: r.id ?? '', date: r.date, type: whole ? 'transfer' : r.type, amount: whole ? positive(r.amount) : r.amount, currency: r.currency, account: r.account,
      to_account: whole ? other?.account ?? r.peer! : '', to_amount: whole ? withCurrency(positive(toAmount ?? r.amount),toCurrency) : '',
      category: r.category ?? '', payee: r.payee ?? '', title: r.title ?? '',
      note: [note, !whole && r.peer && 'Other account: ' + r.peer].filter(Boolean).join('\n'),
      pending: r.pending ? 'yes' : '', ...(r.status && { status: r.status }),
    });
  }
  if (rows.every(r => !r.account)) for (const r of rows) delete r.account;
  const tables: Tables = new Map([['transactions',rows]]);
  if (o.accounts?.length) {
    if (o.accounts.every(a => a.id)) for (const r of rows) { r.account_id = r.account!; delete r.account; }
    tables.set('accounts',o.accounts.map(a => ({
      id: a.id ?? '', name: a.name, currency: a.currency, account_type: a.type ?? '',
      opening_balance_minor: a.openingMinor == null ? '' : String(a.openingMinor), balance_minor: a.balanceMinor == null ? '' : String(a.balanceMinor),
    })));
  }
  return { tables, notes: o.notes ?? [], notices };
}

type Get = (heading: string) => string;
interface App {
  name: string;
  /** Headings, after `norm`, that together only this app writes. */
  needs: string[];
  read(rows: Get[], columns: string[], tables: Tables): Converted | null;
}
/** Categories that US account trackers give to money moving between your own accounts. */
const MOVES = /^(transfers?|credit card payments?|account transfers?|internal transfers?)$/i;
const moved = (amount: string) => negative(amount) ? 'transferout' : 'transferin';

/** 1Money lists balances under its transactions. What the transactions don't explain was there at the start. */
function openings(recs: Rec[], balances: Row[], notices: string[]): AccountInfo[] | undefined {
  const money = new Map<string,string>();
  const add = (name: string, currency: string) => {
    if (money.has(name) && money.get(name) !== currency) return false;
    money.set(name,currency);
    return true;
  };
  const known = balances.map(b => ({ name: b.name!.trim(), currency: b.currency!.trim().toUpperCase(), balance: b.balance!.trim() }));
  const fits = [...known.map(b => add(b.name,b.currency)), ...recs.flatMap(r => [add(r.account.trim(),r.currency), ...(r.peer ? [add(r.peer.trim(),r.toCurrency ?? r.currency)] : [])])].every(Boolean);
  if (!fits || [...money.values()].some(c => !isSupportedCurrency(c))) return undefined;
  try {
    const all = [...known.map(b => b.balance), ...recs.flatMap(r => [r.amount,r.toAmount ?? ''])].filter(Boolean);
    const reader = amountReader(all,'auto');
    const sum = new Map<string,number>();
    const move = (name: string, by: number) => sum.set(name.trim(),(sum.get(name.trim()) ?? 0) + by);
    for (const r of recs) {
      const amount = Math.abs(reader.read(r.amount,r.currency,false).minor);
      const kind = knownType(r.type);
      if (!kind) return undefined;
      move(r.account,kind === 'income' ? amount : -amount);
      if (kind === 'transfer' && r.peer) move(r.peer,Math.abs(reader.read(r.toAmount || r.amount,r.toCurrency ?? r.currency,false).minor));
    }
    notices.push('Opening balances were worked out from the balances in the file');
    return [...money].map(([name,currency]) => {
      const row = known.find(b => b.name === name);
      if (!row) return { name, currency };
      const balanceMinor = reader.read(row.balance,currency,false).minor;
      return { name, currency, balanceMinor, openingMinor: balanceMinor - (sum.get(name) ?? 0) };
    });
  } catch { return undefined; }
}

const APPS: App[] = [
  {
    name: 'Money Manager', needs: ['income/expense','category','note'],
    read(rows,columns) {
      const keys = columns.map(norm);
      const date = ['date','period'].find(k => keys.includes(k));
      const account = ['account','accounts'].find(k => keys.includes(k));
      if (!date || !account) return null;
      // The column before Income/Expense is headed by the main currency and holds the amount in it.
      const before = columns[keys.indexOf('income/expense') - 1] ?? '';
      const main = /^[A-Z]{3}$/.test(before) ? norm(before) : '';
      if (!main && !keys.includes('amount')) return null;
      const used = new Map<string,Set<string>>();
      const own = (g: Get) => g('currency').toUpperCase() || main.toUpperCase();
      for (const g of rows) used.set(g(account),(used.get(g(account)) ?? new Set()).add(own(g)));
      const mixed = [...used].filter(([,c]) => c.size > 1).map(([name]) => name);
      const notices = mixed.length && main ? [`${mixed.join(', ')} had amounts in several currencies, so Money Manager’s own ${main.toUpperCase()} amounts were used`] : [];
      return build(rows.map(g => {
        const useMain = !!main && (mixed.includes(g(account)) || !g('amount'));
        const amount = useMain ? g(main) : g('amount');
        const raw = g('income/expense');
        const move = /^transfer/i.test(raw);
        const down = !/^income/i.test(raw);
        const balance = /balance$/i.test(raw) || /^modified bal/i.test(g('category'));
        return {
          date: g(date), stamp: g(date), account: g(account), currency: useMain ? main.toUpperCase() : own(g),
          type: move ? (/in$/i.test(raw) ? 'transferin' : 'transferout') : balance ? 'adjustment' : raw, amount: balance && down ? minus(amount) : amount,
          peer: move ? g('category') : undefined, category: move || balance ? '' : g('category'), title: g('note'),
          note: [g('description') || g('note (2)'), g('subcategory') && 'Subcategory: ' + g('subcategory')].filter(Boolean).join('\n'), extra: { tag: g('tag') },
        };
      }),{ notices, oneRowTransfers: true });
    },
  },
  {
    name: 'Wallet by BudgetBakers', needs: ['refcurrencyamount','paymenttype','account','transfer','date','amount','type'],
    read: rows => build(rows.map(g => {
      const move = /^(true|1|yes)$/i.test(g('transfer'));
      const kind = knownType(g('type'));
      return {
        date: g('date'), stamp: g('date'), account: g('account'), currency: g('currency').toUpperCase(), amount: g('amount'),
        type: !move ? g('type') : kind === 'expense' ? 'transferout' : kind === 'income' ? 'transferin' : negative(g('amount')) ? 'transferout' : 'Transfer: ' + g('type'),
        category: move ? '' : g('category'), payee: g('payee'), title: g('note'), extra: { labels: g('labels') },
      };
    })),
  },
  {
    name: 'Spendee', needs: ['date','wallet','type','categoryname','amount','currency'],
    read: rows => build(rows.map(g => ({
      date: g('date'), stamp: g('date'), account: g('wallet'), currency: g('currency').toUpperCase(), amount: g('amount'),
      type: knownType(g('type')) === 'transfer' ? moved(g('amount')) : g('type'),
      category: /transfer/i.test(g('type')) ? '' : g('categoryname'), title: g('note'), extra: { labels: g('labels'), author: g('author') },
    }))),
  },
  {
    name: 'Monefy', needs: ['date','account','category','amount','currency','convertedamount','description'],
    read: rows => build(rows.map(g => {
      const peer = /^(?:to|from) '(.+)'$/i.exec(g('category'))?.[1];
      const start = /^initial balance/i.test(g('category'));
      return {
        date: g('date'), stamp: g('date'), account: g('account'), currency: g('currency').toUpperCase(), amount: g('amount'),
        type: peer ? moved(g('amount')) : start ? 'adjustment' : bySign(g('amount')), peer, category: peer || start ? '' : g('category'), title: g('description'),
      };
    })),
  },
  {
    name: '1Money', needs: ['date','type','fromaccount','amount','currency','amount2','currency2'],
    read(rows,columns,tables) {
      const to = columns.map(norm).find(c => c.startsWith('toaccount/'));
      if (!to) return null;
      const balances = tables.get('balances') ?? [];
      const accounts = new Set(balances.map(b => b.name!.trim()));
      for (const g of rows) {
        const kind = knownType(g('type'));
        if (kind === 'expense' || kind === 'transfer') accounts.add(g('fromaccount'));
        if (kind === 'transfer') accounts.add(g(to));
      }
      const recs = rows.map((g): Rec => {
        const kind = knownType(g('type'));
        // Older versions wrote income as "from category, to account".
        const swap = kind === 'income' && !accounts.has(g('fromaccount')) && accounts.has(g(to));
        const move = kind === 'transfer';
        return {
          date: g('date'), stamp: g('date'), type: g('type'), account: swap ? g(to) : g('fromaccount'),
          amount: swap ? g('amount2') : g('amount'), currency: (swap ? g('currency2') : g('currency')).toUpperCase(),
          ...(move ? { peer: g(to), toAmount: g('amount2'), toCurrency: g('currency2').toUpperCase() } : { category: swap ? g('fromaccount') : g(to) }),
          title: g('notes'), extra: { tags: g('tags') },
        };
      });
      const notices: string[] = [];
      const found = balances.length ? openings(recs,balances,notices) : undefined;
      if (balances.length && !found) notices.push('The file also lists account balances, but they couldn’t be used. Compare them yourself');
      return build(recs,{ notices, accounts: found });
    },
  },
  {
    name: 'Bluecoins', needs: ['type','date','title','amount','exchangerate','categorygroupname','category','account'],
    read: rows => build(rows.map(g => {
      const kind = knownType(g('type'));
      const start = /^new account$/i.test(g('type'));
      return {
        date: g('date'), stamp: g('date') + ' ' + g('settime'), account: g('account'), currency: g('currency').toUpperCase(), amount: g('amount'),
        type: start ? 'adjustment' : kind === 'transfer' ? moved(g('amount')) : g('type'), category: start || kind === 'transfer' ? '' : g('category'),
        title: g('title'), note: g('notes'), status: /^none$/i.test(g('status')) ? '' : g('status'), extra: { labels: g('labels') },
      };
    })),
  },
  {
    name: 'Ivy Wallet', needs: ['date','title','category','account','amount','type','transferamount','toaccount','duedate'],
    read: rows => build(rows.map(g => {
      const move = knownType(g('type')) === 'transfer';
      // A transfer's own amount is 0.00; what left and what arrived have their own columns.
      return {
        date: g('date') || g('duedate'), stamp: g('date'), account: g('account'), type: g('type'), pending: !g('date') && !!g('duedate'),
        amount: move && !isZero(g('transferamount')) ? g('transferamount') : g('amount'), currency: (move && g('transfercurrency') || g('currency')).toUpperCase(),
        ...(move && { peer: g('toaccount'), toAmount: isZero(g('receiveamount')) ? undefined : g('receiveamount'), toCurrency: g('receivecurrency').toUpperCase() || undefined }),
        category: move ? '' : g('category'), title: g('title'), note: g('description'), id: g('id'),
      };
    })),
  },
  {
    name: 'YNAB', needs: ['account','date','payee','categorygroup/category','outflow','inflow'],
    read: rows => build(rows.map(g => {
      const out = !isZero(g('outflow'));
      const raw = out ? g('outflow') : g('inflow');
      const amount = out ? (negative(raw) ? positive(raw) : minus(raw)) : raw;
      const peer = /^transfer\s*:\s*(.+)$/i.exec(g('payee'))?.[1];
      const start = /^(starting balance|(reconciliation|manual) balance adjustment)$/i.test(g('payee'));
      return {
        date: g('date'), stamp: g('date'), account: g('account'), currency: '', amount, peer, type: peer ? moved(amount) : start ? 'adjustment' : bySign(amount),
        category: peer || start ? '' : g('category'), payee: peer || start ? '' : g('payee'), title: start ? g('payee') : g('memo'), note: start ? g('memo') : '',
        extra: { flag: g('flag') },
      };
    })),
  },
  {
    name: 'Actual', needs: ['account','date','payee','notes','categorygroup','category','amount','splitamount'],
    read(rows) {
      const accounts = new Set(rows.map(g => g('account').toLowerCase()));
      return build(rows.map(g => {
        const peer = !g('category') && accounts.has(g('payee').toLowerCase()) && !same(g('payee'),g('account')) ? g('payee') : undefined;
        const start = /^starting balances?$/i.test(g('category')) || /^starting balance$/i.test(g('payee'));
        return {
          date: g('date'), stamp: g('date'), account: g('account'), currency: '', amount: g('amount'), peer, type: peer ? moved(g('amount')) : start ? 'adjustment' : bySign(g('amount')),
          category: peer || start ? '' : g('category'), payee: peer || start ? '' : g('payee'), title: start ? g('payee') : '', note: g('notes'),
        };
      }));
    },
  },
  {
    name: 'Mint', needs: ['date','description','originaldescription','amount','transactiontype','category','accountname'],
    read: rows => build(rows.map(g => {
      const out = knownType(g('transactiontype')) === 'expense';
      const move = MOVES.test(g('category'));
      return {
        date: g('date'), stamp: g('date'), account: g('accountname'), currency: '', amount: positive(g('amount')),
        type: move ? (out ? 'transferout' : 'transferin') : g('transactiontype'), category: g('category'), payee: g('description'), note: g('notes'),
        extra: { labels: g('labels'), original_description: g('originaldescription') },
      };
    })),
  },
  {
    name: 'Monarch', needs: ['date','merchant','category','account','originalstatement','amount'],
    read: rows => build(rows.map(g => ({
      date: g('date'), stamp: g('date'), account: g('account'), currency: '', amount: g('amount'), type: MOVES.test(g('category')) ? moved(g('amount')) : bySign(g('amount')),
      category: g('category'), payee: g('merchant'), note: g('notes'), id: g('id'), pending: /^true$/i.test(g('pending')),
      extra: { tags: g('tags'), original_statement: g('originalstatement') },
    }))),
  },
  {
    name: 'Money Lover', needs: ['id','date','category','amount','currency','note','wallet'],
    read: rows => build(rows.map(g => {
      const move = /^(outgoing|incoming) transfer$/i.test(g('category'));
      return {
        date: g('date'), stamp: g('date'), account: g('wallet'), currency: g('currency').toUpperCase(), amount: g('amount'), id: g('id'),
        type: move ? moved(g('amount')) : bySign(g('amount')), category: move ? '' : g('category'), title: g('note'), extra: { event: g('event') },
      };
    })),
  },
  {
    name: 'AndroMoney', needs: ['currency','amount','category','date','expense(transferout)','income(transferin)'],
    read: rows => build(rows.map(g => {
      const from = g('expense(transferout)');
      const to = g('income(transferin)');
      const start = /^system$/i.test(g('category'));
      return {
        date: g('date'), stamp: g('date'), account: from || to, currency: g('currency').toUpperCase(), id: g('id'),
        type: from && to ? 'transfer' : start ? 'adjustment' : from ? 'expense' : 'income', amount: start && from ? minus(g('amount')) : g('amount'),
        peer: from && to ? to : undefined, category: start || (from && to) ? '' : g('category'), payee: g('payee/payer'),
        title: g('note'), note: !start && g('subcategory') ? 'Subcategory: ' + g('subcategory') : '', extra: { project: g('project') },
      };
    })),
  },
  {
    name: 'Firefly III', needs: ['journalid','type','amount','currencycode','foreignamount','description','date','sourcename','destinationname'],
    read: rows => build(rows.map(g => {
      const type = g('type').toLowerCase();
      const owned = (kind: string) => /^(asset|default|cash wallet|loan|debt|mortgage|savings|credit card|shared)/i.test(kind);
      const start = /^(opening balance|reconciliation|liability credit)$/.test(type);
      const move = type === 'transfer' || (!start && owned(g('sourcetype')) && owned(g('destinationtype')));
      const down = !start ? type === 'withdrawal' : owned(g('sourcetype'));
      const mine = move || down;
      return {
        date: g('date'), stamp: g('date'), id: g('journalid'), account: g(mine ? 'sourcename' : 'destinationname'), currency: g('currencycode').toUpperCase(),
        amount: start && down ? minus(g('amount')) : positive(g('amount')), type: move ? 'transfer' : start ? 'adjustment' : type === 'withdrawal' ? 'expense' : type === 'deposit' ? 'income' : g('type'),
        ...(move && { peer: g('destinationname'), toAmount: positive(g('foreignamount')) || undefined, toCurrency: g('foreigncurrencycode').toUpperCase() || undefined }),
        category: start || move ? '' : g('category'), payee: start || move ? '' : g(mine ? 'destinationname' : 'sourcename'), title: g('description'), note: g('notes'),
        extra: { budget: g('budget'), bill: g('bill'), tags: g('tags') },
      };
    })),
  },
];

/** A known app's export as plain tables, or null to match columns by hand. */
export function recognize(tables: Tables): (Converted & { app: string }) | null {
  const cashew = readCashew(tables);
  if (cashew) return { ...cashew, app: 'Cashew' };
  const rows = tables.get('transactions');
  if (!rows?.length || [...tables.keys()].some(t => !['transactions','balances'].includes(t))) return null;
  const columns = Object.keys(rows[0]!);
  const byName = new Map<string,string>();
  for (const c of columns) if (!byName.has(norm(c))) byName.set(norm(c),c);
  const app = APPS.find(a => a.needs.every(n => byName.has(n)));
  const read = app?.read(rows.map((r): Get => heading => r[byName.get(heading) ?? '']?.trim() ?? ''),columns,tables);
  return app && read ? { ...read, app: app.name } : null;
}
