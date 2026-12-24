import { isISODate, nowISO } from '@/domain/dates';
import { balancesByAccount } from '@/domain/ledger';
import { currencyExponent, isSupportedCurrency, sumMinor } from '@/domain/money';
import { ACCOUNT_TYPES, type Account, type AccountType, type Category, type LedgerState } from '@/domain/types';
import { buildEntry, buildOpeningEntry, buildTransfer, checkLedgerIntegrity, makeCtx, validateEntry, validateTransfer } from '@/domain/validation';
import type { Row, Tables } from './files';

export const fields = {
  date: ['date','transactiondate','posteddate'],
  amount: ['amount','value','amountminor'],
  type: ['type','kind','transactiontype','direction'],
  account: ['account','accountname','fromaccount','accountid','fromaccountid','wallet'],
  to: ['toaccount','toaccountid','destination'],
  category: ['category','categoryname','categoryid'],
  currency: ['currency','currencycode'],
  notes: ['notes','note','memo'],
  description: ['description','details'],
  id: ['id','transactionid'],
};
type Field = keyof typeof fields;
export type Mapping = Record<Field,string>;
const norm = (s: string) => s.toLowerCase().replace(/[ _-]/g,'');
export function columns(rows: Row[]) {
  return [...new Set(rows.flatMap(r => Object.keys(r)))];
}
export function suggest(cols: string[]) {
  return Object.fromEntries(Object.entries(fields).map(([key, names]) =>
    [key, cols.find(c => names.includes(norm(c))) ?? ''])) as Mapping;
}

function money(s: string, currency: string, minor: boolean) {
  if (!/^[+-]?\d+(\.\d+)?$/.test(s)) throw Error('Use decimal amounts without grouping separators.');
  const [whole, fraction = ''] = s.replace(/^[+-]/,'').split('.');
  const places = minor ? 0 : currencyExponent(currency);
  if (fraction.length > places) throw Error('Too many decimal places for the selected units.');
  const n = Number(whole + fraction.padEnd(places,'0'));
  if (!Number.isSafeInteger(n)) throw Error('Amount is too large.');
  return s.startsWith('-') ? -n : n;
}

export interface Options {
  table: string;
  mapping: Mapping;
  currency: string;
  minor: boolean;
  fallback: string;
}
export function planImport(tables: Tables, opts: Options) {
  const { table, mapping } = opts;
  const rows = tables.get(table);
  if (!rows?.length || !mapping.amount || !mapping.date) throw Error('Choose a transaction table, date and amount.');
  const used = Object.values(mapping).filter(Boolean);
  if (new Set(used).size !== used.length) throw Error('Use a different column for each field.');
  const excluded: string[] = [];
  const extra = columns(rows).filter(c => !used.includes(c));
  if (extra.length) excluded.push('Unused transaction columns: ' + extra.join(', '));
  const now = nowISO();
  const meta = { now, newId: () => crypto.randomUUID() };
  const state: LedgerState = { accounts: [], categories: [], entries: [], postings: [], statements: [] };
  const ctx = makeCtx(state);
  const accounts = new Map<string,Account>();
  const categories = new Map<string,Category>();
  const accountIds = new Map<string,string>();
  let hasAccounts = false;
  const referenceCategories = new Set<string>();
  const categoryIds = new Map<string,string>();
  const expected = new Map<string,number>();
  const closing = new Map<string,number>();
  const openings = new Map<Account,number>();
  const fixedDates = new Set<string>();
  const names = new Set<string>();
  const ids = new Set<string>();
  const seen = new Set<string>();
  let duplicates = 0;
  function push(result: ReturnType<typeof buildEntry>) {
    state.entries.push(result.entry);
    state.postings.push(...result.postings);
  }
  function addAccount(name: string, currencyCode: string, date: string, kind = 'checking', opening = 0) {
    if (!name || names.has(name.toLowerCase())) throw Error('Missing or duplicate account name: ' + name);
    if (!Object.hasOwn(ACCOUNT_TYPES,kind) || !isSupportedCurrency(currencyCode)) throw Error('Check account type and currency for ' + name);
    names.add(name.toLowerCase());
    const account: Account = {
      name, currencyCode, id: meta.newId(), accountType: kind as AccountType, openingDate: date, isArchived: false,
      institutionLabel: null, sortOrder: accounts.size, debt: null, createdAt: now, updatedAt: now,
    };
    accounts.set(name,account);
    ctx.accounts.set(account.id,account);
    state.accounts.push(account);
    expected.set(account.id,opening);
    if (opening) openings.set(account, opening);
    return account;
  }
  function link(map: Map<string,string>, id: string | undefined, name: string) {
    if (!id) return;
    if (map.has(id)) throw Error('Duplicate reference ID ' + id);
    map.set(id,name);
  }
  for (const [key,list] of tables) {
    if (key === table) continue;
    const isAccount = /^accounts?$/i.test(key);
    if (!isAccount && !/^categor(y|ies)$/i.test(key)) {
      excluded.push(`${key} (${list.length} rows)`);
      continue;
    }
    if (isAccount) hasAccounts = true;
    if (isAccount && !mapping.account) throw Error('Map the account column to link the account table.');
    const known = isAccount ? ['id','name','currency','currencycode','type','accounttype','openingdate','openingbalance','openingbalanceminor','balance','balanceminor'] : ['id','name'];
    const unused = columns(list).filter(c => !known.includes(norm(c)));
    if (unused.length) excluded.push(key + ' unused columns: ' + unused.join(', '));
    for (const record of list) {
      const r = Object.fromEntries(Object.entries(record).map(([k,v]) => [norm(k),v.trim()]));
      if (!r.name) throw Error('Missing name in ' + key);
      if (!isAccount) { referenceCategories.add(r.name); link(categoryIds,r.id,r.name); continue; }
      const currency = r.currency || r.currencycode || opts.currency;
      if (!isSupportedCurrency(currency)) throw Error('Unknown currency ' + currency);
      const opening = money(r.openingbalanceminor || r.openingbalance || '0',currency,!!r.openingbalanceminor);
      const a = addAccount(r.name,currency,r.openingdate || '',r.accounttype || r.type || 'checking',opening);
      if (r.openingdate) fixedDates.add(a.id);
      if (r.balance || r.balanceminor) closing.set(a.id,money(r.balanceminor || r.balance!,currency,!!r.balanceminor));
      link(accountIds,r.id,r.name);
    }
  }
  function accountFor(raw: string, field: string, date: string, currency: string) {
    const name = norm(field).endsWith('id') ? accountIds.get(raw) : raw;
    if (!name) throw Error('Missing or unknown account ' + raw);
    if (hasAccounts && !accounts.has(name)) throw Error('Unknown account ' + name);
    const a = accounts.get(name) ?? addAccount(name,currency || opts.currency,date);
    if (currency && currency !== a.currencyCode) throw Error('Currency mismatch for ' + name);
    if (!a.openingDate || date < a.openingDate) {
      if (fixedDates.has(a.id)) throw Error('Transaction before opening date.');
      a.openingDate = date;
    }
    return a;
  }
  const errors: string[] = [];
  for (const [index,row] of rows.entries()) {
    try {
      const get = (key: Field) => mapping[key] && Object.hasOwn(row,mapping[key]) ? row[mapping[key]]!.trim() : '';
      for (const [column, value] of Object.entries(row)) {
        const key = norm(column);
        if (key === 'status' && value && !/^(posted|cleared|completed)$/i.test(value.trim()))
          throw Error('Only posted transactions are supported. Check status.');
        if (['deleted','isdeleted','deletedat','void','isvoid','pending','ispending'].includes(key) && value && !/^(0|false)$/i.test(value.trim()))
          throw Error('Remove deleted, void or pending records from the export.');
      }
      const date = get('date');
      if (!isISODate(date)) throw Error('Expected YYYY-MM-DD.');
      const id = get('id');
      if (id && ids.has(id)) throw Error('Repeated transaction ID ' + id);
      if (id) ids.add(id);
      if (mapping.type && !get('type')) throw Error('Missing transaction type.');
      const a = accountFor(mapping.account ? get('account') : opts.fallback.trim(),mapping.account,date,get('currency'));
      const signed = money(get('amount'),a.currencyCode,opts.minor);
      const amountMinor = Math.abs(signed);
      const raw = get('type').toLowerCase();
      const type = raw || (get('to') ? 'transfer' : signed < 0 ? 'expense' : 'income');
      const common = { amountMinor, date, notes: get('notes'), description: get('description') };
      const signature = JSON.stringify([a.id,type,get('to'),get('category'),common]);
      if (seen.has(signature)) duplicates++;
      seen.add(signature);
      if (type === 'transfer') {
        if (get('category')) throw Error('Transfer has a category that cannot be preserved.');
        const dest = accountFor(get('to'),mapping.to,date,a.currencyCode);
        const draft = { ...common, fromAccountId: a.id, toAccountId: dest.id };
        const issue = Object.values(validateTransfer(draft,ctx))[0];
        if (issue) throw Error(issue);
        push(buildTransfer(draft,ctx,meta));
        expected.set(dest.id,sumMinor([expected.get(dest.id)!,amountMinor]));
      } else {
        if (type !== 'income' && type !== 'expense') throw Error('Unknown transaction type ' + type);
        if (get('to') || (type === 'income' && signed < 0)) throw Error('Conflicting amount or destination.');
        const label = get('category');
        const name = label && norm(mapping.category).endsWith('id') ? categoryIds.get(label) : label || 'Uncategorized';
        if (!name || name.length > 40) throw Error('Unknown or invalid category ' + label);
        referenceCategories.delete(name);
        const key = type + ':' + name;
        let category = categories.get(key);
        if (!category) {
          category = { id: meta.newId(), name, type, iconKey: 'tag', colorToken: 'c1', parentCategoryId: null, isSystem: false, systemKey: null, isArchived: false, sortOrder: categories.size, createdAt: now, updatedAt: now };
          categories.set(key,category);
          ctx.categories.set(category.id,category);
          state.categories.push(category);
        }
        const draft = { ...common, type, accountId: a.id, categoryId: category.id } as const;
        const issue = Object.values(validateEntry(draft,ctx))[0];
        if (issue) throw Error(issue);
        push(buildEntry(draft,ctx,meta));
      }
      expected.set(a.id,sumMinor([expected.get(a.id)!,type === 'income' ? amountMinor : -amountMinor]));
    } catch (error) {
      errors.push(`Record ${index+1}: ${error instanceof Error ? error.message : 'Invalid data'}`);
    }
  }
  if (errors.length) throw Error(errors.join('\n'));
  for (const [account, opening] of openings) push(buildOpeningEntry(account, opening, meta));
  if (referenceCategories.size) excluded.push('Unused categories: ' + [...referenceCategories].join(', '));
  const balances = balancesByAccount(state);
  for (const a of state.accounts) {
    if (!a.openingDate) throw Error('Supply an opening date for unused account ' + a.name);
    if (balances.get(a.id) !== expected.get(a.id) || (closing.has(a.id) && closing.get(a.id) !== expected.get(a.id)))
      throw Error('Balance mismatch for ' + a.name + '. Check opening balance, units and transaction types.');
  }
  const problems = checkLedgerIntegrity(state);
  if (problems.length) throw Error(problems.join('\n'));
  return { state, balances, excluded, duplicates, count: rows.length, reconciled: closing.size };
}
export type Plan = ReturnType<typeof planImport>;
