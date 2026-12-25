import { Ask } from './ask';
import { nowISO, todayIn, type ISODate } from '@/domain/dates';
import { balancesByAccount } from '@/domain/ledger';
import { isSupportedCurrency, sumMinor, toDecimalString } from '@/domain/money';
import { ACCOUNT_TYPES, type Account, type AccountType, type Category, type LedgerState, type RecurringRule } from '@/domain/types';
import { buildEntry, buildOpeningEntry, buildTransfer, checkLedgerIntegrity, makeCtx, validateEntry, validateTransfer, type EntryDraft } from '@/domain/validation';
import { norm, type Field, type Mapping } from './fields';
import type { Row, Tables } from './files';
import { planRepeats, type Repeat } from './repeats';
import { amountReader, dateReader, knownType, type DateOrder, type DecimalMark, type RowType } from './values';

export function columns(rows: Row[]) {
  const all = new Set<string>();
  for (const r of rows) for (const k of Object.keys(r)) all.add(k);
  return [...all];
}
/** The distinct values of columns that hold only a few, so an unknown type can be explained. */
export function choices(rows: Row[]) {
  return Object.fromEntries(columns(rows).flatMap(c => {
    const values = new Set<string>();
    for (const r of rows) {
      const v = r[c]?.trim();
      if (v) values.add(v);
      if (values.size > 12) return [];
    }
    return [[c, [...values]]];
  })) as Record<string,string[]>;
}

const ACCOUNT_KINDS: Record<string,AccountType> = {
  bank: 'checking', bankaccount: 'checking', current: 'checking', currentaccount: 'checking', checkingaccount: 'checking', debitcard: 'checking', general: 'checking',
  savingsaccount: 'savings', saving: 'savings', wallet: 'cash', card: 'credit_card', credit: 'credit_card', cc: 'credit_card', creditcardaccount: 'credit_card',
  investments: 'investment', brokerage: 'investment', loan: 'other_debt', debt: 'other_debt', liability: 'other_debt', mortgage: 'other_debt', asset: 'other_asset',
};
/** What an account's own name says it is, for the many files that don't store a type. */
export function kindFromName(name: string): AccountType | null {
  const has = (r: RegExp) => r.test(name);
  if (has(/\bdebit\b|\bcredit union\b/i)) return 'checking';
  if (has(/\bloans?\b|\bmortgage\b|\bemi\b/i)) return 'other_debt';
  if (has(/\bcredit\b|\bcc\b|\bamex\b|\bcards?\b/i) && !has(/\b(gift|prepaid|travel|forex|metro) cards?\b/i)) return 'credit_card';
  if (has(/\binvest|\bstocks?\b|\bshares\b|\bmutual funds?\b|\bdemat\b|\bbroker|\bcrypto\b|\bppf\b|\bepf\b|\bnps\b|\b401\(?k\b/i)) return 'investment';
  if (has(/\bsavings?\b|\bfixed deposit\b|\bemergency fund\b/i)) return 'savings';
  if (has(/\bcash\b|\bwallet\b/i)) return 'cash';
  if (has(/\bbank\b|\bchecking\b|\bcurrent\b|\bsalary\b/i)) return 'checking';
  return null;
}
const ACCOUNT_COLUMNS = ['id','uuid','name','currency','currencycode','type','accounttype','openingdate','openingbalance','openingbalanceminor','initialbalance','startingbalance','balance','balanceminor'];
const FLAGS = ['deleted','isdeleted','deletedat','void','isvoid','pending','ispending'];

export interface Options {
  table: string;
  mapping: Mapping;
  currency: string;
  minor: boolean;
  fallback: string;
  dateOrder?: DateOrder;
  decimal?: DecimalMark;
  /** What this app's own type words or codes mean. */
  types?: Record<string, RowType | 'skip'>;
  /** Added to every account name, to keep them apart from accounts already here. */
  suffix?: string;
  keepExtra?: boolean;
  ignoreBalances?: boolean;
  /** Payments the other app was set to repeat. */
  repeats?: Repeat[];
  today?: ISODate;
}

interface Line {
  record: number; row: Row; type: RowType; account: Account; date: ISODate; signed: number;
  other?: Account; toAmount?: number; category: string; id: string; common: { description: string; notes: string }; merchant: string;
}

export function planImport(tables: Tables, opts: Options, fileNotes: string[] = [], fileNotices: string[] = []) {
  const { table, mapping } = opts;
  const rows = tables.get(table);
  if (!rows?.length || !mapping.date || !(mapping.amount || mapping.debit || mapping.credit)) throw Error('Choose a transaction table, date and amount.');
  if (mapping.amount && (mapping.debit || mapping.credit)) throw Error('Choose either one amount column, or money out and money in.');
  const used = Object.values(mapping).filter(Boolean);
  if (new Set(used).size !== used.length) throw Error('Use a different column for each field.');
  const suffix = opts.suffix?.trim() ? ' ' + opts.suffix.trim() : '';
  const cell = (row: Row, column: string) => column && Object.hasOwn(row, column) ? row[column]!.trim() : '';

  /** Left out of the import. */
  const excluded = [...fileNotes];
  /** Imported, but not exactly as written. */
  const changed = new Map<string, number[]>();
  const file = <T>(map: Map<string,T[]>, k: string, v: T) => { const list = map.get(k); if (list) list.push(v); else map.set(k,[v]); };
  const note = (text: string, record: number) => file(changed,text,record);
  const left = new Map<string, number[]>();
  const errors: string[] = [];
  const attempt = (record: number, run: () => void) => {
    try { run(); } catch (e) { if (e instanceof Ask) throw e; errors.push(`Record ${record}: ${e instanceof Error ? e.message : 'Invalid data'}`); }
  };
  const stopOnErrors = () => {
    if (!errors.length) return;
    const more = errors.length - 20;
    throw Error(errors.slice(0, 20).join('\n') + (more > 0 ? `\n…and ${more} more.` : ''));
  };

  const now = nowISO();
  const meta = { now, newId: () => crypto.randomUUID() };
  const state: LedgerState = { accounts: [], categories: [], entries: [], postings: [], statements: [] };
  const ctx = makeCtx(state);
  const accounts = new Map<string,Account>();
  const categories = new Map<string,Category>();
  const accountIds = new Map<string,Account>();
  const categoryIds = new Map<string,string>();
  const referenceCategories = new Set<string>();
  const expected = new Map<string,number>();
  const closing = new Map<string,number>();
  const openings = new Map<Account,number>();
  const fixedDates = new Set<string>();
  /** Accounts whose type neither the file nor their name tells. */
  const untyped = new Set<string>();
  let hasAccounts = false;
  let assumedCurrency = false;
  const assumed = new Set<string>();
  function push(result: ReturnType<typeof buildEntry>) {
    state.entries.push(result.entry);
    state.postings.push(...result.postings);
  }
  const key = (name: string) => name.trim().toLowerCase();
  function addAccount(name: string, currencyCode: string, date: string, given?: AccountType, opening = 0) {
    if (!name || accounts.has(key(name))) throw Error('Missing or duplicate account name: ' + name);
    if (!isSupportedCurrency(currencyCode)) throw Error(`Unknown currency “${currencyCode}” for ${name}.`);
    const kind = given ?? kindFromName(name);
    const account: Account = {
      name: name + suffix, currencyCode, id: meta.newId(), accountType: kind ?? 'checking', openingDate: date, isArchived: false,
      institutionLabel: null, sortOrder: accounts.size, debt: null, createdAt: now, updatedAt: now,
    };
    if (account.name.length > 60) throw Error(`The account name “${account.name}” is longer than 60 characters.`);
    if (!kind) untyped.add(account.id);
    accounts.set(key(name),account);
    ctx.accounts.set(account.id,account);
    state.accounts.push(account);
    expected.set(account.id,opening);
    if (opening) openings.set(account, opening);
    return account;
  }
  function link<T>(map: Map<string,T>, id: string | undefined, value: T) {
    if (!id) return;
    if (map.has(id)) throw Error('Duplicate reference ID ' + id);
    map.set(id,value);
  }

  for (const [name,list] of tables) {
    if (name === table) continue;
    const accountTable = /^(accounts?|wallets?)$/i.test(name);
    if (accountTable && !mapping.account && list.length > 1) throw Error('This file has several accounts. Match the account column so they stay separate.');
    const isAccount = accountTable && !!mapping.account;
    if (!isAccount && !/^categor(y|ies)$/i.test(name)) {
      excluded.push(`${name} (${list.length} rows)`);
      continue;
    }
    if (isAccount) hasAccounts = true;
    const known = isAccount ? ACCOUNT_COLUMNS : ['id','uuid','name'];
    const unused = columns(list).filter(c => !known.includes(norm(c)) && list.some(r => r[c]?.trim()));
    if (unused.length) excluded.push(name + ' unused columns: ' + unused.join(', '));
    const records = list.map(record => Object.fromEntries(Object.entries(record).map(([k,v]) => [norm(k),v.trim()])) as Partial<Record<string,string>>);
    const openingOf = (r: Partial<Record<string,string>>) => r.openingbalance || r.initialbalance || r.startingbalance || '';
    const amounts = amountReader(records.flatMap(r => [openingOf(r), r.balance ?? '']), opts.decimal ?? 'auto');
    const dates = dateReader(records.map(r => r.openingdate ?? ''), opts.dateOrder ?? 'auto');
    for (const r of records) {
      const id = r.id || r.uuid;
      if (!r.name) throw Error('Missing name in ' + name);
      if (!isAccount) { referenceCategories.add(r.name); link(categoryIds,id,r.name); continue; }
      if (!r.currency && !r.currencycode) assumedCurrency = true;
      const currency = (r.currency || r.currencycode || opts.currency).toUpperCase();
      if (!isSupportedCurrency(currency)) throw Error(`Unknown currency “${currency}” for ${r.name}.`);
      const major = openingOf(r);
      const opening = r.openingbalanceminor ? amounts.read(r.openingbalanceminor,currency,true).minor : major ? amounts.read(major,currency,false).minor : 0;
      const rawKind = r.accounttype || r.type || '';
      const code = rawKind.toLowerCase().replace(/[\s-]+/g,'_');
      const kind = Object.hasOwn(ACCOUNT_TYPES,code) ? code as AccountType : ACCOUNT_KINDS[code.replaceAll('_','')];
      let label = r.name;
      if (accounts.has(key(label))) {
        // Two accounts with one name can only be told apart when transactions use their IDs.
        if (!id || !norm(mapping.account).endsWith('id')) throw Error('Missing or duplicate account name: ' + label);
        label = `${r.name} (${currency})`;
        for (let n = 2; accounts.has(key(label)); n++) label = `${r.name} (${n})`;
        excluded.push(`Second account called ${r.name}: renamed ${label}`);
      }
      const a = addAccount(label,currency,r.openingdate ? dates.read(r.openingdate) : '',kind,opening);
      if (rawKind && !kind) excluded.push(`Account type “${rawKind}” of ${label}: imported as ${ACCOUNT_TYPES[a.accountType].label}`);
      if (r.openingdate) fixedDates.add(a.id);
      if (r.balanceminor) closing.set(a.id,amounts.read(r.balanceminor,currency,true).minor);
      else if (r.balance) closing.set(a.id,amounts.read(r.balance,currency,false).minor);
      link(accountIds,id,a);
    }
  }

  // Rows the other app itself doesn't count, and exact repeats of one record.
  const skip = (reason: string, record: number) => file(left,reason,record);
  const byId = new Map<string,string>();
  const statusColumns = columns(rows).filter(c => norm(c) === 'status' || FLAGS.includes(norm(c)));
  const kept: { record: number; row: Row }[] = [];
  rows.forEach((row, index) => {
    const record = index + 1;
    if (Object.values(row).every(v => !v.trim())) { skip('empty', record); return; }
    for (const c of statusColumns) {
      if (used.includes(c)) continue;
      const value = cell(row, c).toLowerCase();
      if (!value) continue;
      if (norm(c) !== 'status') {
        if (!/^(0|false|no|n)$/.test(value)) { skip('deleted, void or pending, not posted', record); return; }
      } else if (/^(pending|uncleared|scheduled|planned|draft|future|void|voided|cancell?ed|deleted|failed|declined|reversed|rejected|reverted)$/.test(value)) {
        skip('deleted, void or pending, not posted', record);
        return;
      } else if (!/^(posted|cleared|completed?|reconciled|confirmed|done|settled|paid|booked|success|successful|active|normal)$/.test(value))
        note(`Status “${value.slice(0,30)}” isn’t known here; imported as posted`, record);
    }
    const id = cell(row, mapping.id);
    if (id) {
      const text = JSON.stringify(row);
      if (byId.get(id) === text) { skip('exact repeats of a record with the same ID', record); return; }
      byId.set(id, text);
    }
    kept.push({ record, row });
  });
  if (!kept.length) throw Error('This file has no posted transactions.');

  const amountColumns = [mapping.amount, mapping.debit, mapping.credit, mapping.toAmount].filter(Boolean);
  const blank = (s: string) => /^[-–—]?$/.test(s);
  const amounts = amountReader(kept.flatMap(({ row }) => amountColumns.map(c => cell(row, c)).filter(s => !blank(s))), opts.decimal ?? 'auto');
  const dates = dateReader(kept.map(({ row }) => cell(row, mapping.date)), opts.dateOrder ?? 'auto');
  const settledColumns = new Set([...used, ...statusColumns]);
  const extra = columns(rows).filter(c => !settledColumns.has(c) && rows.some(r => r[c]?.trim()));

  function accountFor(raw: string, field: string, currency: string) {
    const byRef = field && norm(field).endsWith('id');
    if (!raw) throw Error('Missing account.');
    if (byRef && hasAccounts) {
      const a = accountIds.get(raw);
      if (!a) throw Error('Unknown account ' + raw);
      if (currency && currency !== a.currencyCode) throw Error('Currency mismatch for ' + a.name);
      return a;
    }
    const name = byRef && /^\d+$/.test(raw) ? 'Account ' + raw : raw;
    const a = accounts.get(key(name));
    if (hasAccounts && !a) throw Error('Unknown account ' + name);
    if (!a) {
      const added = addAccount(name,currency || opts.currency,'');
      if (!currency) { assumedCurrency = true; assumed.add(added.id); }
      return added;
    }
    if (!currency || currency === a.currencyCode) return a;
    if (hasAccounts) throw Error('Currency mismatch for ' + name);
    // An account here holds one currency, so a wallet with several becomes one account for each.
    const own = `${name} (${currency})`;
    return accounts.get(key(own)) ?? addAccount(own,currency,'');
  }

  function unknownTypes() {
    const found = new Map<string,{ value: string; count: number; example: string }>();
    for (const { row } of kept) {
      const value = cell(row,mapping.type);
      if (!value || opts.types?.[value] || knownType(value)) continue;
      const seen = found.get(value);
      if (seen) seen.count++;
      else found.set(value,{ value, count: 1, example: [mapping.description,mapping.merchant,mapping.category,mapping.date].map(c => cell(row,c)).find(Boolean)!.slice(0,40) + ' · ' + (cell(row,mapping.amount) || cell(row,mapping.debit) || cell(row,mapping.credit)) });
    }
    return [...found.values()].slice(0,20);
  }
  const lines: Line[] = [];
  let debitSigns = 0;
  for (const { record, row } of kept) attempt(record, () => {
    const get = (field: Field) => cell(row, mapping[field]);
    const date = dates.read(get('date'));
    const rawType = get('type');
    if (mapping.type && !rawType) throw Error('Missing transaction type.');
    const chosen: RowType | 'skip' | undefined = opts.types?.[rawType] ?? knownType(rawType);
    if (rawType && !chosen) throw new Ask({ kind: 'types', values: unknownTypes() },`Unknown transaction type “${rawType.slice(0,40)}”. Choose what it means.`);
    if (chosen === 'skip') { skip(`type “${rawType.slice(0,40)}”, which you left out`, record); return; }

    let raw = get('amount');
    let side = 0;
    if (!mapping.amount) {
      const out = blank(get('debit')) ? '' : get('debit');
      const inn = blank(get('credit')) ? '' : get('credit');
      const zero = (s: string) => !/[1-9]/.test(s);
      if (!out && !inn) throw Error('No amount.');
      if (out && inn && !zero(out) && !zero(inn)) throw Error('Money out and money in are both filled in.');
      side = out && !zero(out) ? -1 : 1;
      raw = side < 0 ? out : inn || out;
    }
    if (!raw) throw Error('No amount.');
    const currency = get('currency').toUpperCase() || amounts.currency(raw);
    if (currency && !isSupportedCurrency(currency)) throw Error(`Unknown currency “${get('currency').slice(0,20)}”.`);
    const account = accountFor(mapping.account ? get('account') : opts.fallback.trim(),mapping.account,currency);
    let signed: number;
    try { signed = amounts.read(raw,account.currencyCode,opts.minor).minor; }
    catch (e) {
      // Asking which currency “$” is only helps where the file itself didn't already say.
      if (e instanceof Ask && e.question.kind === 'currency' && !assumed.has(account.id)) throw Error(e.message,{ cause: e });
      throw e;
    }
    if (side) {
      if (signed < 0) debitSigns |= side < 0 ? 1 : 4;
      else if (signed > 0 && side < 0) debitSigns |= 2;
      if (debitSigns === 3 || debitSigns >= 4) throw Error('A negative amount in the money out or money in column could mean either direction.');
      signed = side * Math.abs(signed);
    }
    if (!signed) { skip('zero amount', record); return; }

    const to = get('to');
    const rawTo = get('toAmount');
    const other = to ? accountFor(to,mapping.to,rawTo ? amounts.currency(rawTo) : account.currencyCode) : undefined;
    const toAmount = other && rawTo && !blank(rawTo) ? Math.abs(amounts.read(rawTo,other.currencyCode,opts.minor).minor) : undefined;
    const type: RowType = chosen ?? (other ? 'transfer' : signed < 0 ? 'expense' : 'income');
    if (other && !type.startsWith('transfer')) throw Error('Conflicting transaction type and transfer destination.');

    const label = get('category');
    let category = label;
    if (label && norm(mapping.category).endsWith('id')) category = categoryIds.get(label) ?? (/^\d+$/.test(label) ? 'Category ' + label : label);
    referenceCategories.delete(category);

    // Text that doesn't fit its own field moves to the notes, so nothing is cut quietly.
    const notes = [get('notes')];
    let description = get('description');
    let merchant = get('merchant');
    if (merchant && (merchant.length > 80 || type.startsWith('transfer') || type === 'adjustment')) { notes.push('Payee: ' + merchant); merchant = merchant.length > 80 ? merchant.slice(0,80).trim() : ''; }
    if (description.length > 120) { notes.push(description); description = description.slice(0,120).trim(); }
    if (category && type.startsWith('transfer') && !/^(account )?transfers?$/i.test(category)) notes.push('Category: ' + category);
    if (category && type === 'adjustment') notes.push('Category: ' + category);
    if (opts.keepExtra) for (const c of extra) if (cell(row, c)) notes.push(`${c}: ${cell(row, c)}`);
    // A short title (“Chai”, “House Rent”) is what PocketLedger calls the merchant, so it is shown, searched and grouped as one.
    if (!merchant && description && description.length <= 80 && !type.startsWith('transfer') && type !== 'adjustment') { merchant = description; description = ''; }
    let text = notes.filter(Boolean).join('\n');
    if (text.length > 500) { note('Notes longer than 500 characters were shortened', record); text = text.slice(0,500).trim(); }
    lines.push({ record, row, type, account, date, signed, other, toAmount, category, id: get('id'), common: { description, notes: text }, merchant });
  });
  stopOnErrors();
  if (!lines.length) throw Error('This file has no transactions to import.');

  /* Which way "expense" amounts are written: all one sign means spending; in a mix, the rarer sign is money coming back. */
  const spending = lines.filter(l => l.type === 'expense');
  const minus = spending.filter(l => l.signed < 0).length;
  const plus = spending.length - minus;
  if (minus && plus && minus === plus && mapping.amount && mapping.type) throw Error('Half the expenses are negative and half are positive, so spending and refunds can’t be told apart.');
  const spendSign = !mapping.amount || minus > plus ? -1 : 1;
  for (const l of spending) if (minus && plus && Math.sign(l.signed) !== spendSign) {
    l.type = 'refund';
    note('Expenses with the opposite sign were imported as refunds', l.record);
  }

  /* Many apps write a transfer as two rows, one for each account. Join them, or the money would count twice. */
  const transfers = lines.filter(l => l.type === 'transfer');
  const bothSigns = transfers.some(l => l.signed < 0) && transfers.some(l => l.signed > 0);
  const oneSided = transfers.some(l => !l.other);
  for (const l of transfers) if (bothSigns || (oneSided && l.signed < 0)) l.type = l.signed < 0 ? 'transferout' : 'transferin';
  const outs = new Map<string,Line[]>();
  const pairKey = (l: Line) => [l.date, Math.abs(l.signed), l.account.currencyCode].join('|');
  for (const l of lines) if (l.type === 'transferout') file(outs,pairKey(l),l);
  const joined = new Set<Line>();
  let merged = 0;
  for (const l of lines) {
    if (l.type !== 'transferin') continue;
    const options = (outs.get(pairKey(l)) ?? []).filter(o => !joined.has(o) && o.account !== l.account
      && (!l.other || l.other === o.account) && (!o.other || o.other === l.account));
    const best = options.sort((a,b) => Number(!!b.id && b.id === l.id) - Number(!!a.id && a.id === l.id) || Math.abs(a.record - l.record) - Math.abs(b.record - l.record))[0];
    if (!best) continue;
    best.other = l.account;
    if (l.common.notes && !best.common.notes.includes(l.common.notes)) best.common.notes = [best.common.notes, l.common.notes].filter(Boolean).join('\n');
    if (l.common.description && l.common.description !== best.common.description) {
      if (best.common.description) best.common.notes = [best.common.notes, l.common.description].filter(Boolean).join('\n');
      else best.common.description = l.common.description;
    }
    if (best.common.notes.length > 500) { note('Notes longer than 500 characters were shortened', best.record); best.common.notes = best.common.notes.slice(0,500).trim(); }
    joined.add(best);
    joined.add(l);
    l.type = 'transfer';
    l.signed = 0;
    merged++;
  }

  const shortNames = new Map<string,string>();
  function categoryFor(type: 'income' | 'expense', label: string) {
    let name = label || 'Uncategorized';
    if (name.length > 40) {
      let short = shortNames.get(name);
      if (!short) {
        const taken = new Set(shortNames.values());
        short = name.slice(0,39).trim() + '…';
        for (let n = 2; taken.has(short); n++) short = name.slice(0,36).trim() + '… ' + n;
        shortNames.set(name,short);
        excluded.push(`Category name shortened to ${short}, from ${name}`);
      }
      name = short;
    }
    const k = type + ':' + name.toLowerCase();
    let category = categories.get(k);
    if (!category) {
      category = { id: meta.newId(), name, type, iconKey: 'tag', colorToken: 'c1', parentCategoryId: null, isSystem: false, systemKey: null, isArchived: false, sortOrder: categories.size, createdAt: now, updatedAt: now };
      categories.set(k,category);
      ctx.categories.set(category.id,category);
      state.categories.push(category);
    }
    return category.id;
  }

  const first = lines.reduce((min,l) => l.date < min ? l.date : min, lines[0]!.date);
  const last = lines.reduce((max,l) => l.date > max ? l.date : max, lines[0]!.date);
  const early = (a: Account, date: ISODate) => {
    if (a.openingDate && date >= a.openingDate) return;
    if (fixedDates.has(a.id)) { excluded.push(`Opening date of ${a.name}: moved earlier to fit its first transaction`); fixedDates.delete(a.id); }
    a.openingDate = date;
  };
  for (const l of lines) { early(l.account,l.date); if (l.other) early(l.other,l.date); }
  for (const a of state.accounts) a.openingDate ||= first;

  const move = (a: Account, by: number) => expected.set(a.id,sumMinor([expected.get(a.id)!,by]));
  const seen = new Set<string>();
  let duplicates = 0;
  for (const l of lines) attempt(l.record, () => {
    if (!l.signed) return;
    const amountMinor = Math.abs(l.signed);
    const common = { ...l.common, amountMinor, date: l.date };
    const signature = JSON.stringify([l.account.id,l.type,l.signed,l.other?.id,l.category,l.merchant,common]);
    if (seen.has(signature)) duplicates++;
    seen.add(signature);
    if (l.type.startsWith('transfer') && l.other) {
      const [from,to] = l.type === 'transferin' ? [l.other,l.account] : [l.account,l.other];
      // The row's own amount belongs to its own account; the second amount to the other one.
      const [sent,arrived] = l.type === 'transferin' ? [l.toAmount ?? amountMinor,amountMinor] : [amountMinor,l.toAmount ?? amountMinor];
      const foreign = from.currencyCode !== to.currencyCode;
      if (foreign && l.toAmount == null) throw Error(`A transfer from ${from.currencyCode} to ${to.currencyCode} needs the amount that arrived. Match “Amount received”.`);
      const draft = { ...common, amountMinor: sent, toAmountMinor: foreign ? arrived : null, fromAccountId: from.id, toAccountId: to.id };
      const issue = Object.values(validateTransfer(draft,ctx))[0] ?? (!foreign && sent !== arrived ? 'The amounts sent and received differ in the same currency.' : '');
      if (issue) throw Error(issue);
      push(buildTransfer(draft,ctx,meta));
      move(from,-sent);
      move(to,arrived);
      return;
    }
    if (l.type === 'transfer') throw Error('This transfer has no destination account.');
    let draft: EntryDraft;
    if (l.type === 'adjustment' || l.type === 'transferout' || l.type === 'transferin') {
      const up = l.type === 'adjustment' ? l.signed > 0 : l.type === 'transferin';
      if (l.type !== 'adjustment') note('Transfers whose other side isn’t in the file were imported as balance adjustments', l.record);
      draft = { ...common, type: 'adjustment', accountId: l.account.id, direction: up ? 'in' : 'out' };
    } else {
      if (l.type === 'income' && l.signed < 0) throw Error('Income with a negative amount.');
      draft = { ...common, type: l.type, accountId: l.account.id, categoryId: categoryFor(l.type === 'income' ? 'income' : 'expense',l.category), [l.type === 'income' ? 'payer' : 'merchant']: l.merchant };
    }
    const issue = Object.values(validateEntry(draft,ctx))[0];
    if (issue) throw Error(issue);
    push(buildEntry(draft,ctx,meta));
    const up = draft.type === 'income' || draft.type === 'refund' || draft.direction === 'in';
    move(l.account,up ? amountMinor : -amountMinor);
  });
  stopOnErrors();

  const planned = planRepeats(opts.repeats ?? [],{
    account: id => accountIds.get(id), category: categoryFor, accounts: state.accounts, categories: state.categories, today: opts.today ?? todayIn(), meta,
  });
  excluded.push(...planned.excluded);

  const records = (list: number[]) => `record${list.length > 1 ? 's' : ''} ${list.slice(0,10).join(', ')}${list.length > 10 ? ` and ${list.length - 10} more` : ''}`;
  let leftOut = 0;
  for (const [reason,list] of left) { leftOut += list.length; excluded.push(`${list.length} left out (${reason}): ${records(list)}`); }
  if (extra.length && !opts.keepExtra) excluded.push('Unused transaction columns: ' + extra.join(', '));
  if (referenceCategories.size) excluded.push('Unused categories: ' + [...referenceCategories].join(', '));
  const notices = [...fileNotices, ...[...changed].map(([text,list]) => `${text}: ${records(list)}`)];
  if (dates.localTime) notices.push('Dates were stored as moments in time, so each uses the day it was in this device’s time zone');

  for (const [account, opening] of openings) push(buildOpeningEntry(account, opening, meta));
  const balances = balancesByAccount(state);
  let reconciled = 0;
  for (const a of state.accounts) {
    const balance = balances.get(a.id) ?? 0;
    if (balance !== expected.get(a.id)) throw Error('Balance mismatch for ' + a.name + '. Check opening balance, units and transaction types.');
    if (!closing.has(a.id)) continue;
    if (closing.get(a.id) === balance) { reconciled++; continue; }
    const text = `Balance mismatch for ${a.name}: the file says ${toDecimalString(closing.get(a.id)!,a.currencyCode)} ${a.currencyCode}, its transactions add up to ${toDecimalString(balance,a.currencyCode)}`;
    if (opts.ignoreBalances) notices.push(text);
    else errors.push(text);
  }
  if (errors.length) throw new Ask({ kind: 'balances', lines: errors.map(e => e.replace('Balance mismatch for ','')) },errors.join('\n') + '\nCheck opening balances, units and transaction types.');
  // Every record read must be imported, joined to its other side, or listed as left out.
  const count = lines.length - merged;
  const entries = state.entries.length - openings.size;
  if (rows.length !== count + merged + leftOut || entries !== count) throw Error('Some records were not accounted for, so the import was stopped.');
  const problems = checkLedgerIntegrity(state);
  if (problems.length) throw Error(problems.join('\n'));
  // Money owed on an account nobody named as a card or loan: only the person knows what it is.
  const askType = state.accounts.filter(a => untyped.has(a.id) && (balances.get(a.id) ?? 0) < 0).map(a => a.id);
  return { state, rules: planned.rules, askType, balances, excluded, notices, duplicates, count, read: rows.length, merged, leftOut, first, last, reconciled, assumedCurrency };
}
export type Plan = ReturnType<typeof planImport>;

/** The plan with the account types the person chose, by account name. */
export function withTypes(plan: Plan, types: Record<string,AccountType>): Plan {
  const accounts = plan.state.accounts.map(a => ({ ...a, accountType: types[a.name] ?? a.accountType }));
  const debts = new Map(accounts.filter(a => ACCOUNT_TYPES[a.accountType].liability).map(a => [a.id,a.name]));
  const refused = (r: RecurringRule) => r.kind === 'income' && debts.has(r.accountId);
  return {
    ...plan, state: { ...plan.state, accounts }, rules: plan.rules.filter(r => !refused(r)), askType: plan.askType.filter(id => !types[accounts.find(a => a.id === id)!.name]),
    excluded: [...plan.excluded, ...plan.rules.filter(refused).map(r => `Repeating “${r.name}”: income can’t repeat into ${debts.get(r.accountId)}, which is a card or loan`)],
  };
}
