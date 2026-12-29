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
