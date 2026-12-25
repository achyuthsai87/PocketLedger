import { categoryLines } from './journal';
import type { JournalEntry, LedgerState } from './types';

export interface NameSuggestion {
  name: string;
  count: number;
  lastDate: string;
  /** The category this name is most often recorded in (single-category entries only). */
  categoryId: string | null;
}

/**
 * Who an expense, refund or income was with. Entries from another app may hold it only as a
 * description (“Chai”, “House Rent”).
 */
export function shownName(e: Pick<JournalEntry, 'merchant' | 'payer' | 'description'>): string {
  return (e.merchant || e.payer || e.description || '').trim();
}

type Books = Pick<LedgerState, 'entries' | 'postings'>;

/**
 * Merchants (for spending and refunds) or payers (for income) you have used
 * before, most used first, then most recent. Names that differ only in case
 * or spacing are one name, shown as you last typed them. Deleted and void
 * entries are ignored. Nothing is stored: this is read from your entries.
 */
export function nameSuggestions(state: Books, field: 'merchant' | 'payer'): NameSuggestion[] {
  const byLines = new Map<string, typeof state.postings>();
  for (const p of state.postings) {
    if (p.ledgerKind !== 'category') continue;
    const l = byLines.get(p.entryId);
    if (l) l.push(p); else byLines.set(p.entryId, [p]);
  }
  const groups = new Map<string, { name: string; count: number; lastDate: string; cats: Map<string, number> }>();
  for (const e of state.entries) {
    if (e.deletedAt || e.status === 'void') continue;
    if (field === 'merchant' ? e.kind !== 'expense' && e.kind !== 'refund' : e.kind !== 'income') continue;
    const name = shownName(e).replace(/\s+/g, ' ');
    if (!name) continue;
    const key = name.toLowerCase();
    const g = groups.get(key) ?? { name, count: 0, lastDate: '', cats: new Map<string, number>() };
    g.count += 1;
    if (e.date >= g.lastDate) { g.lastDate = e.date; g.name = name; }
    const cats = categoryLines(byLines.get(e.id) ?? []);
    if (cats.length === 1 && cats[0]) g.cats.set(cats[0].ledgerId, (g.cats.get(cats[0].ledgerId) ?? 0) + 1);
    groups.set(key, g);
  }
  return [...groups.values()]
    .map((g) => ({
      name: g.name, count: g.count, lastDate: g.lastDate,
      categoryId: [...g.cats.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null,
    }))
    .sort((a, b) => b.count - a.count || (a.lastDate < b.lastDate ? 1 : a.lastDate > b.lastDate ? -1 : 0) || a.name.localeCompare(b.name));
}

/** The suggestion whose name equals `text`, ignoring case and extra spaces. */
export function matchName(list: readonly NameSuggestion[], text: string): NameSuggestion | undefined {
  const key = text.trim().replace(/\s+/g, ' ').toLowerCase();
  return key ? list.find((s) => s.name.toLowerCase() === key) : undefined;
}
