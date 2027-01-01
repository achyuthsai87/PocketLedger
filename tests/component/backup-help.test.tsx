import * as backup from '@/data/backup';
import * as files from '@/data/files';
import { downloadEncryptedBackup } from '@/features/backup/actions';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { UIProvider } from '@/app/ui';
import { LedgerProvider } from '@/app/ledger';
import { Toaster } from '@/components/ui';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { logHistory } from '@/data/sync';
import { SetupGuideCard, CODE_GS_URL } from '@/features/backup/SetupGuide';
import { SyncHistoryCard } from '@/features/backup/SyncLog';
import codeGs from '../../apps-script/Code.gs?raw';

vi.mock('@/app/sync', () => ({ useSync: () => ({ connection: null }) }));
const db = getDb();
beforeEach(async () => { await db.open(); await repo.clearAllData(db); });
afterEach(() => { vi.restoreAllMocks(); });

const mount = (node: React.ReactNode) => render(<MemoryRouter><UIProvider><LedgerProvider fallback={null}>{node}<Toaster /></LedgerProvider></UIProvider></MemoryRouter>);

it('copies the exact script and links to it on GitHub', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  mount(<SetupGuideCard />);
  fireEvent.click(await screen.findByRole('button', { name: 'Copy Code.gs' }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(codeGs));
  expect(await screen.findByText(/Code.gs copied/)).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Open Code.gs on GitHub' }).getAttribute('href')).toBe(CODE_GS_URL);
});

it('sync history shows the last two, then the rest on request', async () => {
  for (let i = 0; i < 5; i++) await logHistory(db, { kind: 'sync', result: 'ok', note: `run ${i}` });
  mount(<SyncHistoryCard />);
  await screen.findByRole('button', { name: 'Show 3 more' });
  expect(screen.getAllByText(/^run \d$/)).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: 'Show 3 more' }));
  expect(screen.getAllByText(/^run \d$/)).toHaveLength(5);
  expect(screen.getByRole('button', { name: 'Show less' })).toBeTruthy();
});

it('does not offer or log an encrypted export that fails to reopen', async () => {
  const save = vi.spyOn(files, 'saveTextFile').mockResolvedValue('saved');
  const before = await db.backupLog.count();
  vi.spyOn(backup, 'readBackup').mockResolvedValueOnce({ ok: false, reason: 'invalid', errors: ['Damaged'] });
  await expect(downloadEncryptedBackup('2026-12-20', 'test-only-secret')).rejects.toThrow(/verify/);
  expect(save).not.toHaveBeenCalled();
  expect(await db.backupLog.count()).toBe(before);
  await downloadEncryptedBackup('2026-12-20', 'test-only-secret');
  expect(save).toHaveBeenCalledOnce();
  expect(await db.backupLog.count()).toBe(before + 1);
});
