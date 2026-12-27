import { isLive, LINE_CLASS_LABEL, ledgerName, lineClass, linesByEntry } from '@/domain/journal';
import { toDecimalString } from '@/domain/money';
import type { LedgerState } from '@/domain/types';

const KIND_LABEL: Record<string, string> = { income: 'Income', expense: 'Expense', transfer: 'Transfer', refund: 'Refund', adjustment: 'Adjustment', opening: 'Opening balance' };

/** Header of the journal export. The repository's data guard looks for it. */
export const JOURNAL_CSV_HEADER = ['Date', 'Transaction ID', 'Type', 'Status', 'Description', 'Merchant or payer', 'Account or category', 'Line type', 'Debit', 'Credit', 'Currency', 'Memo', 'Tags', 'Time'];

function cell(v: string | number | null | undefined): string {
  let s = v == null ? '' : String(v);
  // Stop spreadsheet apps from treating text as a formula.
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * The journal as a spreadsheet: one row per line, debits and credits in
 * their own columns, every transaction's rows sharing its ID. Debits equal
 * credits within each transaction and currency, so a pivot by "Account or
 * category" reproduces every balance and category total. Deleted and voided
 * entries are left out.
 */
export function transactionsToCsv(state: LedgerState): string {
  const accounts = new Map(state.accounts.map((a) => [a.id, a]));
  const categories = new Map(state.categories.map((c) => [c.id, c]));
  const lines = linesByEntry(state.postings);
  const rows: string[][] = [JOURNAL_CSV_HEADER];
  const entries = state.entries.filter(isLive).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.createdAt < b.createdAt ? -1 : 1));
  for (const e of entries) {
    const ls = [...(lines.get(e.id) ?? [])].sort((a, b) => Number(b.amountMinor > 0) - Number(a.amountMinor > 0));
    for (const l of ls) {
      const cls = lineClass(l, accounts, categories);
      rows.push([
        e.date, e.id, KIND_LABEL[e.kind] ?? e.kind, e.status, e.transactionTitle ?? e.description ?? '', e.merchant ?? e.payer ?? '',
        ledgerName(l, accounts, categories), cls ? LINE_CLASS_LABEL[cls] : '',
        l.amountMinor > 0 ? toDecimalString(l.amountMinor, l.currencyCode) : '',
        l.amountMinor < 0 ? toDecimalString(-l.amountMinor, l.currencyCode) : '',
        l.currencyCode, [l.memo, e.notes].filter(Boolean).join(' · '), e.tags?.join(', ') ?? '', e.transactionTime ?? '',
      ]);
    }
  }
  return rows.map((r) => r.map(cell).join(',')).join('\r\n');
}
