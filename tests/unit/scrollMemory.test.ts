import { describe, expect, it } from 'vitest';
import { pathOfHash, ScrollMemory, shouldRestore } from '@/app/scrollMemory';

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

  it('restores on tabs, lists and Back, but opens an account page fresh', () => {
    expect(shouldRestore('/', 'PUSH')).toBe(true);
    expect(shouldRestore('/more', 'PUSH')).toBe(true);
    expect(shouldRestore('/accounts', 'PUSH')).toBe(true);
    expect(shouldRestore('/accounts/abc', 'PUSH')).toBe(false);
    expect(shouldRestore('/accounts/abc', 'REPLACE')).toBe(false);
    expect(shouldRestore('/accounts/abc', 'POP')).toBe(true);
  });

  it('reads the route out of a hash', () => {
    expect(pathOfHash('#/budget')).toBe('/budget');
    expect(pathOfHash('#/accounts/a1?tab=x')).toBe('/accounts/a1');
    expect(pathOfHash('')).toBe('/');
    expect(pathOfHash('#')).toBe('/');
  });
});
