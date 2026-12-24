import { checkLedgerIntegrity } from '@/domain/validation';
import type { PocketLedgerDB } from '../db';
import { saveSafetySnapshot } from '../safety';
import { getSettings, loadState } from '../repo';
import { holdAfterRestore } from '../sync';
import type { Plan } from './plan';

export function commitImport(db: PocketLedgerDB, plan: Plan) {
  return db.transaction('rw', db.tables, async () => {
    const existing = await loadState(db);
    const { accounts, categories, entries, postings } = plan.state;
    const { tracking } = await getSettings(db);
    const names = new Set(existing.accounts.map(a => a.name.toLowerCase()));
    for (const a of accounts) {
      if (tracking && !tracking.currencies.includes(a.currencyCode)) throw Error('Enable ' + a.currencyCode + ' in currency settings first so the imported accounts are visible.');
      if (names.has(a.name.toLowerCase())) throw Error(`An account named “${a.name}” already exists. Check for a repeated import or use a different name.`);
    }
    const available = new Map(existing.categories.filter(c => !c.isArchived).map(c => [c.type + ':' + c.name.toLowerCase(), c.id]));
    const remap = new Map<string,string>();
    const added = categories.filter(c => {
      const key = c.type + ':' + c.name.toLowerCase();
      const id = available.get(key);
      if (id) remap.set(c.id,id);
      else available.set(key,c.id);
      return !id;
    });
    const lines = postings.map(p => p.ledgerKind === 'category' ? { ...p, ledgerId: remap.get(p.ledgerId) ?? p.ledgerId } : p);
    const problems = checkLedgerIntegrity({
      ...existing, accounts: existing.accounts.concat(accounts), categories: existing.categories.concat(added),
      entries: existing.entries.concat(entries), postings: existing.postings.concat(lines),
    });
    if (problems.length) throw Error(problems.join('\n'));
    await saveSafetySnapshot(db, 'Before importing transactions');
    await db.accounts.bulkAdd(accounts.map(a => ({ ...a, sortOrder: existing.accounts.length + a.sortOrder })));
    await db.categories.bulkAdd(added.map(c => ({ ...c, sortOrder: existing.categories.length + c.sortOrder })));
    await db.entries.bulkAdd(entries);
    await db.postings.bulkAdd(lines);
    await holdAfterRestore(db);
  });
}
