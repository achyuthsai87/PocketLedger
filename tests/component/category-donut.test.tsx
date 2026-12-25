import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { UIProvider } from '@/app/ui';
import { LedgerProvider } from '@/app/ledger';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { CategoryDonut, sliceTones, type DonutRow } from '@/components/CategoryDonut';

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

async function mount(onOpen?: (id: string) => void) {
  const r = render(<MemoryRouter><UIProvider><LedgerProvider fallback={<p>loading</p>}><CategoryDonut rows={rows} currency="USD" onOpen={onOpen} /></LedgerProvider></UIProvider></MemoryRouter>);
  await screen.findByRole('img', { name: /Spending of/ });
  // Look the ring up each time: on a slow machine the ledger can draw it again after mount.
  return { ...r, get box() { return screen.getByRole('img', { name: /Spending of/ }).closest('[class^="donut-"]')!; } };
}
// Scroll it into view: every observer created so far reports it as visible.
const seen = () => waitFor(() => { act(() => fire.forEach((f) => f())); expect(document.querySelector('.donut-wait')).toBeNull(); });

it('two slices never share a colour, and grey is left for everything else', () => {
  expect(sliceTones([{ tone: 'violet' }, { tone: 'violet' }, { tone: 'mint' }, { tone: 'grey' }])).toEqual(['violet', 'red', 'mint', 'coral']);
});

it('spins open every time it appears, once it is on screen', async () => {
  for (let visit = 0; visit < 2; visit++) {
    fire = [];
    const v = await mount();
    expect(v.box.className).toBe('donut-wait');
    await seen();
    expect(v.box.className).toBe('donut-play');
    v.unmount();
  }
});

it('tapping a row picks out its slice, shows its share and opens its purchases; tapping again lets go', async () => {
  const user = userEvent.setup();
  const open = vi.fn();
  const { container } = await mount(open);
  const bills = () => screen.getByRole('button', { name: /^Bills/ });
  await user.click(bills());
  expect(bills()).toHaveAttribute('aria-pressed', 'true');
  expect(container.querySelectorAll('.donut-slice.donut-picked')).toHaveLength(1);
  await user.click(screen.getByRole('button', { name: 'See purchases' }));
  expect(open).toHaveBeenCalledWith('b');
  await user.click(bills());
  expect(container.querySelector('.donut-picked')).toBeNull();
  await user.click(container.querySelector('.donut-slice')!);
  expect(screen.getByRole('button', { name: /^Rent/ })).toHaveAttribute('aria-pressed', 'true');
});
