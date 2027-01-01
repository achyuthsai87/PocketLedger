import {readItem} from '@/domain/itemMemo';
import {parseTags} from '@/domain/tags';
import type { ActivityItem } from '../transactions/items';
import type { LedgerState } from '@/domain/types';
import { linesByEntry } from '@/domain/journal';
import { addMinor, parseMoneyInput } from '@/domain/money';
import type { Period } from '@/domain/dates';

export type Field = 'accounts' | 'types' | 'categories' | 'exclude' | 'merchants' | 'tags' | 'kinds' | 'days';
export type Filters = Partial<Record<Field, string[]>> & {
  min?: string;
  max?: string;
  search?: string;
  status?: string;
  frequency?: string;
  compare?: Period;
  range?: string;
};
export type SavedReport = {
  name: string;
  currency: string;
  filters: Filters;
  period: Period;
  relative: boolean;
  group: string;
  income: boolean;
};
export type Match = {
  item: ActivityItem;
  account: string;
  merchant: string;
  income: number;
  expense: number;
  moved: number;
  parts: { id: string; amount: number; tags?:string }[];
};
export const vendor = (i: ActivityItem) => i.entry.merchant?.trim() || i.entry.payer?.trim() || 'Unspecified';
export function bounds(f: Filters, currency: string, locale: string) {
  const parse = (s: string | undefined, fallback: number) => {
    if (!s?.trim()) return fallback;
    const n = parseMoneyInput(s, currency, locale);
    return n.ok ? n.minor : NaN;
  };
  const min = parse(f.min, 0),
    max = parse(f.max, Infinity);
  return { min, max, valid: min <= max };
}
export function matchReport(
  state: LedgerState,
  items: ActivityItem[],
  f: Filters,
  currency: string,
  locale: string,
  today: string,
) {
  const { min, max, valid } = bounds(f, currency, locale);
  if (!valid) return [];
  const accepts = (key: Field, value: string) => !f[key]?.length || f[key]?.includes(value);
  const scope = new Set(
    state.accounts
      .filter((a) => a.currencyCode === currency && accepts('accounts', a.id) && accepts('types', a.accountType))
      .map((a) => a.id),
  );
  const parents = new Map(state.categories.map((c) => [c.id, c.parentCategoryId]));
  const has = (list: string[] | undefined, id: string) =>
    list?.includes(id) || list?.includes(parents.get(id) ?? '');
  const lines = linesByEntry(state.postings);
  const matches: Match[] = [];
  for (const item of items) {
    const e = item.entry;
    if (e.deletedAt || e.status === 'void' || e.date > today || !accepts('kinds', e.kind)) continue;
    if ((f.status || 'posted') !== 'both' && e.status !== (f.status || 'posted')) continue;
    if (f.frequency && item.recurring !== (f.frequency === 'recurring')) continue;
    if (
      !accepts('merchants', vendor(item)) ||
      !accepts('days', String(new Date(e.date + 'T00:00:00Z').getUTCDay()))
    )
      continue;
    const needItemTag=f.tags?.length && !e.tags?.some(t=>f.tags?.includes(t.toLowerCase()));
    if (needItemTag && !item.lines) continue;
    if (f.search && !item.search.includes(f.search.trim().toLowerCase())) continue;
    const account = item.accountIds.find((id) => scope.has(id));
    if (!account) continue;
    const incoming = account !== item.accountIds[0];
    const postings = lines.get(e.id) ?? [];
    const destination = incoming
      ? postings.find((p) => p.ledgerKind === 'account' && p.ledgerId === account)
      : undefined;
    const amount = destination ? Math.abs(destination.amountMinor) : item.amountMinor;
    if (amount < min || amount > max) continue;
    const categories = postings.filter(
      (p) => !incoming && p.ledgerKind === 'category' && p.currencyCode === currency,
    );
    const parts = categories
      .filter(p=>!needItemTag || parseTags(readItem(p.memo)?.tags).some(t=>f.tags?.includes(t.toLowerCase())))
      .filter((p) => (!f.categories?.length || has(f.categories, p.ledgerId)) && !has(f.exclude, p.ledgerId))
      .map((p) => ({ id: p.ledgerId, ...(item.lines?{tags:readItem(p.memo)?.tags}:{}), amount: e.kind === 'income' ? -p.amountMinor : p.amountMinor }));
    if (!parts.length && (categories.length || f.categories?.length)) continue;
    const value = parts.reduce((n, p) => addMinor(n, p.amount), 0);
    const moved = f.categories?.length ? 0 : incoming ? amount : item.movedMinor;
    matches.push({
      item: incoming
        ? { ...item, amountMinor: amount, currency, sign: '+', categoryIds: [], extrasMinor: 0, movedMinor: amount }
        : item,
      account,
      merchant: vendor(item),
      parts,
      income: e.kind === 'income' ? value : 0,
      expense: e.kind === 'income' ? 0 : value,
      moved,
    });
  }
  return matches;
}
export function summarize(rows: Match[], period: Period) {
  const list = rows.filter((r) => r.item.date >= period.start && r.item.date <= period.end);
  let income = 0,
    expense = 0,
    moved = 0;
  for (const r of list) {
    income = addMinor(income, r.income);
    expense = addMinor(expense, r.expense);
    moved = addMinor(moved, r.moved);
  }
  return { list, income, expense, moved, net: addMinor(income, -expense) };
}
