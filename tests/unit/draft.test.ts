import { afterEach, expect, it, vi } from 'vitest';
import { entryDate, recoverDraft } from '@/app/draft';
import { emptyForm } from '@/features/transactions/entryForm';
import { todayIn } from '@/domain/dates';

const now = Date.UTC(2026, 5, 20);
const draft = { form: { ...emptyForm('2026-06-19'), amount: '12.50' }, savedAt: now, dateTouched: false };
const state = { accounts: [], entries: [] };
const write = (data: unknown) => sessionStorage.setItem('pl-entry-draft', JSON.stringify(data));
afterEach(() => vi.useRealTimers());

it('accepts 24 hours, rejects older, malformed and interrupted drafts', () => {
  write(draft);
  expect(recoverDraft(state, now + 86_400_000)).toEqual({ draft });
  expect(recoverDraft(state, now + 86_400_001)).toHaveProperty('notice');
  for (const value of [{ pending: true }, { ...draft, form: { ...draft.form, splits: [null] } }, { ...draft, editId: 'deleted' }]) {
    write(value);
    expect(recoverDraft(state, now)).toHaveProperty('notice');
  }
});

it.each([
  ['America/Denver', '2026-06-20T05:59:59Z'],
  ['Asia/Kolkata', '2026-06-19T18:29:59Z'],
])('only an automatic date follows midnight in %s', (zone, time) => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(time));
  const form = emptyForm(todayIn(zone));
  expect(form.date).toBe('2026-06-19');
  vi.advanceTimersByTime(1000);
  expect(entryDate(form, todayIn(zone), false)).toBe('2026-06-20');
  expect(entryDate(form, todayIn(zone), true)).toBe('2026-06-19');
});
