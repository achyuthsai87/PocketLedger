import {readItem,itemOrder} from '@/domain/itemMemo';
import type { SheetSpec } from '@/app/ui';
import { accountLine, categoryLines } from '@/domain/journal';
import { toInputString } from '@/domain/money';
import { refundableRemaining } from '@/domain/validation';
import type { JournalEntry, LedgerState } from '@/domain/types';

/** Which quick actions an entry offers (shared by its detail sheet and the long-press menu). */
export function entryActions(entry: JournalEntry, state: Pick<LedgerState, 'entries' | 'postings'>): { copy: SheetSpec | null; refund: SheetSpec | null; canClear: boolean } {
  const lines = state.postings.filter((p) => p.entryId === entry.id);
  const acct = accountLine(lines);
  const cats = categoryLines(lines);
  // Income and expenses with one account and one category can be copied as a new entry dated today.
  const items=entry.kind==='expense' && cats.length && cats.every(c=>readItem(c.memo)) ? [...cats].sort((a,b)=>itemOrder(a.memo,b.memo)).map((c,i)=>({key:i+1,categoryId:c.ledgerId,amount:toInputString(c.amountMinor,c.currencyCode),memo:c.memo??undefined})):undefined;
  const canCopy = (entry.kind === 'expense' || entry.kind === 'income') && !!acct && (cats.length <= 1 || !!items) && !entry.refundOfId && !entry.deletedAt;
  const copy: SheetSpec | null = canCopy && acct ? { kind: 'entry', init: { ...(items ? {items}:{}), mode: entry.kind as 'expense' | 'income', accountId: acct.ledgerId, categoryId: cats[0]?.ledgerId, amount: toInputString(Math.abs(acct.amountMinor), acct.currencyCode), transactionTitle: entry.transactionTitle, merchant: entry.merchant ?? undefined, payer: entry.payer ?? undefined, tags: entry.tags, notes: entry.notes ?? undefined } } : null;
  const refund: SheetSpec | null = entry.kind === 'expense' && acct && refundableRemaining(entry, state) > 0
    ? { kind: 'entry', init: { mode: 'refund', accountId: acct.ledgerId, categoryId: cats[0]?.ledgerId, refundOfId: entry.id } } : null;
  return { copy, refund, canClear: entry.status === 'pending' && !entry.deletedAt };
}
