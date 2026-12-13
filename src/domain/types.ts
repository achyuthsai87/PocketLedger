import type { ISODate } from './dates';

/**
 * Version of the stored data shape (backups carry it; older ones are
 * migrated on import). v1: single-entry records with linked transfer legs.
 * v2: double-entry journal (entries + balanced postings).
 */
export const SCHEMA_VERSION = 2;

/* ------------------------------------------------------------------ */
/* Chart of accounts (personal finance only)                           */
/*   Assets & liabilities: the person's accounts (bank, cash, cards,   */
/*     loans, investments).                                            */
/*   Income & expenses: the person's categories.                       */
/*   Equity: three hidden system accounts used only as balancing       */
/*     sides for opening balances, reconciliations and currency        */
/*     exchange. People never pick them.                               */
/* ------------------------------------------------------------------ */

export type AccountType =
  | 'checking' | 'savings' | 'cash' | 'investment' | 'other_asset'
  | 'credit_card' | 'personal_loan' | 'student_loan' | 'auto_loan' | 'installment_loan' | 'other_debt';

export type AccountClass = 'cash' | 'investment' | 'other_asset' | 'credit_card' | 'loan' | 'other_debt';

export const ACCOUNT_TYPES: Readonly<Record<AccountType, { label: string; cls: AccountClass; liability: boolean }>> = {
  checking: { label: 'Checking', cls: 'cash', liability: false },
  savings: { label: 'Savings', cls: 'cash', liability: false },
  cash: { label: 'Cash', cls: 'cash', liability: false },
  investment: { label: 'Investment', cls: 'investment', liability: false },
  other_asset: { label: 'Other asset', cls: 'other_asset', liability: false },
  credit_card: { label: 'Credit card', cls: 'credit_card', liability: true },
  personal_loan: { label: 'Personal loan', cls: 'loan', liability: true },
  student_loan: { label: 'Student loan', cls: 'loan', liability: true },
  auto_loan: { label: 'Auto loan', cls: 'loan', liability: true },
  installment_loan: { label: 'Installment loan', cls: 'loan', liability: true },
  other_debt: { label: 'Other debt', cls: 'other_debt', liability: true },
};

export const isLiabilityType = (t: AccountType): boolean => ACCOUNT_TYPES[t].liability;

export const EQUITY_ACCOUNTS = {
  'eq-opening': 'Opening balances',
  'eq-adjustments': 'Balance adjustments',
  'eq-fx': 'Currency exchange',
} as const;
export type EquityId = keyof typeof EQUITY_ACCOUNTS;

export type PaymentFrequency = 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'yearly';
/** How interest is assumed to accrue when estimating; 'unknown' means estimates are labelled as such. */
export type InterestMethod = 'monthly_apr' | 'daily_apr' | 'unknown';

/**
 * Extra facts about a liability. What is owed is never stored here: it is
 * always the sum of the account's postings.
 */
export interface DebtProfile {
  /** Optional last four digits; the full card number is never accepted. */
  last4?: string | null;
  /** Credit limit history, so utilization over time uses the limit in force. */
  creditLimits?: { effectiveDate: ISODate; limitMinor: number }[];
  /** APR in basis points (24.99% = 2499); null when unknown. */
  aprBp?: number | null;
  minimumPaymentMinor?: number | null;
  /** Cards: day of month the payment is due and the billing cycle closes. */
  paymentDueDay?: number | null;
  statementCloseDay?: number | null;
  /** Loans. */
  originalAmountMinor?: number | null;
  paymentFrequency?: PaymentFrequency | null;
  nextPaymentDate?: ISODate | null;
  startDate?: ISODate | null;
  expectedEndDate?: ISODate | null;
  interestMethod?: InterestMethod;
  notes?: string | null;
}

/** An asset or liability account. Its balance is the sum of its postings. */
export interface Account {
  id: string;
  name: string;
  accountType: AccountType;
  currencyCode: string;
  /** The account's first day. Its opening balance is a journal entry on this date. */
  openingDate: ISODate;
  /** Bank, card issuer or lender. */
  institutionLabel?: string | null;
  isArchived: boolean;
  sortOrder: number;
  debt?: DebtProfile | null;
  isSample?: boolean;
  createdAt: string;
  updatedAt: string;
}

/* ------------------------------------------------------------------ */
/* Journal                                                             */
/* ------------------------------------------------------------------ */

/** What the person sees as one transaction. */
export type EntryKind = 'income' | 'expense' | 'transfer' | 'refund' | 'adjustment' | 'opening';
/** Which way a balance adjustment moves an account. */
export type Direction = 'in' | 'out';
export type EntryStatus = 'posted' | 'pending' | 'void';

export interface JournalEntry {
  id: string;
  kind: EntryKind;
  status: EntryStatus;
  /** Calendar date; reports group by it. */
  date: ISODate;
  postedAt?: string | null;
  description?: string | null;
  merchant?: string | null;
  payer?: string | null;
  notes?: string | null;
  /** A refund points at the expense it offsets. */
  refundOfId?: string | null;
  /** A card payment or charge can belong to a billing statement. */
  statementId?: string | null;
  recurringOccurrenceId?: string | null;
  isSample?: boolean;
  createdAt: string;
  updatedAt: string;
  /** Soft delete: kept for audit and undo, excluded from every total. */
  deletedAt?: string | null;
}

export type LedgerKind = 'account' | 'category' | 'equity';
/** Purpose of a line inside a transfer or debt payment. */
export type PostingRole = 'principal' | 'fee' | 'interest' | 'fx';

/**
 * One line of a journal entry. Debits are positive, credits negative, and
 * every entry's lines add up to exactly zero in each currency.
 *   Assets and expenses grow with debits (+).
 *   Liabilities, income and equity grow with credits (-).
 * So an account's balance (sum of its lines) is positive for money you
 * have and negative for money you owe.
 */
export interface Posting {
  id: string;
  entryId: string;
  ledgerKind: LedgerKind;
  /** Account id, category id or equity id. */
  ledgerId: string;
  amountMinor: number;
  currencyCode: string;
  role?: PostingRole | null;
  /** Split part note. */
  memo?: string | null;
}

export type CategoryType = 'income' | 'expense';

/** An income or expense account in the books. */
export interface Category {
  id: string;
  name: string;
  type: CategoryType;
  iconKey: string;
  colorToken: string;
  parentCategoryId?: string | null;
  /** System categories can be renamed or archived but never deleted. */
  isSystem: boolean;
  /** Stable key for categories the app relies on (interest, fees). */
  systemKey?: string | null;
  isArchived: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

/** One closed billing statement on a card. New statements never overwrite old ones. */
export interface CardStatement {
  id: string;
  accountId: string;
  statementDate: ISODate;
  statementBalanceMinor: number;
  minimumPaymentMinor: number;
  dueDate: ISODate;
  interestChargedMinor: number;
  feesChargedMinor: number;
  notes?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ThemePref = 'system' | 'light' | 'dark';

export interface Settings {
  baseCurrency: string;
  locale: string;
  timeZone: string;
  weekStartsOn: number;
  monthStartDay: number;
  theme: ThemePref;
  reducedMotion: 'system' | 'reduce';
  /** Days before a due date that a payment counts as "due soon". */
  reminderLeadDays: number;
  notificationsEnabled: boolean;
  onboarded: boolean;
}

export interface LedgerState {
  accounts: Account[];
  entries: JournalEntry[];
  postings: Posting[];
  categories: Category[];
  statements: CardStatement[];
}
