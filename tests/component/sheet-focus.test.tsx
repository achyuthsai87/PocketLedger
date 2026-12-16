import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Sheet } from '@/components/ui';

afterEach(() => { vi.useRealTimers(); });

function openSheet() {
  vi.useFakeTimers();
  render(<Sheet open onClose={() => {}} title="Bill">
    <input aria-label="Name" data-autofocus />
    <input aria-label="Amount" />
  </Sheet>);
}

it('keeps focus on a field selected before delayed autofocus runs', () => {
  openSheet();
  const amount = screen.getByLabelText('Amount');
  amount.focus();
  act(() => { vi.advanceTimersByTime(100); });
  expect(amount).toHaveFocus();
});

it('focuses the default field when the sheet is untouched', () => {
  openSheet();
  act(() => { vi.advanceTimersByTime(100); });
  expect(screen.getByLabelText('Name')).toHaveFocus();
});
