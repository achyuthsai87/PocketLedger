import { act, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SyncProvider } from '@/app/sync';

const mocks = vi.hoisted(() => ({ upload: vi.fn(), live: vi.fn() }));
vi.mock('dexie-react-hooks', () => ({ useLiveQuery: mocks.live }));
vi.mock('@/app/ledger', () => ({ useLedger: () => ({ today: '2026-12-14' }) }));
vi.mock('@/data/sync', () => ({ pendingCount: async () => 0 }));
vi.mock('@/data/google', async (load) => ({
  ...await load<typeof import('@/data/google')>(), getConnection: async () => ({ key: {} }),
}));
vi.mock('@/data/driveBackup', async (load) => ({
  ...await load<typeof import('@/data/driveBackup')>(), driveBackupNow: mocks.upload,
}));

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it('retries a due Drive backup while open, defers while hidden and stops on permanent failure', async () => {
  vi.useFakeTimers();
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  const drive = { enabled: true, lastAttemptAt: new Date().toISOString(), attempt: 1, retryable: true };
  mocks.live.mockReturnValue({ connection: { key: {} }, sync: { paused: true }, hasBackupKey: true, drive });
  const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const view = render(<SyncProvider>test</SyncProvider>);
  await advance(14999);
  expect(mocks.upload).not.toHaveBeenCalled();
  await advance(1);
  expect(mocks.upload).toHaveBeenCalledTimes(1);
  visibility.mockReturnValue('hidden');
  document.dispatchEvent(new Event('visibilitychange'));
  await advance(60000);
  expect(mocks.upload).toHaveBeenCalledTimes(1);
  visibility.mockReturnValue('visible');
  document.dispatchEvent(new Event('visibilitychange'));
  await advance(2000);
  expect(mocks.upload).toHaveBeenCalledTimes(2);
  drive.retryable = false;
  view.rerender(<SyncProvider>test</SyncProvider>);
  await advance(60000);
  expect(mocks.upload).toHaveBeenCalledTimes(2);
});
