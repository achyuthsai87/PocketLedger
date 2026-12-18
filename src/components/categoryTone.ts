import type { Category } from '@/domain/types';

/** The colour families used for categories in the mockups (icon tiles in Activity, dots in Categories). */
export type Tone = 'mint' | 'rose' | 'gold' | 'peach' | 'blue' | 'violet' | 'grey';

const BUILT_IN: Record<string, Tone> = {
  'sys-groceries': 'mint', 'sys-dining': 'rose', 'sys-housing': 'violet', 'sys-utilities': 'gold',
  'sys-transport': 'blue', 'sys-shopping': 'peach', 'sys-household': 'violet', 'sys-subscriptions': 'violet',
  'sys-health': 'violet', 'sys-education': 'blue', 'sys-entertainment': 'rose', 'sys-travel': 'blue',
  'sys-gifts': 'rose', 'sys-personal': 'peach', 'sys-interest': 'grey', 'sys-fees': 'grey', 'sys-other-expense': 'grey',
};
const BY_TOKEN: Record<string, Tone> = { c1: 'mint', c2: 'rose', c3: 'gold', c4: 'blue', c5: 'violet', c6: 'peach', c7: 'blue', c8: 'rose' };

/** A category's colour: fixed for built-in ones, from its colour token otherwise. Money in is always mint. */
export function categoryTone(c: Pick<Category, 'id' | 'type' | 'colorToken'> | undefined): Tone {
  if (!c) return 'grey';
  if (c.type === 'income') return 'mint';
  return BUILT_IN[c.id] ?? BY_TOKEN[c.colorToken] ?? 'violet';
}
