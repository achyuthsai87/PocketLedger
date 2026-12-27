import { nowISO } from '@/domain/dates';
import { tagUsage, uniqueTags, validTags } from '@/domain/tags';
import type { JournalEntry } from '@/domain/types';
import type { PocketLedgerDB } from './db';

export type TagChange =
  | {kind:'rename' | 'merge'; source:string; target:string}
  | {kind:'delete'; source:string}
  | {kind:'cleanup'};

export async function changeTags(db: PocketLedgerDB, action: TagChange, preview: JournalEntry[]) {
  await db.transaction('rw', db.entries, async () => {
    const entries = await db.entries.toArray();
    const usage = tagUsage(entries);
    const names = new Map(usage.map(t=>[t.name.toLowerCase(),t.name]));
    const keys = new Set(action.kind === 'cleanup'
      ? tagUsage(preview).filter(t=>!t.count).map(t=>t.name.toLowerCase())
      : [action.source.toLowerCase()]);
    const affected = (entry:JournalEntry) => entry.tags?.some(tag=>keys.has(tag.toLowerCase()));
    const expected = new Map(preview.filter(affected).map(e=>[e.id,e.updatedAt]));
    const rows = entries.filter(affected);
    if (!rows.length || rows.length !== expected.size || rows.some(e=>expected.get(e.id)!==e.updatedAt ||
        (action.kind==='cleanup' && !e.deletedAt))) throw Error('Tags changed. Review the list and try again.');
    let replacement: string | undefined;
    if (action.kind==='merge' || action.kind==='rename') {
      const key = action.target.toLowerCase();
      if (!action.target || !validTags([action.target])) throw Error('Use one tag of up to 40 characters.');
      if (action.kind==='merge') {
        if (keys.has(key) || !names.has(key)) throw Error('Choose another existing tag.');
        replacement = names.get(key);
      } else {
        if (!keys.has(key) && names.has(key)) throw Error('That tag already exists. Use Merge instead.');
        replacement = action.target;
      }
    }
    const updatedAt = nowISO();
    await db.entries.bulkPut(rows.map(entry=>{
      const tags = uniqueTags(entry.tags!.map(tag=>keys.has(tag.toLowerCase()) ? replacement ?? '' : tag));
      const next: JournalEntry = {...entry, updatedAt, tags};
      if (!tags.length) delete next.tags;
      return next;
    }));
  });
}
