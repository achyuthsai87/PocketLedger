import type { Ledger } from '@/app/ledger';
import type { TxKind } from '@/components/ui';
import { accountLine, categoryLines, linesByEntry, transferParts } from '@/domain/journal';
import { formatMoney, toDecimalString } from '@/domain/money';
import { ACCOUNT_TYPES, type JournalEntry } from '@/domain/types';

export interface ActivityItem {
  key: string;
  /** The journal entry opened for detail/edit. */
  entry: JournalEntry;
  kind: TxKind;
  date: string;
  title: string;
  subtitle: string;
  amountMinor: number;
  sign: '+' | '−' | '';
  currency: string;
  pending: boolean;
  accountIds: string[];
  categoryIds: string[];
  /** Fee and interest paid with a transfer, in the source currency. */
  extrasMinor: number;
  /** True when amountMinor is what left the paying account, so it includes extrasMinor. */
  extrasIncluded: boolean;
  search: string;
}

/**
 * One row per real-world event, read from the journal. Opening balances are
 * bookkeeping, not activity, so they are not listed.
 */
export function buildItems(L: Pick<Ledger, 'state' | 'accountsById' | 'categoriesById'> & Partial<Pick<Ledger, 'fmt'>>, opts: { accountId?: string; includeDeleted?: boolean } = {}): ActivityItem[] {
  const money = (minor: number, currency: string) => L.fmt ? L.fmt.money(minor, currency) : formatMoney(minor, currency);
  const { state, accountsById, categoriesById } = L;
  const lines = linesByEntry(state.postings);
  const accName = (id: string) => accountsById.get(id)?.name ?? 'Unknown account';
  const catName = (id: string) => categoriesById.get(id)?.name ?? 'Uncategorized';
  const items: ActivityItem[] = [];

  for (const e of state.entries) {
    if (e.kind === 'opening') continue;
    if (!opts.includeDeleted && (e.deletedAt || e.status === 'void')) continue;
    const ls = lines.get(e.id) ?? [];

    if (e.kind === 'transfer') {
      const t = transferParts(ls);
      if (!t) continue;
      const src = t.source.ledgerId;
      const dst = t.destination.ledgerId;
      if (opts.accountId && opts.accountId !== src && opts.accountId !== dst) continue;
      const extrasMinor = t.feeMinor + t.interestMinor;
      const toAcc = accountsById.get(dst);
      const isPayment = !!toAcc && ACCOUNT_TYPES[toAcc.accountType].liability;
      const perspectiveDst = opts.accountId === dst || (!opts.accountId && !accountsById.has(src) && !!toAcc);
      const parts = [
        ...(t.feeMinor ? [`${money(t.feeMinor, t.source.currencyCode)} fee`] : []),
        ...(t.interestMinor ? [`${money(t.interestMinor, t.source.currencyCode)} interest`] : []),
      ];
      const title = isPayment ? `Payment to ${accName(dst)}` : `${accName(src)} → ${accName(dst)}`;
      const subtitle = [isPayment ? `From ${accName(src)}` : 'Transfer', ...(parts.length ? [`incl. ${parts.join(' + ')}`] : []), ...(e.notes ? [e.notes] : [])].join(' · ');
      items.push({
        key: e.id, entry: e, kind: isPayment ? 'payment' : 'transfer', date: e.date, title, subtitle,
        // What actually left the paying account, which is what "incl." in the subtitle describes.
        amountMinor: perspectiveDst ? t.toAmountMinor : t.amountMinor + extrasMinor,
        sign: opts.accountId ? (perspectiveDst ? '+' : '−') : '', currency: perspectiveDst ? t.destination.currencyCode : t.source.currencyCode,
        pending: e.status === 'pending', accountIds: [src, dst], categoryIds: categoryLines(ls).map((l) => l.ledgerId), extrasMinor, extrasIncluded: !perspectiveDst,
        search: [title, subtitle, e.notes, toDecimalString(t.amountMinor, t.source.currencyCode)].join(' ').toLowerCase(),
      });
      continue;
    }

    const acct = accountLine(ls);
    if (!acct) continue;
    if (opts.accountId && acct.ledgerId !== opts.accountId) continue;
    const cats = categoryLines(ls);
    const split = e.kind === 'expense' && cats.length > 1;
    const category = split ? `Split · ${cats.map((c) => catName(c.ledgerId)).join(', ')}` : cats[0] ? catName(cats[0].ledgerId) : '';
    let title: string;
    let kind: TxKind;
    switch (e.kind) {
      case 'income': kind = 'income'; title = e.payer || category || 'Income'; break;
      case 'refund': kind = 'refund'; title = `Refund${e.merchant ? ` · ${e.merchant}` : ''}`; break;
      case 'adjustment': kind = 'adjustment'; title = 'Balance adjustment'; break;
      default: kind = 'expense'; title = e.merchant || category || 'Expense';
    }
    const subtitle = [title === category ? '' : category, accName(acct.ledgerId), e.notes ?? ''].filter(Boolean).join(' · ');
    const amountMinor = Math.abs(acct.amountMinor);
    items.push({
      key: e.id, entry: e, kind, date: e.date, title, subtitle, amountMinor,
      sign: acct.amountMinor > 0 ? '+' : '−', currency: acct.currencyCode, pending: e.status === 'pending',
      accountIds: [acct.ledgerId], categoryIds: cats.map((c) => c.ledgerId), extrasMinor: 0, extrasIncluded: false,
      search: [title, subtitle, e.merchant, e.payer, e.notes, e.description, category, toDecimalString(amountMinor, acct.currencyCode)].join(' ').toLowerCase(),
    });
  }
  return items.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.entry.createdAt.localeCompare(a.entry.createdAt)));
}

/**
 * A day's net for the Activity date heading: money in minus money out, posted entries only.
 * Transfers and adjustments are left out, and a day with more than one currency gets no total.
 */
export function dayNet(list: readonly ActivityItem[]): { amountMinor: number; currency: string } | null {
  const counted = list.filter((it) => !it.pending && (it.kind === 'income' || it.kind === 'expense' || it.kind === 'refund'));
  if (!counted.length || new Set(counted.map((it) => it.currency)).size > 1) return null;
  return { amountMinor: counted.reduce((sum, it) => sum + (it.sign === '+' ? it.amountMinor : -it.amountMinor), 0), currency: counted[0]!.currency };
}

/**
 * Totals for a list of activity rows, posted rows only: spending net of
 * refunds (interest and fees paid with transfers included), money in, and
 * money moved between accounts. Null when the rows mix
 * currencies, since those can't be added together.
 */
export function listTotals(list: readonly ActivityItem[]): { spentMinor: number; inMinor: number; movedMinor: number; currency: string } | null {
  const posted = list.filter((it) => !it.pending && it.kind !== 'adjustment');
  if (!posted.length || new Set(posted.map((it) => it.currency)).size > 1) return null;
  let spentMinor = 0, inMinor = 0, movedMinor = 0;
  for (const it of posted) {
    if (it.kind === 'expense') spentMinor += it.amountMinor;
    else if (it.kind === 'refund') spentMinor -= it.amountMinor;
    else if (it.kind === 'income') inMinor += it.amountMinor;
    else {
      // Interest and fees paid with a transfer are spending, as in Analytics; only the rest moved.
      // Seen from the paying account the row's amount includes them.
      spentMinor += it.extrasMinor;
      movedMinor += it.amountMinor - (it.extrasIncluded ? it.extrasMinor : 0);
    }
  }
  return { spentMinor, inMinor, movedMinor, currency: posted[0]!.currency };
}
