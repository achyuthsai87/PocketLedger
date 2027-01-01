import { deleteEntry, updateEntry } from './repo';
import { accountLine, categoryLines } from '@/domain/journal';
import type { PocketLedgerDB } from './db';
import { nowISO } from '@/domain/dates';
import { parseTags, validTags, uniqueTags } from '@/domain/tags';
import type { JournalEntry } from '@/domain/types';

export type ActivityEdit =
  | { kind: 'category'; id: string }
  | { kind: 'review'; reviewed: boolean }
  | { kind: 'add'|'remove'; tags: string };

/** Change metadata only. A stale or ineligible row rolls the entire selection back. */
export async function editActivity(db: PocketLedgerDB, rows: Pick<JournalEntry,'id'|'updatedAt'>[], edit: ActivityEdit) {
  const tags = 'tags' in edit ? parseTags(edit.tags) : [];
  if ('tags' in edit && (!tags.length || !validTags(tags))) throw new Error('Enter up to 12 tags, each 40 characters or fewer.');
  await db.transaction('rw',db.entries,db.postings,db.categories,async()=>{
    const category = edit.kind==='category' ? await db.categories.get(edit.id) : undefined;
    const now = nowISO();
    const entries = await db.entries.bulkGet(rows.map(r=>r.id));
    for (const [i,e] of entries.entries()) {
      if (!e || e.deletedAt || e.status==='void' || e.kind==='opening' || e.updatedAt!==rows[i]!.updatedAt)
        throw new Error('Selection changed. Reopen Activity and try again.');
      if (edit.kind==='category') {
        if (!category || category.isArchived || !['expense','refund','income'].includes(e.kind) ||
          category.type!==(e.kind==='income'?'income':'expense')) throw new Error('Choose a compatible active category.');
        const lines = await db.postings.where('entryId').equals(e.id).filter(l=>l.ledgerKind==='category').toArray();
        if (lines.length!==1) throw new Error('Edit split categories individually in transaction details.');
        await db.postings.update(lines[0]!.id,{ledgerId:category.id});
      } else if (edit.kind==='review') {
        e.reviewed=edit.reviewed;
      } else {
        const existing=e.tags??[];
        const next=edit.kind==='add'?uniqueTags([...existing,...tags]):existing.filter(t=>!tags.some(v=>v.toLowerCase()===t.toLowerCase()));
        if (!validTags(next)) throw new Error('An entry would exceed 12 tags. No changes saved.');
        if (next.length) e.tags=next;
        else delete e.tags;
      }
      await db.entries.put({...e,updatedAt:now});
    }
  });
}

/** Refunds must be removed before their purchases. Any conflict rolls back the batch. */
export async function deleteActivity(db: PocketLedgerDB, rows: JournalEntry[]) {
  return db.transaction('rw',db.entries,async()=>{
    const ids:string[]=[];
    for(const row of [...rows].sort((a,b)=>Number(b.kind==='refund')-Number(a.kind==='refund'))){
      const entry=await db.entries.get(row.id);
      if(!entry || entry.deletedAt || entry.updatedAt!==row.updatedAt) throw new Error('Selection changed. Select the transactions again.');
      ids.push(...await deleteEntry(db,row.id));
    }
    return ids;
  });
}

export async function moveActivity(db:PocketLedgerDB, rows:JournalEntry[], change:{accountId:string}|{date:string}){
  await db.transaction('rw',[db.entries,db.postings,db.accounts,db.categories,db.statements],async()=>{
    for(const e of rows){
      if((e.kind!=='income' && e.kind!=='expense') || e.statementId || e.recurringOccurrenceId || e.status==='void')
        throw new Error('Edit linked transactions individually.');
      const lines=await db.postings.where('entryId').equals(e.id).toArray();
      const account=accountLine(lines);
      const categories=categoryLines(lines);
      if(!account || !categories.length) throw new Error('Reopen this transaction to edit it.');
      if('accountId' in change){
        const target=await db.accounts.get(change.accountId);
        if(!target || target.isArchived || target.currencyCode!==account.currencyCode) throw new Error('Choose an active account in the same currency.');
      }
      const parts=categories.map(p=>({categoryId:p.ledgerId,amountMinor:Math.abs(p.amountMinor),note:p.memo??null}));
      await updateEntry(db,e.id,{
        ...e,type:e.kind,status:e.status,accountId:account.ledgerId,amountMinor:Math.abs(account.amountMinor),
        ...(parts.length===1&&!parts[0]!.note?{categoryId:parts[0]!.categoryId}:{splits:parts}),...change,
      },e.updatedAt);
    }
  });
}
