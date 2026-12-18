import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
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
afterEach(() => vi.unstubAllGlobals());

const rows: DonutRow[] = [
  { id: 'a', name: 'Rent', amountMinor: 90_000, tone: 'violet' },
  { id: 'b', name: 'Bills', amountMinor: 10_000, tone: 'violet' },
  { id: 'c', name: 'Food', amountMinor: 5_000, tone: 'mint' },
];

async function mount() {
  const r = render(<MemoryRouter><UIProvider><LedgerProvider fallback={<p>loading</p>}><CategoryDonut rows={rows} currency="USD" /></LedgerProvider></UIProvider></MemoryRouter>);
  const ring = await screen.findByRole('img', { name: /Spending of/ });
  return { ...r, box: ring.closest('[class^="donut-"]')! };
}

it('two slices never share a colour, and grey is left for everything else', () => {
  expect(sliceTones([{ tone: 'violet' }, { tone: 'violet' }, { tone: 'mint' }, { tone: 'grey' }])).toEqual(['violet', 'mint', 'rose', 'gold']);
});

it('sweeps in once per launch: the first time it is seen, not again after leaving and coming back', async () => {
  forgetDonutSweep(); // a fresh launch
  const first = await mount();
  expect(first.box.className).toBe('donut-wait');
  act(() => fire.forEach((f) => f()));
  expect(first.box.className).toBe('donut-play');
  first.unmount();

  const again = await mount(); // another screen, then back
  expect(again.box.className).toBe('donut-done');
  again.unmount();

  forgetDonutSweep(); // the app closed and opened again
  fire = [];
  const relaunch = await mount();
  expect(relaunch.box.className).toBe('donut-wait');
  act(() => fire.forEach((f) => f()));
  expect(relaunch.box.className).toBe('donut-play');
});
