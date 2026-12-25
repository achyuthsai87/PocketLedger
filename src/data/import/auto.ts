import { Ask, type Question, type TypeAnswer } from './ask';
import { fields, norm, suggest, type Mapping } from './fields';
import type { Row, Tables } from './files';
import type { Opened } from './open';
import { columns, planImport, type Plan } from './plan';
import { currencyOf, isAmountText, isDateText, type DateOrder, type DecimalMark } from './values';
import { isSupportedCurrency } from '@/domain/money';

/*
 * Works out how to read a file nobody described: which table holds the
 * transactions, which column is which, and which tables name the accounts and
 * categories. Where the file can truly be read two ways it asks one question.
 */

export interface Answers {
  currency: string;
  accountName?: string;
  suffix?: string;
  dateOrder?: DateOrder;
  decimal?: DecimalMark;
  types?: Record<string,TypeAnswer>;
  ignoreBalances?: boolean;
  direction?: 'expense' | 'income';
  /** Columns picked by hand; anything not given is worked out. */
  columns?: Partial<Mapping>;
  table?: string;
  minor?: boolean;
  keepExtra?: boolean;
}
export type Prepared = { plan: Plan; accountName: string; table: string; mapping: Mapping; minor: boolean } | { question: Question };

const filled = (rows: Row[], c: string) => {
  const out: string[] = [];
  for (const r of rows) { const v = r[c]?.trim(); if (v) out.push(v); if (out.length >= 200) break; }
  return out;
};
const mostly = (list: string[], test: (s: string) => boolean) => list.length > 0 && list.filter(test).length >= list.length * 0.9;
const DATE_WORD = /date|time|day|fecha|datum|tarih|tanggal|dato|jour/i;
const LATER = /creat|updat|modif|sync|delet|due|end|start|next/i;
const AMOUNT_WORD = /amount|amt|value|sum|total|price|cost|money|montant|importe|monto|betrag|valor|kwota|jumlah|tutar/i;
const NOT_AMOUNT = /balance|rate|fee|tax|lat|lon|id$|_fk$|_pk$|count|index|order|color|icon|month|year|day|type|status/i;

/** "Amount (INR)" is still the amount; "Amount (2)" is a second column of that name. */
const plain = (c: string) => /\(\d+\)$/.test(c) ? c : c.replace(/\s*[([].*?[)\]]/g,'').trim() || c;

/** What the headings say, checked against and completed by what the cells hold. */
export function guess(rows: Row[]): Mapping {
  const cols = columns(rows);
  const back = new Map<string,string>();
  for (const c of cols) if (!back.has(plain(c))) back.set(plain(c),c);
  const m = suggest([...back.keys()]);
  for (const k of Object.keys(m) as (keyof Mapping)[]) m[k] = back.get(m[k]) ?? '';
  if (m.date && !mostly(filled(rows,m.date),isDateText)) m.date = '';
  if (m.amount && !mostly(filled(rows,m.amount),isAmountText)) m.amount = '';
  const free = () => cols.filter(c => !Object.values(m).includes(c));
  const only = (...tiers: string[][]) => { const tier = tiers.find(t => t.length); return tier?.length === 1 ? tier[0]! : ''; };
  if (!m.date) {
    const dates = cols.filter(c => mostly(filled(rows,c),isDateText) && (DATE_WORD.test(c) || !/^\d+$/.test(filled(rows,c)[0]!)));
    m.date = only(dates.filter(c => DATE_WORD.test(c) && !LATER.test(c)),dates.filter(c => !LATER.test(c)),dates);
    for (const k of Object.keys(m) as (keyof Mapping)[]) if (k !== 'date' && m[k] === m.date) m[k] = '';
  }
  if (!m.amount && !(m.debit && m.credit)) {
    const amounts = free().filter(c => !NOT_AMOUNT.test(c) && mostly(filled(rows,c),isAmountText));
    m.amount = only(amounts.filter(c => AMOUNT_WORD.test(c) || isSupportedCurrency(c)),amounts.filter(c => filled(rows,c).some(v => /[^\d]/.test(v))));
    if (m.amount) m.debit = m.credit = '';
  }
  return m;
}
const ready = (m: Mapping) => !!m.date && !!(m.amount || m.debit || m.credit);
const SPENT = /expense|spend|outcome|withdraw/i;
const EARNED = /income|earning|deposit/i;

function chooseTable(tables: Tables): string {
  let best = '';
  let top = -1;
  for (const [name,rows] of tables) {
    const score = (ready(guess(rows)) ? 1e6 : 0) + (/transaction|record|entr|expense|income|operation|movement/i.test(name) ? 5e5 : 0) - (/account|wallet|categor|budget|recurr|schedul|template/i.test(name) ? 7e5 : 0) + rows.length;
    if (!best || score > top) { best = name; top = score; }
  }
  return best;
}

/** A table that lists accounts or categories, with the columns holding its key and its name. */
function reference(tables: Tables, table: string, kind: RegExp) {
  for (const [name,rows] of tables) {
    if (name === table || !kind.test(name)) continue;
    const cols = columns(rows);
    const stem = norm(name).replace(/ies$/,'y').replace(/s$/,'');
    const find = (names: string[]) => cols.find(c => names.includes(norm(c)));
    const label = find(['name','title','label',stem + 'name']);
    if (label) return { name, rows, label, id: find(['id','uuid','pk','key','uid',stem + 'id',stem + 'pk',stem + 'uuid']) };
  }
  return null;
}

/** Column names the importer knows, whatever the file called them. */
const PLAIN: Record<keyof Mapping,string> = {
  date: 'date', amount: 'amount', debit: 'debit', credit: 'credit', type: 'type', account: 'account', to: 'to_account', toAmount: 'to_amount',
  category: 'category', currency: 'currency', merchant: 'payee', description: 'title', notes: 'note', id: 'id',
};

function arrange(tables: Tables, table: string, mapping: Mapping): Tables {
  const rows = tables.get(table)!;
  const out: Tables = new Map();
  const accounts = reference(tables,table,/account|wallet/i);
  const categories = reference(tables,table,/categor/i);
  const names = (ref: typeof accounts) => {
    const byId = new Map<string,string>();
    const taken = new Set<string>();
    const labels = (ref?.rows ?? []).map(r => {
      const base = r[ref!.label]?.trim() || 'Unnamed';
      let name = base;
      for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} (${n})`;
      taken.add(name.toLowerCase());
      if (ref!.id && r[ref!.id]) byId.set(r[ref!.id]!.trim(),name);
      return name;
    });
    return { byId, labels, taken };
  };
  const accountNames = names(accounts);
  const categoryNames = names(categories);
  const resolver = (c: string, ref: typeof accountNames) => {
    const values = c ? [...new Set(rows.map(r => r[c]?.trim() ?? '').filter(Boolean))] : [];
    const byId = values.length > 0 && values.every(v => ref.byId.has(v) || /^(0|-1|null)$/.test(v)) && values.some(v => ref.byId.has(v));
    return { byId, known: byId || values.every(v => ref.taken.has(v.toLowerCase())), read: (v: string) => byId ? ref.byId.get(v) ?? '' : v };
  };
  const account = resolver(mapping.account,accountNames);
  const to = resolver(mapping.to,accountNames);
  const category = resolver(mapping.category,categoryNames);
  const currencies = mapping.currency ? new Set(rows.map(r => r[mapping.currency]?.trim() ?? '').filter(Boolean)) : new Set<string>();
  // A symbol names a currency only when it belongs to just one; an internal number says nothing.
  const useCurrency = [...currencies].some(c => /^[a-z]{3,}$/i.test(c) || currencyOf(c));
  const used = new Set(Object.values(mapping).filter(Boolean));
  out.set('transactions',rows.map(r => {
    const row: Row = {};
    for (const [field,name] of Object.entries(PLAIN) as [keyof Mapping,string][]) {
      const c = mapping[field];
      if (!c || (field === 'currency' && !useCurrency)) continue;
      const v = r[c]?.trim() ?? '';
      row[name] = field === 'account' ? account.read(v) : field === 'to' ? to.read(v) : field === 'category' ? category.read(v) : field === 'currency' ? currencyOf(v) || v : v;
    }
    for (const [c,v] of Object.entries(r)) if (!used.has(c)) row[c in row || Object.values(PLAIN).includes(c) ? c + ' (file)' : c] = v;
    return row;
  }));
  // Some apps list expenses and income separately.
  const single = !mapping.type && (SPENT.test(table) !== EARNED.test(table));
  if (single) {
    for (const r of out.get('transactions')!) r.type = SPENT.test(table) ? 'expense' : 'income';
    for (const [name,list] of tables) {
      if (name === table || (SPENT.test(table) ? !EARNED.test(name) : !SPENT.test(name)) || /categor|budget|recurr/i.test(name)) continue;
      const m = guess(list);
      if (!ready(m) || m.type) continue;
      const rest = new Map(tables);
      rest.delete(table);
      out.get('transactions')!.push(...arrange(rest,name,m).get('transactions')!.map(r => ({ ...r, id: r.id ? name + ':' + r.id : '' })));
      tables = new Map([...tables].filter(([n]) => n !== name));
    }
    const all = columns(out.get('transactions')!);
    for (const r of out.get('transactions')!) for (const c of all) r[c] ??= '';
  }
  for (const [name,list] of tables) {
    if (name === table || (name === categories?.name && category.byId)) continue;
    if (name !== accounts?.name || !mapping.account || !account.known || !to.known) { out.set(/^(accounts?|wallets?|categor(y|ies))$/i.test(name) ? name + ' list' : name,list); continue; }
    const own = columns(list).find(c => norm(c) === 'currency' || norm(c) === 'currencycode');
    out.set('accounts',list.map((r,i) => {
      const row: Row = { name: accountNames.labels[i]! };
      for (const [c,v] of Object.entries(r)) if (c !== accounts.label && c !== accounts.id && norm(c) !== 'name' && c !== own && !['id','uuid'].includes(norm(c))) row[c] = v;
      if (own) row.currency = currencyOf(r[own]!.trim()) || (/^[a-z]{3,}$/i.test(r[own]!.trim()) ? r[own]! : '');
      return row;
    }));
  }
  return out;
}

const signed = (s: string) => /^[^\d]*[-−–(]|[-−]\s*$|\d\s*(cr|dr)\.?$/i.test(s);

export function prepare(opened: Opened, a: Answers): Prepared {
  const accountName = a.accountName?.trim() || opened.name || 'Imported';
  const known = !!opened.app;
  const table = known ? 'transactions' : a.table && opened.tables.has(a.table) ? a.table : chooseTable(opened.tables);
  const rows = opened.tables.get(table);
  try {
    if (!rows?.length) throw Error('There are no transactions in this file.');
    const mapping = known ? suggest(columns(rows)) : { ...guess(rows), ...a.columns };
    if (!known && a.columns?.amount) mapping.debit = mapping.credit = '';
    for (const [k,c] of Object.entries(a.columns ?? {})) if (c) for (const f of Object.keys(mapping) as (keyof Mapping)[]) if (f !== k && mapping[f] === c && a.columns?.[f] !== c) mapping[f] = '';
    const minor = a.minor ?? (!known && /minor|cents|paise/i.test(mapping.amount));
    let tables = opened.tables;
    if (!known) {
      for (const field of ['date','amount'] as const) {
        if (field === 'date' ? mapping.date : ready({ ...mapping, date: 'x' })) continue;
        const options = columns(rows).filter(c => field === 'amount' ? c !== mapping.date && filled(rows,c).some(isAmountText) : filled(rows,c).some(isDateText));
        if (!options.length) throw Error(field === 'date' ? 'This file has no dates, so it doesn’t look like a list of transactions. In your old app, look for “Export” rather than “Backup”.' : 'This file has no amounts, so it doesn’t look like a list of transactions. In your old app, look for “Export” rather than “Backup”.');
        throw new Ask({ kind: 'column', field, options: options.slice(0,12).map(column => ({ column, examples: [...new Set(filled(rows,column))].slice(0,3) })) },`Choose the ${field} column.`);
      }
      tables = arrange(opened.tables,table,mapping);
      const list = tables.get('transactions')!;
      const amounts = list.map(r => r.amount ?? '').filter(v => /[1-9]/.test(v));
      if (mapping.amount && !list.some(r => r.type || r.to_account) && amounts.length && !amounts.some(signed)) {
        if (!a.direction) {
          const examples = list.filter(r => /[1-9]/.test(r.amount ?? '')).slice(0,3).map(r => [r.title || r.payee || r.category || r.date,r.amount].join(' · '));
          throw new Ask({ kind: 'direction', examples },'Choose whether these amounts were spent or received.');
        }
        for (const r of list) r.type = a.direction;
      }
    }
    const plan = planImport(tables,{
      table: 'transactions', mapping: suggest(columns(tables.get('transactions')!)), currency: a.currency, minor, fallback: accountName,
      dateOrder: a.dateOrder, decimal: a.decimal, types: a.types, suffix: a.suffix, keepExtra: a.keepExtra, ignoreBalances: a.ignoreBalances, repeats: opened.repeats,
    },opened.notes,opened.notices);
    return { plan, accountName: mapping.account ? '' : accountName, table, mapping, minor };
  } catch (e) {
    if (e instanceof Ask) return { question: e.question };
    throw e;
  }
}
export const fieldNames = Object.keys(fields) as (keyof Mapping)[];
