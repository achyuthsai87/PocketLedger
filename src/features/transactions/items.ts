import {readItem,itemOrder} from '@/domain/itemMemo';
import { linkedEntryIds } from '@/domain/billQuestions';
import { shownName } from '@/domain/merchants';
import type { Ledger } from '@/app/ledger';
import type { TxKind } from '@/components/ui';
import type { ISODate } from '@/domain/dates';
import { accountLine, categoryLines, linesByEntry, transferParts } from '@/domain/journal';
import { addMinor, formatMoney, toDecimalString } from '@/domain/money';
import { ACCOUNT_TYPES, type JournalEntry } from '@/domain/types';

export interface ActivityItem {
  key: string;
  lines?: {name:string; tags:string; note:string; categoryId:string; amount:number}[];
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
  recurring: boolean;
  accountIds: string[];
  categoryIds: string[];
  /** Fee and interest paid with a transfer, in the source currency: spending. */
  extrasMinor: number;
  /** The part of amountMinor that only moved between accounts (transfers and payments; 0 otherwise). */
  movedMinor: number;
  search: string;
}

// Only share the default projection of immutable provider snapshots. Account
// perspectives and deleted entries have different amounts and visibility.
const activityCache = new WeakMap<Ledger['state'], Pick<Ledger, 'fmt' | 'recurring'> & { rows: ActivityItem[] }>();

export function activityItems(ledger: Ledger) {
  const { state, fmt, recurring } = ledger;
  const cached = activityCache.get(state);
  if (cached && cached.fmt === fmt && cached.recurring === recurring) return cached.rows;
  const rows = buildItems(ledger);
  activityCache.set(state, { fmt, recurring, rows });
  return rows;
}

/**
 * One row per real-world event, read from the journal. Opening balances are
 * bookkeeping, not activity, so they are not listed.
 */
export function buildItems(L: Pick<Ledger, 'state' | 'accountsById' | 'categoriesById'> & Partial<Pick<Ledger, 'fmt' | 'recurring'>>, opts: { accountId?: string; includeDeleted?: boolean } = {}): ActivityItem[] {
  const money = (minor: number, currency: string) => L.fmt ? L.fmt.money(minor, currency) : formatMoney(minor, currency);
  const { state, accountsById, categoriesById } = L;
  const lines = linesByEntry(state.postings);
  const linked = linkedEntryIds(L.recurring ?? []);
  const accName = (id: string) => accountsById.get(id)?.name ?? 'Unknown account';
  const catName = (id: string) => categoriesById.get(id)?.name ?? 'Uncategorized';
  const items: ActivityItem[] = [];

  for (const e of state.entries) {
    if (e.kind === 'opening') continue;
    if (!opts.includeDeleted && (e.deletedAt || e.status === 'void')) continue;
    const recurring = !!e.recurringOccurrenceId || linked.has(e.id);
    const ls = lines.get(e.id) ?? [];

    if (e.kind === 'transfer') {
      const t = transferParts(ls);
      if (!t) continue;
      const src = t.source.ledgerId;
      const dst = t.destination.ledgerId;
      if (opts.accountId && opts.accountId !== src && opts.accountId !== dst) continue;
      const extrasMinor = addMinor(t.feeMinor, t.interestMinor);
      const toAcc = accountsById.get(dst);
      const isPayment = !!toAcc && ACCOUNT_TYPES[toAcc.accountType].liability;
      const perspectiveDst = opts.accountId === dst || (!opts.accountId && !accountsById.has(src) && !!toAcc);
      // Same-currency debt history includes the cost of servicing the debt.
      // Ordinary deposits and foreign receipts only show the principal received.
      const showCharges = !perspectiveDst || (isPayment && t.source.currencyCode === t.destination.currencyCode);
      const parts = !showCharges ? [] : [
        ...(t.feeMinor ? [`${money(t.feeMinor, t.source.currencyCode)} fee`] : []),
        ...(t.interestMinor ? [`${money(t.interestMinor, t.source.currencyCode)} interest`] : []),
      ];
      const route = isPayment ? `Payment to ${accName(dst)}` : `${accName(src)} → ${accName(dst)}`;
      const title = e.transactionTitle || route;
      const subtitle = [e.transactionTitle ? route : isPayment ? `From ${accName(src)}` : 'Transfer', ...(parts.length ? [`incl. ${parts.join(' + ')}`] : []), ...(e.tags ?? []).map(t => '#' + t), ...(e.notes ? [e.notes] : [])].join(' · ');
      items.push({
        key: e.id, entry: e, recurring, kind: isPayment ? 'payment' : 'transfer', date: e.date, title, subtitle,
        amountMinor: perspectiveDst ? t.toAmountMinor : t.paidMinor,
        sign: opts.accountId ? (perspectiveDst ? '+' : '−') : '', currency: perspectiveDst ? t.destination.currencyCode : t.source.currencyCode,
        pending: e.status === 'pending', accountIds: [src, dst], categoryIds: !showCharges ? [] : categoryLines(ls).map((l) => l.ledgerId),
        extrasMinor: showCharges ? extrasMinor : 0, movedMinor: perspectiveDst ? t.toAmountMinor : t.principalMinor,
        search: [title, subtitle, e.notes, toDecimalString(t.paidMinor, t.source.currencyCode), toDecimalString(t.principalMinor, t.source.currencyCode), toDecimalString(t.toAmountMinor, t.destination.currencyCode)].join(' ').toLowerCase(),
      });
      continue;
    }

    const acct = accountLine(ls);
    if (!acct) continue;
    if (opts.accountId && acct.ledgerId !== opts.accountId) continue;
    const cats = categoryLines(ls);
    const details = e.kind==='expense' && cats.some(c=>readItem(c.memo)) ? [...cats]
      .sort((a,b)=>itemOrder(a.memo,b.memo)).map(c=>{
        const line=readItem(c.memo);
        return {name:line?.name||catName(c.ledgerId),tags:line?.tags||'',note:line?.note||'',categoryId:c.ledgerId,amount:c.amountMinor};
      }):undefined;
    const split = e.kind === 'expense' && cats.length > 1;
    const category = details ? [...new Set(cats.map(c=>catName(c.ledgerId)))].join(', ') : split ? `Split · ${cats.map((c) => catName(c.ledgerId)).join(', ')}` : cats[0] ? catName(cats[0].ledgerId) : '';
    let title: string;
    let kind: TxKind;
    switch (e.kind) {
      case 'income': kind = 'income'; title = shownName(e) || category || 'Income'; break;
      case 'refund': kind = 'refund'; title = `Refund${shownName(e) ? ` · ${shownName(e)}` : ''}`; break;
      case 'adjustment': kind = 'adjustment'; title = 'Balance adjustment'; break;
      default: kind = 'expense'; title = shownName(e) || category || 'Expense';
    }
    const party = e.merchant || e.payer;
    if (e.transactionTitle) title = e.transactionTitle;
    const subtitle = [e.transactionTitle && party !== title ? party : '', title === category ? '' : category, accName(acct.ledgerId), ...(e.tags ?? []).map(t => '#' + t), e.notes ?? ''].filter(Boolean).join(' · ');
    const amountMinor = Math.abs(acct.amountMinor);
    items.push({
      key: e.id, lines:details, entry: e, recurring, kind, date: e.date, title, subtitle, amountMinor,
      sign: acct.amountMinor > 0 ? '+' : '−', currency: acct.currencyCode, pending: e.status === 'pending',
      accountIds: [acct.ledgerId], categoryIds: cats.map((c) => c.ledgerId), extrasMinor: 0, movedMinor: 0,
      search: [title, subtitle, e.merchant, e.payer, e.notes, e.description, category, ...ls.map(l=>l.memo), toDecimalString(amountMinor, acct.currencyCode)].join(' ').toLowerCase(),
    });
  }
  return items.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.entry.transactionTime ?? '').localeCompare(a.entry.transactionTime ?? '') || b.entry.createdAt.localeCompare(a.entry.createdAt)));
}

/**
 * What one posted row does to the money totals: spending (net of refunds, with
 * interest and fees paid alongside a transfer), money in, and money only moved
 * between accounts. The single rule behind every Activity total, so the day
 * headings and the period summaries can't disagree about what counts.
 * Pending rows and balance adjustments count for nothing.
 */
export function rowFlow(it: ActivityItem): { spentMinor: number; inMinor: number; movedMinor: number } {
  if (it.pending || it.kind === 'adjustment') return { spentMinor: 0, inMinor: 0, movedMinor: 0 };
  switch (it.kind) {
    case 'expense': return { spentMinor: it.amountMinor, inMinor: 0, movedMinor: 0 };
    case 'refund': return { spentMinor: -it.amountMinor, inMinor: 0, movedMinor: 0 };
    case 'income': return { spentMinor: 0, inMinor: it.amountMinor, movedMinor: 0 };
    // Interest and fees paid with a transfer are spending, as in Analytics; only the rest moved.
    default: return { spentMinor: it.extrasMinor, inMinor: 0, movedMinor: it.movedMinor };
  }
}

/**
 * A day's net for the Activity date heading: money in minus spending, by the
 * same rule as listTotals, so interest and fees paid with a transfer count.
 * Money only moved between accounts doesn't. A day whose counted rows mix
 * currencies gets no total.
 */
export function dayNet(list: readonly ActivityItem[], today?: ISODate): { amountMinor: number; currency: string } | null {
  const counted = list.filter(it => !today || it.date <= today).map((it) => ({ it, f: rowFlow(it) })).filter(({ f }) => f.spentMinor !== 0 || f.inMinor !== 0);
  if (!counted.length || new Set(counted.map(({ it }) => it.currency)).size > 1) return null;
  return { amountMinor: counted.reduce((sum, { f }) => addMinor(sum, f.inMinor - f.spentMinor), 0), currency: counted[0]!.it.currency };
}

/**
 * Totals for a list of activity rows, posted rows only (see rowFlow): spending
 * net of refunds (interest and fees paid with transfers included), money in,
 * and money moved between accounts. Rows dated after `today` are left out until
 * their date, as on Home and Analytics. Null when the rows mix currencies, since
 * those can't be added together.
 */
export function listTotals(list: readonly ActivityItem[], today: ISODate): { spentMinor: number; inMinor: number; movedMinor: number; currency: string } | null {
  const posted = list.filter((it) => !it.pending && it.kind !== 'adjustment' && it.date <= today);
  if (!posted.length || new Set(posted.map((it) => it.currency)).size > 1) return null;
  let spentMinor = 0, inMinor = 0, movedMinor = 0;
  for (const it of posted) {
    const f = rowFlow(it);
    spentMinor = addMinor(spentMinor, f.spentMinor);
    inMinor = addMinor(inMinor, f.inMinor);
    movedMinor = addMinor(movedMinor, f.movedMinor);
  }
  return { spentMinor, inMinor, movedMinor, currency: posted[0]!.currency };
}
