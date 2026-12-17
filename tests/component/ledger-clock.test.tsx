import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { LedgerProvider, useLedger } from '@/app/ledger';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';

const db = getDb();
beforeEach(async () => { await db.open(); await repo.clearAllData(db); });
afterEach(() => { vi.restoreAllMocks(); });

let renders = 0;
function Probe() {
  const L = useLedger();
  renders++;
  return <p>today {L.today}</p>;
}

it('recomputes the ledger when the date changes, not on every clock tick', async () => {
  const noonUtc = Date.parse('2026-06-18T12:00:00Z');
  const now = vi.spyOn(Date, 'now').mockReturnValue(noonUtc);
  render(<LedgerProvider fallback={null}><Probe /></LedgerProvider>);
  await screen.findByText(/^today /);
  const tick = () => act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  const shown = () => screen.getByText(/^today /).textContent;
  const first = shown();
  const before = renders;

  now.mockReturnValue(noonUtc + 60_000); // a minute later, same day in any time zone
  tick();
  expect(shown()).toBe(first);
  expect(renders).toBe(before);

  now.mockReturnValue(noonUtc + 24 * 3600_000); // the next day
  tick();
  expect(shown()).not.toBe(first);
  expect(renders).toBeGreaterThan(before);
});
