import { defaultCategories } from '@/domain/categories';
import { linesByEntry } from '@/domain/journal';
import {
  buildEntry, buildOpeningEntry, buildTransfer, makeCtx, validateEntry, validateTransfer, ValidationError,
  type EntryDraft, type TransferDraft,
} from '@/domain/validation';
import type { Account, AccountType, CardStatement, JournalEntry, LedgerState, Posting } from '@/domain/types';

export const NOW = '2026-12-01T12:00:00.000Z';
let seq = 0;
const id = (p = 'id') => `${p}-${++seq}`;

/** In-memory ledger that goes through the same validation and builders as the app. */
export class Book {
  state: LedgerState = { accounts: [], entries: [], postings: [], categories: defaultCategories(NOW), statements: [] };

  /** Opening balance is signed: assets positive, money owed negative. */
  account(name: string, accountType: AccountType, opening = 0, extra: Partial<Account> = {}): Account {
    const a: Account = {
      id: id('acc'), name, accountType, currencyCode: 'USD', openingDate: '2026-01-01',
      institutionLabel: null, isArchived: false, sortOrder: this.state.accounts.length, debt: null, createdAt: NOW, updatedAt: NOW, ...extra,
    };
    this.state.accounts.push(a);
    if (opening !== 0) {
      const { entry, postings } = buildOpeningEntry(a, opening, { now: NOW, newId: () => id('op') });
      this.state.entries.push(entry);
      this.state.postings.push(...postings);
    }
    return a;
  }

  entry(d: EntryDraft): JournalEntry {
    const ctx = makeCtx(this.state);
    const errors = validateEntry(d, ctx);
    if (Object.keys(errors).length) throw new ValidationError(errors);
    const { entry, postings } = buildEntry(d, ctx, { now: NOW, newId: () => id('e') });
    this.state.entries.push(entry);
    this.state.postings.push(...postings);
    return entry;
  }

  transfer(d: TransferDraft): JournalEntry {
    const ctx = makeCtx(this.state);
    const errors = validateTransfer(d, ctx);
    if (Object.keys(errors).length) throw new ValidationError(errors);
    const { entry, postings } = buildTransfer(d, ctx, { now: NOW, newId: () => id('t') });
    this.state.entries.push(entry);
    this.state.postings.push(...postings);
    return entry;
  }

  lines(entryId: string): readonly Posting[] {
    return linesByEntry(this.state.postings).get(entryId) ?? [];
  }

  statement(s: Omit<CardStatement, 'id' | 'createdAt' | 'updatedAt' | 'interestChargedMinor' | 'feesChargedMinor'> & Partial<CardStatement>): CardStatement {
    const st: CardStatement = { id: id('st'), interestChargedMinor: 0, feesChargedMinor: 0, createdAt: NOW, updatedAt: NOW, ...s };
    this.state.statements.push(st);
    return st;
  }
}

/** Lines as readable [ledger id, signed amount] pairs, debits first. */
export function readable(lines: readonly Posting[]): [string, number][] {
  return [...lines].sort((a, b) => b.amountMinor - a.amountMinor).map((l) => [l.ledgerId, l.amountMinor]);
}
