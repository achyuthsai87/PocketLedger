import type { ISODate } from '../dates';
import type { Account, CardStatement, Category } from '../types';

/**
 * Storage shape of schema v1 (single-entry records with linked transfer
 * legs). Kept only so v1 databases and v1 backup files can be upgraded.
 */
export interface V1Account extends Account {
  openingBalanceMinor: number;
}

export interface V1Transaction {
  id: string;
  transactionType: 'income' | 'expense' | 'transfer' | 'refund' | 'adjustment';
  status: 'posted' | 'pending' | 'void';
  transactionDate: ISODate;
  postedAt?: string | null;
  description?: string | null;
  merchant?: string | null;
  payer?: string | null;
  notes?: string | null;
  currencyCode: string;
  amountMinor: number;
  direction: 'in' | 'out';
  accountId: string;
  categoryId?: string | null;
  transferGroupId?: string | null;
  legRole?: 'source' | 'destination' | 'fee' | 'interest' | null;
  fxRate?: string | null;
  refundOfId?: string | null;
  statementId?: string | null;
  recurringOccurrenceId?: string | null;
  isSample?: boolean;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export interface V1Split {
  id: string;
  transactionId: string;
  categoryId: string;
  amountMinor: number;
  note?: string | null;
}

export interface V1Data {
  accounts: V1Account[];
  transactions: V1Transaction[];
  splits: V1Split[];
  categories: Category[];
  statements: CardStatement[];
}
