import type { Category, CategoryType } from '@/domain/types';

/**
 * Colour families. Categories pick from CATEGORY_TONES; mint (green) and grey are not offered to categories:
 * green means money kept or earned (the Monthly report's "Kept"), grey is "Everything else".
 */
export type Tone = 'mint' | 'grey' | 'rose' | 'gold' | 'peach' | 'blue' | 'violet'
  | 'red' | 'coral' | 'sand' | 'brown' | 'wine' | 'magenta' | 'lavender' | 'indigo' | 'navy' | 'sky' | 'teal' | 'slate' | 'plum';

/** The colours a category can have, in the order the picker shows them and new categories take them. */
export const CATEGORY_TONES: readonly Tone[] = [
  'red', 'coral', 'peach', 'gold', 'sand', 'brown',
  'wine', 'rose', 'magenta', 'plum', 'violet', 'lavender',
  'indigo', 'navy', 'blue', 'sky', 'teal', 'slate',
];

export const TONE_NAMES: Record<Tone, string> = {
  mint: 'Green', grey: 'Grey', rose: 'Pink', gold: 'Yellow', peach: 'Orange', blue: 'Blue', violet: 'Purple',
  red: 'Red', coral: 'Coral', sand: 'Sand', brown: 'Brown', wine: 'Wine', magenta: 'Magenta', lavender: 'Lavender',
  indigo: 'Indigo', navy: 'Navy', sky: 'Sky blue', teal: 'Teal', slate: 'Slate', plum: 'Plum',
};

/** Built-in defaults: no two spending categories share one, and no two income categories do. */
const BUILT_IN: Record<string, Tone> = {
  'sys-groceries': 'gold', 'sys-dining': 'coral', 'sys-housing': 'violet', 'sys-utilities': 'sky',
  'sys-transport': 'blue', 'sys-shopping': 'peach', 'sys-household': 'brown', 'sys-subscriptions': 'indigo',
  'sys-health': 'red', 'sys-education': 'navy', 'sys-entertainment': 'magenta', 'sys-travel': 'teal',
  'sys-gifts': 'rose', 'sys-personal': 'lavender', 'sys-interest': 'wine', 'sys-fees': 'slate', 'sys-other-expense': 'sand',
  'sys-salary': 'blue', 'sys-wages': 'indigo', 'sys-tips': 'gold', 'sys-freelance': 'violet', 'sys-business': 'peach',
  'sys-interest-income': 'teal', 'sys-dividends': 'sky', 'sys-gifts-received': 'rose', 'sys-other-income': 'slate',
};
const PICKABLE = new Set<Tone>(CATEGORY_TONES);

/** The colour the person chose in the editor, if it is one categories can have. */
function chosen(c: Pick<Category, 'colorToken'>): Tone | null {
  const t = typeof c.colorToken === 'string' && c.colorToken.startsWith('tone-') ? c.colorToken.slice(5) as Tone : null;
  return t && PICKABLE.has(t) ? t : null;
}

/**
 * Every category's colour, worked out together so that no two categories of the same type share one
 * (while there are colours to go round). A colour the person chose is always kept exactly; a built-in
 * category left on its default keeps it unless a chosen colour took it, then takes the first free one,
 * as do categories with no default (custom ones never coloured in the editor).
 * Active categories come before archived ones, so an archived category never takes a colour from one in use.
 */
export function categoryTones(categories: readonly Category[]): Map<string, Tone> {
  const out = new Map<string, Tone>();
  const order = [...categories].sort((a, b) => Number(a.isArchived) - Number(b.isArchived) || a.sortOrder - b.sortOrder);
  for (const type of ['expense', 'income'] as CategoryType[]) {
    const mine = order.filter((c) => c.type === type);
    const used = new Set<Tone>();
    for (const c of mine) {
      const t = chosen(c);
      if (t && !used.has(t)) { out.set(c.id, t); used.add(t); }
    }
    // Then defaults, all before any category steps aside, so stepping aside never takes another's default.
    for (const c of mine) {
      const want = BUILT_IN[c.id];
      if (!out.has(c.id) && want && !used.has(want)) { out.set(c.id, want); used.add(want); }
    }
    for (const c of mine) {
      if (out.has(c.id)) continue;
      const t = CATEGORY_TONES.find((o) => !used.has(o)) ?? BUILT_IN[c.id] ?? CATEGORY_TONES[0]!;
      out.set(c.id, t);
      used.add(t);
    }
  }
  return out;
}

/**
 * Colours the picker leaves out: those of other active categories of this type that the person coloured
 * themselves or has used. An unused category still on its default colour doesn't hold it: if its colour
 * is picked for another category, it steps aside to a free one (categoryTones), so colours still never repeat.
 */
export function tonesInUse(categories: readonly Category[], tones: Map<string, Tone>, type: CategoryType,
  used: ReadonlySet<string>, except?: string): Map<Tone, Category> {
  const out = new Map<Tone, Category>();
  for (const c of categories) {
    if (c.type !== type || c.isArchived || c.id === except || !(chosen(c) || used.has(c.id))) continue;
    const t = tones.get(c.id);
    if (t && !out.has(t)) out.set(t, c);
  }
  return out;
}
