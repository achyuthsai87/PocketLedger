import type { PaySchedule } from './payday';
import type { ISODate } from './dates';

/**
 * Version of the stored data shape (backups carry it; older ones are
 * migrated on import). v1: single-entry records with linked transfer legs.
 * v2: double-entry journal (entries + balanced postings).
 * v3: adds budgets, savings goals (with contributions) and saved filters.
 * v4: adds recurring rules (bills, subscriptions, regular income and transfers).
 *     These are plans and preferences: they never create journal lines.
 * v5: adds holdings (what is inside an investment account: units, cost and current value).
 *     Holdings are records you keep up to date; they never create journal lines.
 */
export const SCHEMA_VERSION = 5;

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

export const EQUITY_ACCOUNTS = {
  'eq-opening': 'Opening balances',
  'eq-adjustments': 'Balance adjustments',
  'eq-fx': 'Currency exchange',
} as const;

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
  /**
   * Loans: every payment amount and the date it started, once the amount has changed, so earlier
   * installments keep the amount they had. Absent: `minimumPaymentMinor` has always applied.
   */
  paymentAmounts?: { effectiveDate: ISODate; amountMinor: number }[] | null;
  /** Cards: the minimum is this share of the balance (basis points) when larger than minimumPaymentMinor. */
  minimumRateBp?: number | null;
  /** Cards: day of month the payment is due and the billing cycle closes. */
  paymentDueDay?: number | null;
  statementCloseDay?: number | null;
  /** Loans. */
  originalAmountMinor?: number | null;
  paymentFrequency?: PaymentFrequency | null;
  /**
   * Where the loan's payment schedule starts: the next payment as it stood when the
   * loan was set up. It is never moved forward. Recorded payments advance the schedule,
   * so the date actually due next is derived (upcomingPayments / cardOverview.nextDueDate);
   * never show this field as the next payment. The stored name is kept for existing
   * backups, synced sheets and older devices.
   */
  nextPaymentDate?: ISODate | null;
  startDate?: ISODate | null;
  expectedEndDate?: ISODate | null;
  interestMethod?: InterestMethod;
  notes?: string | null;
}

export const RESERVE_SAVINGS_LABEL = 'Reserve Tier Savings';

export function accountTypeLabel(account: Account) {
  return account.accountType === 'savings' && account.savingsTier === 'reserve'
    ? RESERVE_SAVINGS_LABEL : ACCOUNT_TYPES[account.accountType]?.label ?? account.accountType;
}

/** An asset or liability account. Its balance is the sum of its postings. */
export interface Account {
  iou?: {due?: ISODate};
  id: string;
  name: string;
  accountType: AccountType;
  currencyCode: string;
  /** The account's first day. Its opening balance is a journal entry on this date. */
  openingDate: ISODate;
  /** Bank, card issuer or lender. */
  institutionLabel?: string | null;
  savingsTier?: 'reserve' | null;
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
type EntryKind = 'income' | 'expense' | 'transfer' | 'refund' | 'adjustment' | 'opening';
/** Which way a balance adjustment moves an account. */
export type Direction = 'in' | 'out';
type EntryStatus = 'posted' | 'pending' | 'void';

export interface JournalEntry {
  itemsRemoved?: true;
  reviewed?: boolean;
  receipt?: string;
  receiptRef?: string;
  excludeBudget?: boolean;
  assignedBudget?: string;
  tags?: string[];
  id: string;
  kind: EntryKind;
  status: EntryStatus;
  /** Calendar date; reports group by it. */
  date: ISODate;
  transactionTime?: string;
  transactionTitle?: string;
  postedAt?: string | null;
  description?: string | null;
  merchant?: string | null;
  payer?: string | null;
  notes?: string | null;
  /** A refund points at the expense it offsets. */
  refundOfId?: string | null;
  /** A card payment or charge can belong to a billing statement. */
  statementId?: string | null;
  /** The part of a loan payment that was extra: it lowers the balance but covers no installment. */
  extraPrincipalMinor?: number | null;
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
  /** Essential spending (rent, groceries…) counts toward the emergency-fund target. Unset means the built-in default. */
  isEssential?: boolean | null;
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

type ThemePref = 'system' | 'light' | 'dark';

export interface Settings {
  tracking?: CurrencyTracking;
  otherPaydays?: Record<string, PaySchedule | null>;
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
  /** How the app greets you; stored only on this device (and in your backups). */
  ownerName?: string;
  /** When you're paid; Safe to spend runs to the next payday. Absent or null: to the end of the month. */
  payday?: PaySchedule | null;
  /** Money you always keep in checking and cash, per currency, in minor units. Absent means none. */
  cushions?: Record<string, number>;
  /** Payees you said aren't monthly bills (see billSuggestions), so they aren't suggested again. */
  notBills?: string[];
  /** Pairs of same-looking charges you said are both real (see possibleDuplicates), so they aren't flagged again. */
  notDuplicates?: string[];
}

export interface LedgerState {
  accounts: Account[];
  entries: JournalEntry[];
  postings: Posting[];
  categories: Category[];
  statements: CardStatement[];
}

/* ------------------------------------------------------------------ */
/* Plans (schema v3). None of these move money: budgets and goals are   */
/* read against the journal, so they can never change a balance, income */
/* or spending.                                                          */
/* ------------------------------------------------------------------ */

export type BudgetPeriod = 'monthly' | 'custom';

/** A budget amount and the first day it applies from (a period start). */
interface BudgetAmount {
  effectiveFrom: ISODate;
  amountMinor: number;
}

export interface BudgetRules {
  name: string;
  accounts: string[];
  categories: string[];
  exclude: boolean;
  manual: boolean;
  repeat?: boolean;
}

export interface Budget {
  rules?: BudgetRules;
  isSample?: boolean;
  id: string;
  /** An expense category, or null for all spending. */
  categoryId: string | null;
  currencyCode: string;
  period: BudgetPeriod;
  /** Custom budgets only: the dates covered, inclusive. */
  startDate?: ISODate | null;
  endDate?: ISODate | null;
  /**
   * Amount history. A monthly budget edited "from this month on" gains an
   * entry, so earlier months keep the amount that applied to them.
   */
  amounts: BudgetAmount[];
  notes?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Goal {
  savingsPlan?: import('./goalSchedule').SavingsPlan;
  isSample?: boolean;
  id: string;
  name: string;
  targetMinor: number;
  currencyCode: string;
  targetDate?: ISODate | null;
  description?: string | null;
  /** The account where the money for this goal is kept (optional). */
  accountId?: string | null;
  isArchived: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * Money set aside for a goal (positive) or taken back (negative). An
 * allocation, not a journal entry: it labels money already in your
 * accounts. When real money was moved at the same time, entryId points at
 * that transfer.
 */
export interface GoalContribution {
  id: string;
  goalId: string;
  date: ISODate;
  amountMinor: number;
  note?: string | null;
  entryId?: string | null;
  createdAt: string;
}

type FilterType = 'all' | 'income' | 'spending' | 'transfers' | 'refunds' | 'pending';
type FilterRange = 'this_month' | 'last_month' | 'this_year' | 'last_30_days';

/** A transaction-list filter. Amounts are typed decimals, read in each row's currency. */
export interface FilterSpec {
  type?: FilterType;
  text?: string | null;
  accountId?: string | null;
  /** Only rows paid with a credit card. */
  cardsOnly?: boolean;
  categoryId?: string | null;
  /** Rows in the built-in "Other" categories. */
  otherCategory?: boolean;
  range?: FilterRange | null;
  from?: ISODate | null;
  to?: ISODate | null;
  minAmount?: string | null;
  maxAmount?: string | null;
}

export interface SavedFilter {
  id: string;
  name: string;
  spec: FilterSpec;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

/* ------------------------------------------------------------------ */
/* Recurring rules (schema v4). A rule only *proposes* entries: nothing */
/* reaches the journal until you confirm an occurrence, and then it is  */
/* an ordinary entry like any other.                                     */
/* ------------------------------------------------------------------ */

export type RecurringKind = 'expense' | 'income' | 'transfer';

/** What happened to one due date of a rule. */
export interface HandledOccurrence {
  /** Superseded payments for this date, retained for conflict checks on restore. */
  replacedEntryIds?: string[];
  date: ISODate;
  outcome: 'posted' | 'skipped';
  /** The entry created when it was confirmed. */
  entryId?: string | null;
}

export interface RecurringRule {
  id: string;
  name: string;
  kind: RecurringKind;
  /** Expense: the account charged. Income: the account paid into. Transfer: the account the money leaves. */
  accountId: string;
  /** Transfers only: where the money goes (another account, or a card or loan being paid). */
  toAccountId?: string | null;
  amountMinor: number;
  categoryId?: string | null;
  merchant?: string | null;
  frequency: PaymentFrequency;
  /** The first due date. Monthly rules keep this day of the month (clamped in short months). */
  startDate: ISODate;
  endDate?: ISODate | null;
  isPaused: boolean;
  /** A bill you pay to keep a service (streaming, software…). Only used to list and total subscriptions. */
  isSubscription?: boolean | null;
  handled: HandledOccurrence[];
  /** Entries you said are a different payment from this bill, so they aren't asked about again. */
  notMatched?: string[] | null;
  notes?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PlanState {
  budgets: Budget[];
  goals: Goal[];
  contributions: GoalContribution[];
}

/* ------------------------------------------------------------------ */
/* Holdings (schema v5). What an investment account contains. A holding */
/* is a note about value, not money movement: nothing here reaches the   */
/* journal. The account's recorded balance stays what the books say.     */
/* ------------------------------------------------------------------ */

export const ASSET_CLASSES = ['stock', 'fund', 'etf', 'bond', 'cash', 'other'] as const;
export type AssetClass = (typeof ASSET_CLASSES)[number];

/** A regular investment plan (SIP) for a holding. A plan you keep, not a transaction: it never writes to the journal. */
export interface SipPlan {
  /** Per instalment, in the account's minor units. */
  amountMinor: number;
  frequency: PaymentFrequency;
  startDate: ISODate;
  endDate?: ISODate | null;
}

export interface Holding {
  id: string;
  accountId: string;
  name: string;
  /** Ticker or fund code, optional. */
  symbol?: string | null;
  /** Units held, in millionths (so 12.5 units is 12_500_000). Whole number. */
  unitsMicro: number;
  /** Total paid for these units, in the account's minor units. */
  costMinor: number;
  /** Total worth on `valueDate`, in the account's minor units. */
  valueMinor: number;
  valueDate: ISODate;
  /** Optional label used to see how your holdings are spread. */
  assetClass?: AssetClass | null;
  /** Optional regular investment plan. */
  sip?: SipPlan | null;
  notes?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CurrencyTracking {
  mode: 'single' | 'separate' | 'together';
  currencies: string[];
  active: string;
}

/** Money you can spend today: checking and cash. The one rule Safe to spend, the forecast and Accounts use. */
export const SPENDABLE_TYPES: readonly AccountType[] = ['checking', 'cash'];
export const isSpendable = (a: Pick<Account, 'accountType' | 'isArchived'>): boolean => !a.isArchived && SPENDABLE_TYPES.includes(a.accountType);
