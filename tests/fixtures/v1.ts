// Relative imports so the browser tests (e2e/, no path aliases) can use this fixture too.
import { defaultCategories } from '../../src/domain/categories';
import type { V1Account, V1Data, V1Transaction } from '../../src/domain/legacy/v1';
import type { AccountType } from '../../src/domain/types';

/**
 * A schema v1 ledger (single-entry records, linked transfer legs, opening
 * balances as account fields) covering every kind of record v1 could hold,
 * plus one damaged transfer. Used to prove the upgrade changes no number.
 */
const T = '2026-12-01T12:00:00.000Z';

const acc = (id: string, accountType: AccountType, opening: number, currencyCode = 'USD'): V1Account => ({
  id, name: id, accountType, currencyCode, openingBalanceMinor: opening, openingDate: '2026-01-01',
  institutionLabel: null, isArchived: false, sortOrder: 0, debt: null, createdAt: T, updatedAt: T,
});

type Req = Pick<V1Transaction, 'id' | 'transactionType' | 'amountMinor' | 'direction' | 'accountId'>;
const tx = (p: Req & Partial<V1Transaction>): V1Transaction => ({
  status: 'posted', transactionDate: '2026-12-05', currencyCode: 'USD', createdAt: T, updatedAt: T, deletedAt: null, ...p,
});

export function v1Fixture(): V1Data {
  return {
    accounts: [
      acc('chk', 'checking', 100_000),
      acc('sav', 'savings', 50_000),
      { ...acc('card', 'credit_card', -20_000), debt: { last4: '4242', creditLimits: [{ effectiveDate: '2026-01-01', limitMinor: 500_000 }] } },
      acc('loan', 'auto_loan', -300_000),
      acc('eur', 'savings', 0, 'EUR'),
    ],
    transactions: [
      tx({ id: 'inc', transactionType: 'income', amountMinor: 200_000, direction: 'in', accountId: 'chk', categoryId: 'sys-salary', payer: 'Employer', transactionDate: '2026-12-01' }),
      tx({ id: 'exp', transactionType: 'expense', amountMinor: 6_000, direction: 'out', accountId: 'chk', categoryId: null, merchant: 'Big Box', transactionDate: '2026-12-02' }),
      tx({ id: 'buy', transactionType: 'expense', amountMinor: 12_000, direction: 'out', accountId: 'card', categoryId: 'sys-shopping', transactionDate: '2026-12-03' }),
      tx({ id: 'ref', transactionType: 'refund', amountMinor: 4_000, direction: 'in', accountId: 'card', categoryId: 'sys-shopping', refundOfId: 'buy', transactionDate: '2026-12-09' }),
      tx({ id: 'adj', transactionType: 'adjustment', amountMinor: 1_234, direction: 'out', accountId: 'chk', transactionDate: '2026-12-10' }),
      tx({ id: 'pend', transactionType: 'expense', amountMinor: 2_500, direction: 'out', accountId: 'chk', categoryId: 'sys-dining', status: 'pending', transactionDate: '2026-12-11' }),
      tx({ id: 'del', transactionType: 'expense', amountMinor: 999, direction: 'out', accountId: 'chk', categoryId: 'sys-dining', deletedAt: '2026-12-12T00:00:00.000Z', transactionDate: '2026-12-11' }),
      // g1: transfer with a fee
      tx({ id: 'g1s', transactionType: 'transfer', amountMinor: 30_000, direction: 'out', accountId: 'chk', transferGroupId: 'g1', legRole: 'source', transactionDate: '2026-12-03' }),
      tx({ id: 'g1d', transactionType: 'transfer', amountMinor: 30_000, direction: 'in', accountId: 'sav', transferGroupId: 'g1', legRole: 'destination', transactionDate: '2026-12-03' }),
      tx({ id: 'g1f', transactionType: 'expense', amountMinor: 300, direction: 'out', accountId: 'chk', categoryId: 'sys-fees', transferGroupId: 'g1', legRole: 'fee', transactionDate: '2026-12-03' }),
      // g2: loan payment with interest
      tx({ id: 'g2s', transactionType: 'transfer', amountMinor: 12_000, direction: 'out', accountId: 'chk', transferGroupId: 'g2', legRole: 'source', transactionDate: '2026-12-04' }),
      tx({ id: 'g2d', transactionType: 'transfer', amountMinor: 12_000, direction: 'in', accountId: 'loan', transferGroupId: 'g2', legRole: 'destination', transactionDate: '2026-12-04' }),
      tx({ id: 'g2i', transactionType: 'expense', amountMinor: 3_000, direction: 'out', accountId: 'chk', categoryId: 'sys-interest', transferGroupId: 'g2', legRole: 'interest', transactionDate: '2026-12-04' }),
      // g3: USD -> EUR
      tx({ id: 'g3s', transactionType: 'transfer', amountMinor: 10_000, direction: 'out', accountId: 'chk', transferGroupId: 'g3', legRole: 'source', transactionDate: '2026-12-06' }),
      tx({ id: 'g3d', transactionType: 'transfer', amountMinor: 9_200, direction: 'in', accountId: 'eur', currencyCode: 'EUR', transferGroupId: 'g3', legRole: 'destination', fxRate: '0.920000', transactionDate: '2026-12-06' }),
      // g4: card payment linked to a statement
      tx({ id: 'g4s', transactionType: 'transfer', amountMinor: 20_000, direction: 'out', accountId: 'chk', transferGroupId: 'g4', legRole: 'source', transactionDate: '2026-12-20' }),
      tx({ id: 'g4d', transactionType: 'transfer', amountMinor: 20_000, direction: 'in', accountId: 'card', transferGroupId: 'g4', legRole: 'destination', statementId: 'st1', transactionDate: '2026-12-20' }),
      // g5: deleted transfer whose fee had been removed by an earlier edit
      tx({ id: 'g5s', transactionType: 'transfer', amountMinor: 5_000, direction: 'out', accountId: 'chk', transferGroupId: 'g5', legRole: 'source', deletedAt: '2026-12-08T10:00:00.000Z', transactionDate: '2026-12-07' }),
      tx({ id: 'g5d', transactionType: 'transfer', amountMinor: 5_000, direction: 'in', accountId: 'sav', transferGroupId: 'g5', legRole: 'destination', deletedAt: '2026-12-08T10:00:00.000Z', transactionDate: '2026-12-07' }),
      tx({ id: 'g5f', transactionType: 'expense', amountMinor: 100, direction: 'out', accountId: 'chk', categoryId: 'sys-fees', transferGroupId: 'g5', legRole: 'fee', deletedAt: '2026-12-07T10:00:00.000Z', transactionDate: '2026-12-07' }),
      // g6: damaged group (destination missing) — must still be accounted for
      tx({ id: 'g6s', transactionType: 'transfer', amountMinor: 777, direction: 'out', accountId: 'chk', transferGroupId: 'g6', legRole: 'source', transactionDate: '2026-12-08' }),
    ],
    splits: [
      { id: 'sp1', transactionId: 'exp', categoryId: 'sys-groceries', amountMinor: 4_000, note: 'food' },
      { id: 'sp2', transactionId: 'exp', categoryId: 'sys-household', amountMinor: 2_000, note: null },
    ],
    categories: defaultCategories(T),
    statements: [
      { id: 'st1', accountId: 'card', statementDate: '2026-12-01', statementBalanceMinor: 20_000, minimumPaymentMinor: 2_500, dueDate: '2026-12-26', interestChargedMinor: 0, feesChargedMinor: 0, notes: null, createdAt: T, updatedAt: T },
    ],
  };
}

/** Balances exactly as v1 computed them: opening + signed posted, undeleted records. */
export function v1Balances(d: V1Data): Map<string, number> {
  const out = new Map(d.accounts.map((a) => [a.id, a.openingBalanceMinor]));
  for (const t of d.transactions) {
    if (t.status !== 'posted' || t.deletedAt) continue;
    out.set(t.accountId, (out.get(t.accountId) ?? 0) + (t.direction === 'in' ? t.amountMinor : -t.amountMinor));
  }
  return out;
}
