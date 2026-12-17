import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { clearSessionState, rememberPositions, rememberView, savedOffset, useBudgetTab, useSessionState } from '@/app/sessionState';

it('keeps selections in memory if writes are blocked and clears both views and positions', () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('storage blocked'); });
  const first = renderHook(useBudgetTab);
  act(() => first.result.current[1]('goals'));
  first.unmount();
  const next = renderHook(useBudgetTab);
  expect(next.result.current[0]).toBe('goals');
  rememberPositions([['/budget#goals', 130]]);
  expect(savedOffset('/budget#goals')).toBe(130);
  expect(savedOffset('/budget#plan')).toBe(0);
  act(clearSessionState);
  expect(next.result.current[0]).toBe('budgets');
  expect(savedOffset('/budget#goals')).toBe(0);
});

it('ignores a wrong type, unknown section or invalid scroll offset', () => {
  rememberView('activity.q', false);
  rememberView('budget.tab', 'obsolete');
  rememberPositions([['/analytics#overview', -1]]);
  expect(renderHook(() => useSessionState<string>('activity.q', '')).result.current[0]).toBe('');
  expect(renderHook(useBudgetTab).result.current[0]).toBe('budgets');
  expect(savedOffset('/analytics#overview')).toBe(0);
});
