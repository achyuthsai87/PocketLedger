import { describe, expect, it } from 'vitest';
import { CATEGORY_TONES, categoryTones, tonesInUse } from '@/components/categoryTone';
import { defaultCategories } from '@/domain/categories';
import type { Category } from '@/domain/types';

const now = '2026-12-20T00:00:00.000Z';
const custom = (id: string, colorToken: string, over: Partial<Category> = {}): Category => ({
  id, name: id, type: 'expense', iconKey: 'tag', colorToken, parentCategoryId: null, isSystem: false, systemKey: null,
  isArchived: false, sortOrder: 100, createdAt: now, updatedAt: now, ...over,
});

describe('category colours', () => {
  it('gives every built-in category its own colour within its type, never green or grey', () => {
    const cats = defaultCategories(now);
    const tones = categoryTones(cats);
    for (const type of ['expense', 'income'] as const) {
      const mine = cats.filter((c) => c.type === type).map((c) => tones.get(c.id));
      expect(new Set(mine).size).toBe(mine.length);
    }
    expect([...tones.values()].every((t) => CATEGORY_TONES.includes(t))).toBe(true);
    expect(tones.get('sys-groceries')).toBe('gold');
  });

  it('keeps a chosen colour exactly, and moves a default that clashes with it to a free colour', () => {
    const cats = [...defaultCategories(now), custom('coffee', 'tone-gold', { sortOrder: 99 })];
    const tones = categoryTones(cats);
    expect(tones.get('coffee')).toBe('gold');
    expect(tones.get('sys-groceries')).not.toBe('gold');
    const spend = cats.filter((c) => c.type === 'expense').map((c) => tones.get(c.id));
    expect(new Set(spend).size).toBe(spend.length);
    // Groceries steps aside without taking any other built-in's default.
    const others = categoryTones(defaultCategories(now));
    for (const c of cats) if (c.id !== 'sys-groceries' && c.id !== 'coffee') expect(tones.get(c.id)).toBe(others.get(c.id));
  });

  it('treats an old green or unknown choice as no choice, and lists colours other categories use', () => {
    const cats = [...defaultCategories(now), custom('old', 'tone-mint'), custom('older', 'c3')];
    const tones = categoryTones(cats);
    expect(tones.get('old')).not.toBe('mint');
    expect(tones.get('old')).not.toBe(tones.get('older'));
    const taken = tonesInUse(cats, tones, 'expense', new Set(['sys-groceries']), 'old');
    expect(taken.has(tones.get('old')!)).toBe(false);
    expect(taken.get('gold')?.id).toBe('sys-groceries');
    // Unused built-ins on their default colour don't hold it; a category coloured on purpose does.
    expect(taken.has('blue')).toBe(false);
    const more = [...cats, custom('mine', 'tone-plum')];
    expect(tonesInUse(more, categoryTones(more), 'expense', new Set(), 'old').get('plum')?.id).toBe('mine');
  });

  it('lets an archived category give way to an active one', () => {
    const cats = [custom('gone', 'tone-red', { isArchived: true, sortOrder: 0 }), custom('here', 'tone-red', { sortOrder: 1 })];
    const tones = categoryTones(cats);
    expect(tones.get('here')).toBe('red');
    expect(tones.get('gone')).not.toBe('red');
  });
});
