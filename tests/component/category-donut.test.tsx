import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { UIProvider } from '@/app/ui';
import { LedgerProvider } from '@/app/ledger';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { CategoryDonut, forgetDonutSweep, sliceTones, type DonutRow } from '@/components/CategoryDonut';

let fire: (() => void)[] = [];
class FakeObserver {
  constructor(private cb: IntersectionObserverCallback) {}
  observe() { fire.push(() => this.cb([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver)); }
  disconnect() {}
}

beforeEach(async () => {
  fire = [];
  vi.stubGlobal('IntersectionObserver', FakeObserver);
  const db = getDb();
  await db.open();
  await repo.clearAllData(db);
});
// Unmount first: a late render after the stub is gone would build a real observer that jsdom lacks.
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const rows: DonutRow[] = [
  { id: 'a', name: 'Rent', amountMinor: 90_000, tone: 'violet' },
  { id: 'b', name: 'Bills', amountMinor: 10_000, tone: 'violet' },
  { id: 'c', name: 'Food', amountMinor: 5_000, tone: 'mint' },
];

async function mount() {
  const r = render(<MemoryRouter><UIProvider><LedgerProvider fallback={<p>loading</p>}><CategoryDonut rows={rows} currency="USD" /></LedgerProvider></UIProvider></MemoryRouter>);
  await screen.findByRole('img', { name: /Spending of/ });
  // Look the ring up each time: on a slow machine the ledger can draw it again after mount.
  return { ...r, get box() { return screen.getByRole('img', { name: /Spending of/ }).closest('[class^="donut-"]')!; } };
}
// Scroll it into view: every observer created so far reports it as visible.
const seen = () => waitFor(() => { act(() => fire.forEach((f) => f())); expect(document.querySelector('.donut-wait')).toBeNull(); });

it('two slices never share a colour, and grey is left for everything else', () => {
  expect(sliceTones([{ tone: 'violet' }, { tone: 'violet' }, { tone: 'mint' }, { tone: 'grey' }])).toEqual(['violet', 'rose', 'mint', 'gold']);
});

it('a reserved colour is never given to a slice, even one that asks for it', () => {
  expect(sliceTones([{ tone: 'mint' }, { tone: 'grey' }, { tone: 'violet' }], ['mint'])).toEqual(['violet', 'rose', 'gold']);
});

it('sweeps in once per launch: the first time it is seen, not again after leaving and coming back', async () => {
  forgetDonutSweep(); // a fresh launch
  const first = await mount();
  expect(first.box.className).toBe('donut-wait');
  await seen();
  expect(first.box.className).toBe('donut-play');
  first.unmount();

  const again = await mount(); // another screen, then back
  expect(again.box.className).toBe('donut-done');
  again.unmount();

  forgetDonutSweep(); // the app closed and opened again
  fire = [];
  const relaunch = await mount();
  expect(relaunch.box.className).toBe('donut-wait');
  await seen();
  expect(relaunch.box.className).toBe('donut-play');
});
