import { expect, it } from 'vitest';
import { categoryIconKey, icons } from '@/components/categoryIcons';
import { defaultCategories } from '@/domain/categories';

const icon = (name: string, iconKey = 'tag', type: 'expense' | 'income' = 'expense') => categoryIconKey({ name, type, iconKey });

it('reads an icon from the name of a category that has only the plain tag', () => {
  const cases: Record<string, string> = {
    Rent: 'house', 'House rent': 'house', Groceries: 'shopping-cart', Dining: 'utensils', Food: 'utensils', Shopping: 'shopping-bag', Transit: 'bus', Entertainment: 'film',
    'Bills & Fees': 'receipt', 'Phone bill': 'phone', Gifts: 'gift', Beauty: 'sparkles', Work: 'briefcase', Travel: 'plane', Petrol: 'fuel', 'Car insurance': 'insurance',
    'Pet food': 'pets', EMI: 'card', 'Mobile Recharge': 'phone', Medical: 'heart-pulse', Electricity: 'zap', 'Kids school': 'baby', GYM: 'fitness',
  };
  expect(Object.fromEntries(Object.keys(cases).map((n) => [n, icon(n)]))).toEqual(cases);
});

it('matches whole words only, and leaves unknown names on the tag', () => {
  for (const name of ['Current', 'Scarf', 'Barbara', 'Carpet', 'Misc', 'கடை', '']) expect([name, icon(name)]).toEqual([name, 'tag']);
});

it('never changes an icon that was chosen, including the tag itself', () => {
  expect(icon('Rent', 'coffee')).toBe('coffee');
  expect(icon('Rent', 'price-tag')).toBe('price-tag');
  expect(defaultCategories('').every((c) => categoryIconKey(c) === c.iconKey && c.iconKey in icons)).toBe(true);
  expect([icon('Interest'), icon('Interest', 'tag', 'income')]).toEqual(['percent', 'landmark']);
  for (const name of ['Rent', 'Insurance', 'Water', 'Charity', 'Family', 'Loan']) expect(icons).toHaveProperty(icon(name));
});
