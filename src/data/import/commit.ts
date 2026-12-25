import Dexie from 'dexie';
import { balancesByAccount } from '@/domain/ledger';
import { checkRecurringIntegrity } from '@/domain/recurring';
import { checkLedgerIntegrity } from '@/domain/validation';
import { readBackup } from '../backup';
import type { PocketLedgerDB } from '../db';
import { saveSafetySnapshot } from '../safety';
import { getSettings, loadState, updateSettings } from '../repo';
import { holdAfterRestore } from '../sync';
import type { Plan } from './plan';

export function commitImport(db: PocketLedgerDB, plan: Plan) {
  return db.transaction('rw', db.tables, async () => {
    const existing = await loadState(db);
    const { accounts, categories, entries, postings } = plan.state;
    const { tracking } = await getSettings(db);
    const names = new Set(existing.accounts.map(a => a.name.toLowerCase()));
    for (const a of accounts) {
      if (names.has(a.name.toLowerCase())) throw Error(`An account named “${a.name}” already exists. Check that you haven’t imported this file before.`);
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
    const rules = plan.rules.map(r => ({ ...r, categoryId: r.categoryId ? remap.get(r.categoryId) ?? r.categoryId : null }));
    problems.push(...checkRecurringIntegrity(rules,{ accounts, categories: existing.categories.concat(added) }));
    if (problems.length) throw Error(problems.join('\n'));
    // An undo copy that can't be put back is no protection, so check it before relying on it.
    const copy = await saveSafetySnapshot(db, 'Before importing transactions');
    const undo = await Dexie.waitFor(readBackup(copy.text));
    if (!undo.ok) throw Error('Your current data has a problem that would stop this import from being undone: ' + undo.errors.join(' '));
    await db.accounts.bulkAdd(accounts.map(a => ({ ...a, sortOrder: existing.accounts.length + a.sortOrder })));
    await db.categories.bulkAdd(added.map(c => ({ ...c, sortOrder: existing.categories.length + c.sortOrder })));
    await db.entries.bulkAdd(entries);
    await db.postings.bulkAdd(lines);
    await db.recurring.bulkAdd(rules);
    // Accounts in a currency that isn't followed would be imported but never shown.
    const missing = tracking ? [...new Set(accounts.map(a => a.currencyCode))].filter(c => !tracking.currencies.includes(c)) : [];
    if (tracking && missing.length) await updateSettings(db, { tracking: { ...tracking, mode: tracking.mode === 'single' ? 'together' : tracking.mode, currencies: [...tracking.currencies, ...missing] } });
    // Read everything back; a difference throws, which rolls the whole import back.
    const saved = await loadState(db);
    const balances = balancesByAccount(saved);
    const ids = new Set(entries.map(e => e.id));
    if (saved.entries.length !== existing.entries.length + entries.length
      || saved.entries.filter(e => ids.has(e.id)).length !== entries.length
      || saved.postings.length !== existing.postings.length + lines.length
      || (await db.recurring.bulkGet(rules.map(r => r.id))).some(r => !r)
      || accounts.some(a => (balances.get(a.id) ?? 0) !== (plan.balances.get(a.id) ?? 0)))
      throw Error('The saved records don’t match the preview.');
    await holdAfterRestore(db);
  });
}
