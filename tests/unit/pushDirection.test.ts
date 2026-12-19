import { describe, expect, it } from 'vitest';
import type { Location } from 'react-router';

import { pushDirection } from '@/app/pushRouter';
import { markArrowBack } from '@/app/routeHistory';
import { BACK_STATE } from '@/app/scrollMemory';

const at = (hash: string, state: unknown = null): Location => {
  const [pathname = '', search = ''] = hash.split('?');
  return { pathname, search: search ? '?' + search : '', hash: '', state, key: hash };
};

describe('pushDirection', () => {
  it('pushes a screen in from the right, including a Settings section', () => {
    expect(pushDirection(at('/'), at('/accounts'), 'PUSH')).toBe('forward');
    expect(pushDirection(at('/accounts'), at('/accounts/a1'), 'PUSH')).toBe('forward');
    expect(pushDirection(at('/settings'), at('/settings?section=currency'), 'PUSH')).toBe('forward');
  });
  it('leaves tab switches and sheets on the same screen alone', () => {
    expect(pushDirection(at('/accounts'), at('/transactions'), 'PUSH')).toBeUndefined();
    expect(pushDirection(at('/budget'), at('/budget'), 'PUSH')).toBeUndefined();
    expect(pushDirection(at('/settings?section=currency'), at('/settings?section=currency&x=1'), 'PUSH')).toBeUndefined();
  });
  it('slides back only for the app arrow, never for a system Back', () => {
    expect(pushDirection(at('/accounts/a1'), at('/accounts'), 'POP')).toBeUndefined();
    markArrowBack();
    expect(pushDirection(at('/accounts/a1'), at('/accounts'), 'POP')).toBe('back');
    expect(pushDirection(at('/accounts/a1'), at('/accounts', BACK_STATE), 'REPLACE')).toBe('back');
    expect(pushDirection(at('/accounts/a1'), at('/accounts'), 'REPLACE')).toBeUndefined();
  });
});
