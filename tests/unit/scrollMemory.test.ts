import { describe, expect, it } from 'vitest';
import { BACK_STATE, isBackState, pathOfHash, ScrollMemory } from '@/app/scrollMemory';

describe('scroll memory', () => {
  it('remembers each screen separately and starts unknown screens at the top', () => {
    const m = new ScrollMemory();
    m.settle('/');
    m.record('/', 640.4);
    expect(m.get('/')).toBe(640);
    expect(m.get('/more')).toBe(0);
    m.settle('/more');
    m.record('/more', 120);
    expect(m.get('/')).toBe(640);
    expect(m.get('/more')).toBe(120);
  });

  it('ignores scroll events from a screen that is being replaced, so leaving a screen never overwrites where you were', () => {
    const m = new ScrollMemory();
    m.settle('/');
    m.record('/', 900);
    // Navigating to /more: the address changes and the old content swaps out, clamping the scroll to 0.
    m.record('/more', 0);
    m.settle('/more');
    m.record('/', 0); // and nothing recorded under the old screen once the new one is in place
    expect(m.get('/')).toBe(900);
  });

  it('a late scroll event after the screen changed is not recorded, even if the address went back to the old screen', () => {
    const m = new ScrollMemory();
    m.settle('/accounts');
    m.record('/accounts', 80);
    m.unsettle(); // the account page was rendered
    m.record('/accounts', 0); // the clamp from swapping content arrives after the person already went Back
    expect(m.get('/accounts')).toBe(80);
  });

  it('never stores a negative position, and can forget a screen', () => {
    const m = new ScrollMemory();
    m.settle('/budget');
    m.record('/budget', -40);
    expect(m.get('/budget')).toBe(0);
    m.record('/budget', 300);
    m.forget('/budget');
    expect(m.get('/budget')).toBe(0);
  });

  it('saves nested pages, distinct accounts, settings sections, tabs and zero offsets', () => {
    const memory = new ScrollMemory();
    const pages = ['/', '/budget#plan', '/accounts', '/accounts/a', '/accounts/b', '/settings', '/settings?section=updates'];
    pages.forEach((page, i) => {
      memory.settle(page);
      memory.record(page, 50 * i);
    });
    expect(memory.positions()).toEqual(pages.map((page, i) => [page, 50 * i]));
  });

  it('recognises the Back arrow’s marker and nothing else', () => {
    expect(isBackState(BACK_STATE)).toBe(true);
    expect(isBackState({ back: true })).toBe(true);
    for (const v of [null, undefined, {}, { back: 'yes' }, 'back', 1]) expect(isBackState(v)).toBe(false);
  });

  it('reads the route out of a hash', () => {
    expect(pathOfHash('#/budget')).toBe('/budget');
    expect(pathOfHash('#/accounts/a1?tab=x')).toBe('/accounts/a1');
    expect(pathOfHash('')).toBe('/');
    expect(pathOfHash('#')).toBe('/');
  });
});
