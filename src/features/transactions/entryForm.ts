import { accountLine, transferParts } from '@/domain/journal';
import { shownName } from '@/domain/merchants';
import { parseMoneyInput, parseMoneyMessage, toInputString } from '@/domain/money';
import type { LedgerState } from '@/domain/types';
import { entryDraftFromEntry, transferDraftFromEntry } from '@/domain/validation';

export type EntryMode = 'expense' | 'income' | 'transfer' | 'refund' | 'adjustment';

export interface EntryFormInit {
  manual?: boolean;
  fromStatement?: boolean;
  items?:SplitRow[];
  receiptPhotos?: File[];
  transactionTime?: string;
  sharedPhoto?: File;
  transactionTitle?: string;
  date?: string;
  receipt?: string;
  mode?: EntryMode;
  accountId?: string;
  toAccountId?: string;
  categoryId?: string;
  refundOfId?: string;
  statementId?: string;
  amount?: string;
  merchant?: string;
  payer?: string;
  tags?: string[];
  notes?: string;
}

export interface SplitRow {
  memo?: string;
  key: number;
  categoryId: string;
  amount: string;
}

export interface EntryForm {
  iou?: 'lent' | 'borrowed';
  person?: string;
  due?: string;
  mode: EntryMode;
  amount: string;
  toAmount: string;
  fee: string;
  interest: string;
  /** Part of a loan payment on top of the regular one. Absent in drafts saved before it existed. */
  extraPrincipal?: string;
  accountId: string;
  toAccountId: string;
  categoryId: string;
  splitOn: boolean;
  itemized?:boolean;
  removeItems?:boolean;
  splits: SplitRow[];
  date: string;
  transactionTime?: string;
  transactionTitle?: string;
  merchant: string;
  payer: string;
  receipt?: string;
  excludeBudget?: boolean;
  assignedBudget?: string;
  tags: string;
  notes: string;
  pending: boolean;
  refundOfId: string;
  direction: 'in' | 'out';
  statementId: string;
}

const LAST_KEY = 'pocketledger.lastUsed';

type LastUsed = Partial<Record<EntryMode, { accountId?: string; toAccountId?: string; categoryId?: string }>>;

export function readLastUsed(): LastUsed {
  try {
    return JSON.parse(localStorage.getItem(LAST_KEY) ?? '{}') as LastUsed;
  } catch {
    return {};
  }
}

export function rememberLastUsed(mode: EntryMode, v: { accountId?: string; toAccountId?: string; categoryId?: string }) {
  try {
    const all = readLastUsed();
    all[mode] = v;
    localStorage.setItem(LAST_KEY, JSON.stringify(all));
  } catch {
    /* storage unavailable: defaults just won't be remembered */
  }
}

export function emptyForm(today: string): EntryForm {
  return {
    mode: 'expense', amount: '', toAmount: '', fee: '', interest: '', extraPrincipal: '', accountId: '', toAccountId: '', categoryId: '',
    splitOn: false, splits: [], date: today, merchant: '', payer: '', tags: '', notes: '', pending: false, refundOfId: '', direction: 'out', statementId: '',
  };
}

/** Rebuild the form from a stored journal entry when editing. */
export function formFromRecords(state: LedgerState, today: string, editId?: string): EntryForm | null {
  const f = emptyForm(today);
  const entry = editId ? state.entries.find((e) => e.id === editId && !e.deletedAt) : undefined;
  if (!entry) return null;
  const lines = state.postings.filter((p) => p.entryId === entry.id);
  if (entry.kind === 'transfer') {
    const d = transferDraftFromEntry(entry, lines);
    const t = transferParts(lines);
    if (!d || !t) return null;
    const src = t.source.currencyCode;
    return {
      ...f, mode: 'transfer', accountId: d.fromAccountId, toAccountId: d.toAccountId,
      amount: toInputString(d.amountMinor, src), toAmount: d.toAmountMinor ? toInputString(d.toAmountMinor, t.destination.currencyCode) : '',
      fee: d.feeMinor ? toInputString(d.feeMinor, src) : '', interest: d.interestMinor ? toInputString(d.interestMinor, src) : '',
      extraPrincipal: d.extraPrincipalMinor ? toInputString(d.extraPrincipalMinor, src) : '',
      date: d.date, transactionTime: d.transactionTime, transactionTitle: d.transactionTitle, receipt: d.receipt, excludeBudget: d.excludeBudget, assignedBudget: d.assignedBudget, tags: d.tags?.join(', ') ?? '', notes: d.notes ?? '', pending: d.status === 'pending', statementId: d.statementId ?? '',
    };
  }
  const d = entryDraftFromEntry(entry, lines);
  const cur = accountLine(lines)?.currencyCode;
  if (!d || !cur) return null;
  return {
    ...f,
    mode: d.type,
    amount: toInputString(d.amountMinor, cur),
    accountId: d.accountId,
    categoryId: d.categoryId ?? '',
    splitOn: !!d.splits?.length,
    splits: (d.splits ?? []).map((p, i) => ({ key: i + 1, memo:p.note ?? undefined, categoryId: p.categoryId, amount: toInputString(p.amountMinor, cur) })),
    date: d.date, transactionTime: d.transactionTime, transactionTitle: d.transactionTitle,
    merchant: d.type === 'income' ? '' : shownName(entry).slice(0, 80),
    payer: d.type === 'income' ? shownName(entry).slice(0, 80) : '',
    receipt: d.receipt, excludeBudget: d.excludeBudget, assignedBudget: d.assignedBudget, tags: d.tags?.join(', ') ?? '', notes: d.notes ?? '',
    pending: d.status === 'pending',
    refundOfId: d.refundOfId ?? '',
    direction: d.direction ?? 'out',
    statementId: d.statementId ?? '',
  };
}

/** Parse a typed amount; returns minor units or an error message. */
export function amountOf(text: string, currency: string, locale: string, opts: { optional?: boolean } = {}): { minor: number | null; error?: string } {
  if (opts.optional && !text.trim()) return { minor: null };
  const r = parseMoneyInput(text, currency, locale);
  return r.ok ? { minor: r.minor } : { minor: null, error: parseMoneyMessage(r.error, currency) };
}

/** Map domain field names to the form fields that show their errors. */
export const FIELD_MAP: Record<string, keyof EntryForm | 'form'> = {
  amountMinor: 'amount', accountId: 'accountId', fromAccountId: 'accountId', toAccountId: 'toAccountId', toAmountMinor: 'toAmount',
  feeMinor: 'fee', interestMinor: 'interest', extraPrincipalMinor: 'extraPrincipal', categoryId: 'categoryId', splits: 'splits', date: 'date', transactionTime: 'transactionTime', transactionTitle: 'transactionTitle', merchant: 'merchant',
  payer: 'payer', tags: 'tags', notes: 'notes', refundOfId: 'refundOfId', direction: 'direction', statementId: 'statementId', id: 'form', type: 'form', status: 'form', description: 'form',
};
