import { inPeriod, type Period } from './dates';
import { isCounted, linesByEntry, transferParts } from './journal';
import { sumMinor } from './money';
import { balancesByAccount } from './ledger';
import { categoryTotals, periodSummary, reportContext, type PeriodSummary } from './reports';
import { ACCOUNT_TYPES, type LedgerState } from './types';

/**
 * A printable statement for one currency and period: the period's totals, where the money went,
 * account balances at the period's end and every posted transaction in it. Amounts are integer
 * minor units; only the PDF writer turns them into text.
 */
export interface Statement {
  period: Period;
  currency: string;
  summary: PeriodSummary;
  spending: { name: string; amountMinor: number; share: number }[];
  income: { name: string; amountMinor: number }[];
  /** Liabilities are shown as what is owed: positive means owed, negative means in credit. */
  balances: { name: string; type: string; liability: boolean; amountMinor: number }[];
  /** Money in is positive, money out negative. Transfers carry their amount and `transfer: true`. */
  transactions: { date: string; description: string; category: string; account: string; amountMinor: number; transfer: boolean }[];
}

type Books = Pick<LedgerState, 'accounts' | 'categories' | 'entries' | 'postings'>;

const KIND_LABEL: Record<string, string> = { income: 'Income', expense: 'Expense', transfer: 'Transfer', refund: 'Refund', adjustment: 'Adjustment' };

export function buildStatement(state: Books, period: Period, currency: string): Statement {
  const ctx = reportContext(state);
  const summary = periodSummary(state, period, currency, ctx);
  const catName = (id: string) => ctx.categoriesById.get(id)?.name ?? 'Uncategorized';
  const accName = (id: string) => ctx.accountsById.get(id)?.name ?? 'Account';

  const spent = categoryTotals(state, period, currency, 'expense');
  const totalSpent = sumMinor(spent.map(c => Math.max(c.amountMinor, 0)));
  const spending = spent.map((c) => ({ name: catName(c.categoryId), amountMinor: c.amountMinor, share: totalSpent > 0 ? Math.max(c.amountMinor, 0) / totalSpent : 0 }));
  const income = categoryTotals(state, period, currency, 'income').map((c) => ({ name: catName(c.categoryId), amountMinor: c.amountMinor }));

  const atEnd = balancesByAccount(state, { asOf: period.end });
  const balances = state.accounts
    .filter((a) => a.currencyCode === currency && atEnd.get(a.id) != null && !(a.isArchived && !atEnd.get(a.id)))
    .map((a) => {
      const liability = ACCOUNT_TYPES[a.accountType].liability;
      const bal = atEnd.get(a.id) ?? 0;
      return { name: a.name, type: ACCOUNT_TYPES[a.accountType].label, liability, amountMinor: liability ? -bal : bal };
    })
    .sort((a, b) => Number(a.liability) - Number(b.liability) || a.name.localeCompare(b.name));

  const lines = linesByEntry(state.postings);
  const transactions: Statement['transactions'] = [];
  const entries = state.entries
    .filter((e) => isCounted(e) && e.kind !== 'opening' && inPeriod(e.date, period))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.createdAt < b.createdAt ? -1 : 1));
  for (const e of entries) {
    const postings = lines.get(e.id) ?? [];
    const ls = postings.filter((l) => l.currencyCode === currency);
    if (!ls.length) continue;
    const cats = ls.filter((l) => l.ledgerKind === 'category');
    const accs = ls.filter((l) => l.ledgerKind === 'account');
    const description = e.description || e.merchant || e.payer || (KIND_LABEL[e.kind] ?? e.kind);
    // A currency filter removes one side of an FX transfer. Resolve the pair first.
    const t = transferParts(postings);
    if (t) {
      transactions.push({ date: e.date, description, transfer: true, category: 'Transfer', account: `${accName(t.source.ledgerId)} → ${accName(t.destination.ledgerId)}`, amountMinor: currency === t.source.currencyCode ? t.principalMinor : t.toAmountMinor });
    }
    if (cats.length) {
      // A debt payment's interest and fees are charges of their own, next to the transfer.
      transactions.push({
        date: e.date, description, transfer: false,
        category: [...new Set(cats.map((l) => catName(l.ledgerId)))].join(', '),
        account: t ? accName(t.source.ledgerId) : [...new Set(accs.map((l) => accName(l.ledgerId)))].join(', '),
        amountMinor: -sumMinor(cats.map(l => l.amountMinor)),
      });
    } else if (!t) {
      transactions.push({ date: e.date, description, transfer: true, category: 'Transfer', account: [...new Set(accs.map((l) => accName(l.ledgerId)))].join(', '), amountMinor: sumMinor(accs.map(l => Math.max(l.amountMinor, 0))) });
    }
  }
  return { period, currency, summary, spending, income, balances, transactions };
}
