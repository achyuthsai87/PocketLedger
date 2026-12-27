import { toDecimalString } from '@/domain/money';
import { accountTypeLabel, type Account, type Category, type JournalEntry, type Posting, type Settings } from '@/domain/types';
import { canonicalJSON, type BackupData } from './backup';

/**
 * How records map to the Google Sheet. One row per record, keyed by its
 * stable ID. A journal entry travels together with all of its debit and
 * credit lines in one row, so the sheet can never hold half a transaction.
 * Readable columns are for you; the app restores only from the exact copy
 * in the hidden "_json" column.
 */

export const TABS = {
  entries: 'Transactions',
  accounts: 'Accounts',
  categories: 'Categories',
  statements: 'Card Statements',
  budgets: 'Budgets',
  goals: 'Savings Goals',
  goalContributions: 'Goal Contributions',
  savedFilters: 'Saved Filters',
  recurring: 'Recurring Rules',
  holdings: 'Holdings',
  settings: 'Settings',
} as const;
export type SyncTab = (typeof TABS)[keyof typeof TABS];
export const SYNC_TABS = Object.values(TABS) as SyncTab[];

export const HEADERS: Record<SyncTab, string[]> = {
  Transactions: ['Date', 'Type', 'Status', 'Description', 'Merchant or payer', 'Accounts', 'Categories', 'Amount', 'Currency', 'Notes', 'In trash'],
  Accounts: ['Name', 'Type', 'Currency', 'Opening date', 'Institution', 'Archived'],
  Categories: ['Name', 'Type', 'Archived'],
  'Card Statements': ['Card', 'Statement date', 'Statement balance', 'Minimum payment', 'Due date'],
  Budgets: ['Category', 'Period', 'Amount', 'Currency'],
  'Savings Goals': ['Name', 'Target', 'Currency', 'Target date', 'Kept in', 'Archived'],
  'Goal Contributions': ['Goal', 'Date', 'Amount', 'Note'],
  'Saved Filters': ['Name'],
  'Recurring Rules': ['Name', 'Type', 'Amount', 'Currency', 'Repeats', 'First due', 'Ends', 'Account', 'To account', 'Paused'],
  Holdings: ['Account', 'Name', 'Symbol', 'Units', 'Cost', 'Value', 'Currency', 'Value date'],
  Settings: ['Your name', 'Main currency', 'Week starts on', 'Month starts on day'],
};

/** Settings shared between your devices. Theme, motion and similar stay per device. */
export type SyncedSettings = Pick<Settings, 'ownerName' | 'baseCurrency' | 'weekStartsOn' | 'monthStartDay' | 'reminderLeadDays' | 'payday' | 'cushions' | 'notBills' | 'notDuplicates'>;

type Cell = string | number | boolean | null;

export interface LocalRecord {
  tab: SyncTab;
  id: string;
  key: string;
  /** Canonical JSON: exactly what is stored in the sheet's "_json" column. */
  json: string;
  jsonHash: string;
  cells: Cell[];
  cellsHash: string;
}

export const recordKey = (tab: string, id: string) => `${tab}|${id}`;

/* ---------------- fingerprints ---------------- */

function cyrb53(str: string, seed: number): number {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/** A fast 106-bit fingerprint for change detection (not for security). */
function fingerprint(text: string): string {
  return cyrb53(text, 1).toString(16).padStart(14, '0') + cyrb53(text, 2).toString(16).padStart(14, '0');
}

/**
 * Revision for a change. Deterministic: the same change from the same
 * starting revision on the same device always gets the same revision, so
 * a retry is recognised by the sheet instead of being written twice.
 */
export function revisionFor(base: string | null, device: string, jsonHash: string, cellsHash: string, del: boolean): string {
  return `r${fingerprint(`${base ?? ''}|${device}|${jsonHash}|${cellsHash}|${del ? 1 : 0}`).slice(0, 24)}`;
}

/* ---------------- records from local data ---------------- */

import { unitsText } from '@/domain/holdings';
import { PAY_FREQUENCY_LABEL, readCushions, readPaySchedule, type PaySchedule } from '@/domain/payday';
const num = (minor: number, currency: string) => Number(toDecimalString(minor, currency));
const KIND: Record<string, string> = { income: 'Income', expense: 'Expense', transfer: 'Transfer', refund: 'Refund', adjustment: 'Adjustment', opening: 'Opening balance' };
const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function syncedSettingsOf(s: Partial<Settings> | null | undefined): SyncedSettings {
  return {
    ownerName: s?.ownerName ?? '',
    baseCurrency: s?.baseCurrency ?? 'USD',
    weekStartsOn: s?.weekStartsOn ?? 0,
    monthStartDay: s?.monthStartDay ?? 1,
    reminderLeadDays: s?.reminderLeadDays ?? 5,
    // Only when set, so a sheet written before payday existed isn't rewritten for nothing.
    ...(s?.payday ? { payday: s.payday } : {}),
    ...(s?.cushions && Object.keys(s.cushions).length ? { cushions: s.cushions } : {}),
    ...(s?.notBills?.length ? { notBills: s.notBills } : {}),
    ...(s?.notDuplicates?.length ? { notDuplicates: s.notDuplicates } : {}),
  };
}

export interface EntryRecord {
  entry: JournalEntry;
  lines: Posting[];
}

function entryCells(e: JournalEntry, lines: Posting[], accounts: Map<string, Account>, categories: Map<string, Category>): Cell[] {
  const acct = lines.filter((l) => l.ledgerKind === 'account');
  const main = e.kind === 'transfer' ? acct.find((l) => l.amountMinor < 0) : acct[0];
  const cur = main?.currencyCode ?? lines[0]?.currencyCode ?? '';
  const amount = e.kind === 'transfer' || acct.length <= 1 ? Math.abs(main?.amountMinor ?? 0) : Math.abs(acct.reduce((s, l) => s + (l.currencyCode === cur ? l.amountMinor : 0), 0));
  const names = (e.kind === 'transfer' ? [...acct].sort((a, b) => a.amountMinor - b.amountMinor) : acct).map((l) => accounts.get(l.ledgerId)?.name ?? '?');
  return [
    e.date, KIND[e.kind] ?? e.kind, e.status === 'pending' ? 'Pending' : 'Posted', e.transactionTitle ?? e.description ?? '', e.merchant ?? e.payer ?? '',
    names.join(e.kind === 'transfer' ? ' → ' : ', '),
    // Largest part first (line ids are random, so they can't decide the order).
    [...new Set(lines.filter((l) => l.ledgerKind === 'category').sort((x, y) => Math.abs(y.amountMinor) - Math.abs(x.amountMinor) || x.ledgerId.localeCompare(y.ledgerId)).map((l) => categories.get(l.ledgerId)?.name ?? '?'))].join(', '),
    cur ? num(amount, cur) : 0, cur, e.notes ?? '', e.deletedAt ? 'Yes' : '',
  ];
}

/** Every record as it would appear in the sheet. */
export function localRecords(data: BackupData): Map<string, LocalRecord> {
  const accounts = new Map(data.accounts.map((a) => [a.id, a]));
  const categories = new Map(data.categories.map((c) => [c.id, c]));
  const goals = new Map(data.goals.map((g) => [g.id, g]));
  const lines = new Map<string, Posting[]>();
  for (const p of data.postings) {
    const list = lines.get(p.entryId);
    if (list) list.push(p);
    else lines.set(p.entryId, [p]);
  }
  const out = new Map<string, LocalRecord>();
  const add = (tab: SyncTab, id: string, value: unknown, cells: Cell[]) => {
    const json = canonicalJSON(value);
    const key = recordKey(tab, id);
    out.set(key, { tab, id, key, json, jsonHash: fingerprint(json), cells, cellsHash: fingerprint(JSON.stringify(cells)) });
  };
  for (const e of data.entries) {
    const ls = [...(lines.get(e.id) ?? [])].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    add(TABS.entries, e.id, { entry: e, lines: ls } satisfies EntryRecord, entryCells(e, ls, accounts, categories));
  }
  for (const a of data.accounts) add(TABS.accounts, a.id, a, [a.name, accountTypeLabel(a), a.currencyCode, a.openingDate, a.institutionLabel ?? '', a.isArchived ? 'Yes' : '']);
  for (const c of data.categories) add(TABS.categories, c.id, c, [c.name, c.type === 'income' ? 'Income' : 'Spending', c.isArchived ? 'Yes' : '']);
  for (const s of data.statements) {
    const cur = accounts.get(s.accountId)?.currencyCode ?? 'USD';
    add(TABS.statements, s.id, s, [accounts.get(s.accountId)?.name ?? '?', s.statementDate, num(s.statementBalanceMinor, cur), num(s.minimumPaymentMinor, cur), s.dueDate]);
  }
  for (const b of data.budgets) {
    const latest = b.amounts[b.amounts.length - 1]?.amountMinor ?? 0;
    add(TABS.budgets, b.id, b, [b.rules?.name || (b.categoryId ? categories.get(b.categoryId)?.name ?? '?' : 'All spending'), b.period === 'monthly' ? 'Monthly' : `${b.startDate ?? ''} to ${b.endDate ?? ''}`, num(latest, b.currencyCode), b.currencyCode]);
  }
  for (const g of data.goals) add(TABS.goals, g.id, g, [g.name, num(g.targetMinor, g.currencyCode), g.currencyCode, g.targetDate ?? '', g.accountId ? accounts.get(g.accountId)?.name ?? '' : '', g.isArchived ? 'Yes' : '']);
  for (const c of data.goalContributions) {
    const g = goals.get(c.goalId);
    add(TABS.goalContributions, c.id, c, [g?.name ?? '?', c.date, num(c.amountMinor, g?.currencyCode ?? 'USD'), c.note ?? '']);
  }
  for (const f of data.savedFilters) add(TABS.savedFilters, f.id, f, [f.name]);
  for (const r of data.recurring) {
    const cur = accounts.get(r.accountId)?.currencyCode ?? 'USD';
    add(TABS.recurring, r.id, r, [r.name, r.kind === 'income' ? 'Income' : r.kind === 'transfer' ? 'Transfer' : 'Expense', num(r.amountMinor, cur), cur, r.frequency, r.startDate, r.endDate ?? '', accounts.get(r.accountId)?.name ?? '?', r.toAccountId ? accounts.get(r.toAccountId)?.name ?? '?' : '', r.isPaused ? 'Yes' : '']);
  }
  for (const h of data.holdings) {
    const cur = accounts.get(h.accountId)?.currencyCode ?? 'USD';
    add(TABS.holdings, h.id, h, [accounts.get(h.accountId)?.name ?? '?', h.name, h.symbol ?? '', unitsText(h.unitsMicro), num(h.costMinor, cur), num(h.valueMinor, cur), cur, h.valueDate]);
  }
  const s = syncedSettingsOf(data.settings);
  add(TABS.settings, 'app', s, [s.ownerName ?? '', s.baseCurrency, WEEKDAY[s.weekStartsOn] ?? '', s.monthStartDay]);
  return out;
}

/** True when the device holds data of its own (beyond the built-in categories and settings). */
export function hasOwnData(data: BackupData): boolean {
  return data.accounts.length > 0 || data.entries.length > 0 || data.budgets.length > 0 || data.goals.length > 0 || data.statements.length > 0 || data.recurring.length > 0 || data.holdings.length > 0;
}

/* ---------------- records from the sheet ---------------- */

export interface RemoteRecord {
  tab: string;
  id: string;
  rev: string;
  base: string | null;
  device: string;
  del: boolean;
  updated: string;
  seq: number;
  json: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Parse one sheet record and check it is shaped like the record it claims
 * to be (the full double-entry checks run on the whole data set after).
 * Returns null if the row is damaged.
 */
export function parseRemote(r: RemoteRecord): unknown | null {
  if (r.del) return null;
  let v: unknown;
  try {
    v = JSON.parse(r.json);
  } catch {
    return null;
  }
  if (!isObj(v)) return null;
  if (r.tab === TABS.entries) {
    const e = v.entry, ls = v.lines;
    if (!isObj(e) || e.id !== r.id || !Array.isArray(ls)) return null;
    if (ls.some((l) => !isObj(l) || l.entryId !== r.id || typeof l.id !== 'string' || !Number.isSafeInteger(l.amountMinor))) return null;
    return v;
  }
  if (r.tab === TABS.settings) return r.id === 'app' ? v : null;
  if (!(SYNC_TABS as string[]).includes(r.tab)) return null;
  return v.id === r.id ? v : null;
}

/** Content fingerprint of a parsed sheet record (same as for the local record). */
export function remoteJsonHash(value: unknown): string {
  return fingerprint(canonicalJSON(value));
}

/** Rebuild the full data set from sheet records (for "start from the sheet"). */
export function dataFromRemote(records: RemoteRecord[], localSettings: Settings | null): { data: BackupData; damaged: RemoteRecord[] } {
  const data: BackupData = { accounts: [], entries: [], postings: [], categories: [], statements: [], budgets: [], goals: [], goalContributions: [], savedFilters: [], recurring: [], holdings: [], settings: localSettings };
  const damaged: RemoteRecord[] = [];
  for (const r of records) {
    if (r.del) continue;
    const v = parseRemote(r);
    if (v === null) {
      if ((SYNC_TABS as string[]).includes(r.tab)) damaged.push(r);
      continue;
    }
    switch (r.tab) {
      case TABS.entries: {
        const er = v as EntryRecord;
        data.entries.push(er.entry);
        data.postings.push(...er.lines);
        break;
      }
      case TABS.accounts: data.accounts.push(v as BackupData['accounts'][number]); break;
      case TABS.categories: data.categories.push(v as BackupData['categories'][number]); break;
      case TABS.statements: data.statements.push(v as BackupData['statements'][number]); break;
      case TABS.budgets: data.budgets.push(v as BackupData['budgets'][number]); break;
      case TABS.goals: data.goals.push(v as BackupData['goals'][number]); break;
      case TABS.goalContributions: data.goalContributions.push(v as BackupData['goalContributions'][number]); break;
      case TABS.savedFilters: data.savedFilters.push(v as BackupData['savedFilters'][number]); break;
      case TABS.recurring: data.recurring.push(v as BackupData['recurring'][number]); break;
      case TABS.holdings: data.holdings.push(v as BackupData['holdings'][number]); break;
      case TABS.settings: data.settings = { ...(localSettings ?? ({} as Settings)), ...pickSynced(v) }; break;
    }
  }
  return { data, damaged };
}

export function pickSynced(v: unknown): Partial<SyncedSettings> {
  const o = isObj(v) ? v : {};
  const out: Partial<SyncedSettings> = {};
  if (typeof o.ownerName === 'string') out.ownerName = o.ownerName.slice(0, 40);
  if (typeof o.baseCurrency === 'string') out.baseCurrency = o.baseCurrency;
  if (Number.isInteger(o.weekStartsOn) && (o.weekStartsOn as number) >= 0 && (o.weekStartsOn as number) <= 6) out.weekStartsOn = o.weekStartsOn as number;
  if (Number.isInteger(o.monthStartDay) && (o.monthStartDay as number) >= 1 && (o.monthStartDay as number) <= 28) out.monthStartDay = o.monthStartDay as number;
  if (Number.isInteger(o.reminderLeadDays) && (o.reminderLeadDays as number) >= 0 && (o.reminderLeadDays as number) <= 60) out.reminderLeadDays = o.reminderLeadDays as number;
  // A record without these means none is set (written by a device that has none, or before payday existed).
  out.payday = readPaySchedule(o.payday);
  out.cushions = readCushions(o.cushions);
  const keys = (v: unknown) => (Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string' && k.length <= 300).slice(0, 500) : []);
  out.notBills = keys(o.notBills);
  out.notDuplicates = keys(o.notDuplicates);
  return out;
}

/** A short readable summary of a record version, for the conflict screen. */
export function describeRecord(tab: string, json: string | null): string {
  if (json === null) return 'Deleted';
  let v: unknown;
  try {
    v = JSON.parse(json);
  } catch {
    return 'Damaged in the sheet';
  }
  if (!isObj(v)) return 'Damaged in the sheet';
  if (tab === TABS.entries && isObj(v.entry)) {
    const e = v.entry as unknown as JournalEntry, ls = (Array.isArray(v.lines) ? v.lines : []) as Posting[];
    const acct = ls.filter((l) => l.ledgerKind === 'account');
    const main = e.kind === 'transfer' ? acct.find((l) => l.amountMinor < 0) : acct[0];
    const amt = main ? `${toDecimalString(Math.abs(main.amountMinor), main.currencyCode)} ${main.currencyCode}` : '';
    return [e.date, KIND[e.kind] ?? e.kind, e.transactionTitle || e.description || e.merchant || e.payer || '', amt, e.deletedAt ? '(in trash)' : ''].filter(Boolean).join(' · ');
  }
  if (tab === TABS.settings) {
    return Object.entries(pickSynced(v))
      .filter(([, x]) => x !== null && !(typeof x === 'object' && !Object.keys(x).length))
      .map(([k, x]) => `${k}: ${k === 'payday' ? PAY_FREQUENCY_LABEL[(x as PaySchedule).frequency] : typeof x === 'object' ? JSON.stringify(x) : String(x)}`).join(' · ');
  }
  const name = typeof v.name === 'string' ? v.name : '';
  const extra = typeof v.updatedAt === 'string' ? `updated ${v.updatedAt.slice(0, 16).replace('T', ' ')}` : '';
  return [name, extra].filter(Boolean).join(' · ') || tab;
}
