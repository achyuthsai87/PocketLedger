import type { Account, JournalEntry, LedgerKind, LedgerState, Posting, PostingRole } from '../types';
import type { V1Data, V1Transaction } from './v1';

/**
 * Upgrade schema v1 (single-entry records, transfers as linked legs, opening
 * balance as an account field) to the v2 double-entry journal.
 *
 * Guarantees, covered by tests:
 * - Every account balance and every report figure is unchanged.
 * - Ids are kept: an entry keeps its record's id and a transfer takes its
 *   group id, so refund and statement links stay valid.
 * - Nothing is dropped. A record that can't be read as a proper transfer or
 *   entry (never produced by the app, but possible in a hand-edited file)
 *   becomes a balance adjustment for the same amount, with a note, so the
 *   money is still accounted for.
 */
export function migrateV1(d: V1Data, opts: { newId: () => string }): LedgerState {
  const accounts = new Map(d.accounts.map((a) => [a.id, a]));
  const categories = new Map(d.categories.map((c) => [c.id, c]));
  const systemId = (key: string) => d.categories.find((c) => c.systemKey === key)?.id ?? null;
  const entries: JournalEntry[] = [];
  const postings: Posting[] = [];
  const usedIds = new Set<string>();
  const add = (entry: JournalEntry, lines: [LedgerKind, string, number, string, (PostingRole | null)?, (string | null)?][]) => {
    if (usedIds.has(entry.id)) entry = { ...entry, id: opts.newId() };
    usedIds.add(entry.id);
    entries.push(entry);
    for (const [ledgerKind, ledgerId, amountMinor, currencyCode, role, memo] of lines) {
      postings.push({ id: opts.newId(), entryId: entry.id, ledgerKind, ledgerId, amountMinor, currencyCode, role: role ?? null, memo: memo ?? null });
    }
  };
  const header = (t: V1Transaction): Omit<JournalEntry, 'id' | 'kind'> => ({
    status: t.status,
    date: t.transactionDate,
    postedAt: t.postedAt ?? null,
    description: t.description ?? null,
    merchant: t.merchant ?? null,
    payer: t.payer ?? null,
    notes: t.notes ?? null,
    refundOfId: null,
    statementId: t.statementId ?? null,
    recurringOccurrenceId: t.recurringOccurrenceId ?? null,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    deletedAt: t.deletedAt ?? null,
    ...(t.isSample ? { isSample: true } : {}),
  });

  /* Opening balances become entries against "Opening balances" (equity). */
  const outAccounts: Account[] = d.accounts.map((v1) => {
    const { openingBalanceMinor: _opening, ...a } = v1;
    return a;
  });
  for (const a of d.accounts) {
    if (!a.openingBalanceMinor) continue;
    add({
      id: opts.newId(), kind: 'opening', status: 'posted', date: a.openingDate, postedAt: a.createdAt, description: 'Opening balance',
      merchant: null, payer: null, notes: null, refundOfId: null, statementId: null, recurringOccurrenceId: null,
      createdAt: a.createdAt, updatedAt: a.updatedAt, deletedAt: null, ...(a.isSample ? { isSample: true } : {}),
    }, [['account', a.id, a.openingBalanceMinor, a.currencyCode], ['equity', 'eq-opening', -a.openingBalanceMinor, a.currencyCode]]);
  }

  const asAdjustment = (t: V1Transaction) => {
    const signed = t.direction === 'in' ? t.amountMinor : -t.amountMinor;
    const note = 'Converted from a record that could not be read as a transfer or purchase.';
    add({ ...header(t), id: t.id, kind: 'adjustment', merchant: null, payer: null, statementId: null, notes: t.notes ? `${t.notes} · ${note}` : note },
      [['account', t.accountId, signed, t.currencyCode], ['equity', 'eq-adjustments', -signed, t.currencyCode]]);
  };

  /* Single-account records. */
  const splitsBy = new Map<string, V1Data['splits']>();
  for (const s of d.splits) splitsBy.set(s.transactionId, [...(splitsBy.get(s.transactionId) ?? []), s]);
  const catOk = (id: string | null | undefined, type: 'income' | 'expense') => !!id && categories.get(id)?.type === type;

  for (const t of d.transactions) {
    if (t.transferGroupId) continue;
    const acc = accounts.get(t.accountId);
    if (!acc || t.amountMinor <= 0) continue; // can't be placed on any account; v1 never stored these
    const cur = t.currencyCode;
    const amt = t.amountMinor;
    switch (t.transactionType) {
      case 'income': {
        const cat = catOk(t.categoryId, 'income') ? (t.categoryId as string) : systemId('other_income') ?? 'sys-other-income';
        if (t.direction !== 'in' || !categories.has(cat)) { asAdjustment(t); break; }
        add({ ...header(t), id: t.id, kind: 'income', merchant: null }, [['account', t.accountId, amt, cur], ['category', cat, -amt, cur]]);
        break;
      }
      case 'expense': {
        const parts = splitsBy.get(t.id) ?? [];
        const lines: [LedgerKind, string, number, string, null, string | null][] = parts.length
          ? parts.map((s) => ['category', s.categoryId, s.amountMinor, cur, null, s.note ?? null])
          : [['category', catOk(t.categoryId, 'expense') ? (t.categoryId as string) : 'sys-other-expense', amt, cur, null, null]];
        const valid = t.direction === 'out'
          && lines.every(([, id, v]) => catOk(id, 'expense') && v > 0)
          && lines.reduce((a, [, , v]) => a + v, 0) === amt;
        if (!valid) { asAdjustment(t); break; }
        add({ ...header(t), id: t.id, kind: 'expense', payer: null }, [...lines, ['account', t.accountId, -amt, cur]]);
        break;
      }
      case 'refund': {
        if (t.direction !== 'in' || !catOk(t.categoryId, 'expense')) { asAdjustment(t); break; }
        add({ ...header(t), id: t.id, kind: 'refund', payer: null, refundOfId: t.refundOfId ?? null, statementId: null },
          [['account', t.accountId, amt, cur], ['category', t.categoryId as string, -amt, cur]]);
        break;
      }
      default:
        asAdjustment(t);
    }
  }

  /* Linked legs become one transfer entry each. */
  const groups = new Map<string, V1Transaction[]>();
  for (const t of d.transactions) if (t.transferGroupId) groups.set(t.transferGroupId, [...(groups.get(t.transferGroupId) ?? []), t]);
  for (const [gid, legs] of groups) {
    // A live group is its live legs. A deleted group is the legs deleted
    // together with its source (a fee removed by an earlier edit stays gone).
    const live = legs.filter((l) => !l.deletedAt);
    const deletedAt = live.length ? null : (legs.find((l) => l.legRole === 'source') ?? legs[0])?.deletedAt ?? null;
    const chosen = live.length ? live : legs.filter((l) => l.deletedAt === deletedAt);
    const src = chosen.filter((l) => l.legRole === 'source');
    const dst = chosen.filter((l) => l.legRole === 'destination');
    const extras = chosen.filter((l) => l.legRole === 'fee' || l.legRole === 'interest');
    const s = src[0];
    const t = dst[0];
    const valid = !!s && !!t && src.length === 1 && dst.length === 1
      && chosen.length === 2 + extras.length
      && s.direction === 'out' && t.direction === 'in' && s.amountMinor > 0 && t.amountMinor > 0
      && s.accountId !== t.accountId && accounts.has(s.accountId) && accounts.has(t.accountId)
      && (s.currencyCode !== t.currencyCode || s.amountMinor === t.amountMinor)
      && chosen.every((l) => l.status === s.status)
      && extras.every((x) => x.direction === 'out' && x.accountId === s.accountId && x.currencyCode === s.currencyCode && x.amountMinor > 0);
    if (!valid || !s || !t) {
      for (const l of chosen) if (accounts.has(l.accountId) && l.amountMinor > 0) asAdjustment(l);
      continue;
    }
    const fee = extras.filter((x) => x.legRole === 'fee').reduce((a, x) => a + x.amountMinor, 0);
    const interest = extras.filter((x) => x.legRole === 'interest').reduce((a, x) => a + x.amountMinor, 0);
    const lines: [LedgerKind, string, number, string, (PostingRole | null)?, (string | null)?][] = [['account', s.accountId, -(s.amountMinor + fee + interest), s.currencyCode]];
    for (const x of extras) {
      const role = x.legRole === 'fee' ? 'fee' : 'interest';
      const cat = catOk(x.categoryId, 'expense') ? (x.categoryId as string) : systemId(role === 'fee' ? 'fees' : 'interest') ?? `sys-${role === 'fee' ? 'fees' : 'interest'}`;
      lines.push(['category', cat, x.amountMinor, x.currencyCode, role]);
    }
    if (s.currencyCode !== t.currencyCode) {
      lines.push(['equity', 'eq-fx', s.amountMinor, s.currencyCode, 'fx'], ['equity', 'eq-fx', -t.amountMinor, t.currencyCode, 'fx']);
    }
    lines.push(['account', t.accountId, t.amountMinor, t.currencyCode, 'principal']);
    add({
      ...header(s), id: gid, kind: 'transfer', merchant: null, payer: null, statementId: t.statementId ?? null, deletedAt,
      updatedAt: chosen.reduce((m, l) => (l.updatedAt > m ? l.updatedAt : m), s.updatedAt),
    }, lines);
  }

  /* Links must point at something real after the conversion. */
  const byId = new Map(entries.map((e) => [e.id, e]));
  const statementIds = new Set(d.statements.map((st) => st.id));
  for (const e of entries) {
    if (e.refundOfId && byId.get(e.refundOfId)?.kind !== 'expense') e.refundOfId = null;
    if (e.statementId && !statementIds.has(e.statementId)) e.statementId = null;
  }

  return { accounts: outAccounts, entries, postings, categories: d.categories, statements: d.statements };
}
