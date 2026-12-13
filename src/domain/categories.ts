import type { Category, CategoryType } from './types';

type Seed = [id: string, name: string, type: CategoryType, iconKey: string, systemKey?: string];

/**
 * Built-in categories have fixed ids ("sys-…") so the same category means the
 * same thing on every device and in every backup. Interest and fees carry a
 * systemKey because debt reports rely on them.
 */
const SEEDS: Seed[] = [
  ['sys-groceries', 'Groceries', 'expense', 'shopping-cart'],
  ['sys-dining', 'Dining out', 'expense', 'utensils'],
  ['sys-housing', 'Rent & housing', 'expense', 'house'],
  ['sys-utilities', 'Utilities & bills', 'expense', 'zap'],
  ['sys-transport', 'Transport', 'expense', 'bus'],
  ['sys-shopping', 'Shopping', 'expense', 'shopping-bag'],
  ['sys-household', 'Household', 'expense', 'sofa'],
  ['sys-subscriptions', 'Subscriptions', 'expense', 'repeat'],
  ['sys-health', 'Health', 'expense', 'heart-pulse'],
  ['sys-education', 'Education', 'expense', 'graduation-cap'],
  ['sys-entertainment', 'Entertainment', 'expense', 'film'],
  ['sys-travel', 'Travel', 'expense', 'plane'],
  ['sys-gifts', 'Gifts & family', 'expense', 'gift'],
  ['sys-personal', 'Personal care', 'expense', 'sparkles'],
  ['sys-interest', 'Interest charges', 'expense', 'percent', 'interest'],
  ['sys-fees', 'Fees & charges', 'expense', 'receipt', 'fees'],
  ['sys-other-expense', 'Other spending', 'expense', 'circle-dot'],
  ['sys-salary', 'Salary', 'income', 'briefcase'],
  ['sys-wages', 'Hourly wages', 'income', 'clock'],
  ['sys-tips', 'Tips', 'income', 'hand-coins'],
  ['sys-freelance', 'Freelance & contract', 'income', 'laptop'],
  ['sys-business', 'Business income', 'income', 'store'],
  ['sys-interest-income', 'Interest earned', 'income', 'landmark'],
  ['sys-dividends', 'Dividends', 'income', 'trending-up'],
  ['sys-gifts-received', 'Gifts received', 'income', 'gift'],
  ['sys-other-income', 'Other income', 'income', 'circle-plus'],
];

export const COLOR_TOKENS = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8'] as const;

export function defaultCategories(now: string): Category[] {
  return SEEDS.map(([id, name, type, iconKey, systemKey], i) => ({
    id,
    name,
    type,
    iconKey,
    colorToken: COLOR_TOKENS[i % COLOR_TOKENS.length] as string,
    parentCategoryId: null,
    isSystem: true,
    systemKey: systemKey ?? null,
    isArchived: false,
    sortOrder: i,
    createdAt: now,
    updatedAt: now,
  }));
}
