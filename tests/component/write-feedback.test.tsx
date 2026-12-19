import { CurrencySetup } from '@/components/CurrencyTracking';
import { rememberView } from '@/app/sessionState';
import * as snapshots from '@/data/upgradeSnapshot';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { UIProvider } from '@/app/ui';
import { LedgerProvider } from '@/app/ledger';
import { ConfirmHost, Toaster } from '@/components/ui';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import * as sync from '@/data/sync';
import * as drive from '@/data/driveBackup';
import { loadSampleData } from '@/data/sample';
import { saveHolding } from '@/data/holdings';
import { AccountDetail } from '@/features/accounts/AccountDetail';
import { StatementSheet, AdjustSheet } from '@/features/accounts/StatementSheet';
import { SampleBanner } from '@/features/home/Home';
import { Onboarding } from '@/features/onboarding/Onboarding';
import { About, Deleted } from '@/features/settings/Settings';
import { ConnectionCard, DriveCard } from '@/features/backup/GoogleSetup';

vi.mock('@/app/sync', () => ({ useSync: () => ({ connection: { deviceLabel: 'Phone' }, backupStatus: 'completed' }) }));
const db = getDb();
const failure = new Error('Storage unavailable');
const today = '2026-06-18';
beforeEach(async () => {
  await db.open();
  await repo.clearAllData(db);
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); localStorage.clear(); });

function mount(content: React.ReactNode, account = 'test') {
  render(<MemoryRouter initialEntries={['/accounts/' + account]}><UIProvider>
    <LedgerProvider fallback={null}>
      <Routes><Route path="/accounts/:id" element={content} /></Routes>
      <ConfirmHost /><Toaster />
    </LedgerProvider>
  </UIProvider></MemoryRouter>);
}

async function rejectWrite(button: RegExp, confirmation?: string, message = failure.message) {
  const control = await screen.findByRole('button', { name: button });
  const before = await repo.loadState(db);
  fireEvent.click(control);
  if (confirmation) {
    const dialog = within(await screen.findByRole('alertdialog'));
    const input = dialog.queryByRole('textbox');
    if (input) fireEvent.change(input, { target: { value: 'DELETE' } });
    fireEvent.click(dialog.getByRole('button', { name: confirmation }));
  }
  expect(await within(screen.getByRole('alert')).findByText(message)).toBeVisible();
  await waitFor(() => expect(control).toBeEnabled());
  expect(await repo.loadState(db)).toEqual(before);
}

it('does not persist a personal currency before the first account is saved', async () => {
  localStorage.setItem('pl-tour', 'done'); // setup itself, not the first-launch tour
  mount(<Onboarding />);
  fireEvent.click(await screen.findByRole('radio', { name: /One currency/ }));
  const select = screen.getByRole('combobox');
  expect(select).toHaveValue('');
  fireEvent.change(select, { target: { value: 'INR' } });
  expect(screen.getByRole('button', { name: 'Add my first account' })).toBeEnabled();
  expect((await repo.getSettings(db)).tracking).toBeUndefined();
});

it('keeps the previous currency view when saving preferences fails', async () => {
  const initial = { mode: 'single' as const, currencies: ['INR'], active: 'INR' };
  await repo.updateSettings(db, { tracking: initial });
  vi.spyOn(repo, 'updateSettings').mockRejectedValueOnce(failure);
  mount(<CurrencySetup initial={initial} />);
  const select = await screen.findByRole('combobox');
  fireEvent.change(select, { target: { value: 'USD' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save currencies' }));
  await within(screen.getByRole('alert')).findByText(failure.message);
  expect((await repo.getSettings(db)).tracking).toEqual(initial);
  expect(select).toBeEnabled();
});

it('retains the sample ledger on removal failure', async () => {
  await loadSampleData(db, today, 'USD');
  vi.spyOn(repo, 'removeSampleData').mockRejectedValueOnce(failure);
  mount(<SampleBanner />);
  await rejectWrite(/^Remove$/, 'Remove');
});

it('keeps all records on a failed erase even after typed confirmation', async () => {
  await loadSampleData(db, today, 'USD');
  rememberView('activity.q', 'sample');
  vi.spyOn(repo, 'clearAllData').mockRejectedValueOnce(failure);
  mount(<About />);
  await rejectWrite(/^Erase all data$/, 'Erase all data');
  expect(sessionStorage.getItem('pl-views-v1')).toContain('sample');
});

it('keeps deleted entries recoverable on purge failure', async () => {
  await loadSampleData(db, today, 'USD');
  const expense = (await db.entries.filter(e => e.kind === 'expense').first())!;
  await repo.deleteEntry(db, expense.id);
  vi.spyOn(repo, 'purgeDeleted').mockRejectedValueOnce(failure);
  mount(<Deleted />);
  await rejectWrite(/^Delete all now$/, 'Delete permanently');
});

it('keeps a statement open and linked after deletion fails', async () => {
  await loadSampleData(db, today, 'USD');
  const st = (await repo.loadState(db)).statements[0]!;
  vi.spyOn(repo, 'deleteStatement').mockRejectedValueOnce(failure);
  const close = vi.fn();
  mount(<StatementSheet accountId={st.accountId} id={st.id} onClose={close} />);
  await rejectWrite(/^Delete$/, 'Delete');
  expect(close).not.toHaveBeenCalled();
});

it('allows retry after an archive failure', async () => {
  const id = await repo.createAccount(db, { name: 'Cash', accountType: 'cash', currencyCode: 'USD', openingBalanceMinor: 0, openingDate: today });
  vi.spyOn(repo, 'setAccountArchived').mockRejectedValueOnce(failure);
  mount(<AccountDetail />, id);
  await rejectWrite(/^Archive$/);
});

it('preserves the investment balance after an adjustment failure', async () => {
  const accountId = await repo.createAccount(db, { name: 'Fund', accountType: 'investment', currencyCode: 'USD', openingBalanceMinor: 500, openingDate: today });
  await saveHolding(db, { accountId, name: 'Index', unitsMicro: 1000000, costMinor: 500, valueMinor: 650, valueDate: today }, { today });
  vi.spyOn(repo, 'reconcileAccount').mockRejectedValueOnce(failure);
  mount(<AccountDetail />, accountId);
  await rejectWrite(/^Set balance to/, 'Adjust balance');
});

it('locks reconciliation immediately and keeps the amount after rejection', async () => {
  const id = await repo.createAccount(db, { name: 'Bank', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 500, openingDate: today });
  const write = vi.spyOn(repo, 'reconcileAccount').mockRejectedValue(failure);
  mount(<AdjustSheet accountId={id} onClose={vi.fn()} />);
  const input = await screen.findByLabelText('Balance per your bank', { selector: 'input' });
  fireEvent.change(input, { target: { value: '10' } });
  const button = screen.getByRole('button', { name: /Record adjustment/ });
  act(() => { button.click(); button.click(); });
  await screen.findByText(failure.message);
  expect(write).toHaveBeenCalledTimes(1);
  expect(button).toBeEnabled();
  expect(input).toHaveValue('10');
});

it('reports a failed request to turn backups off', async () => {
  vi.spyOn(drive, 'turnOffDriveBackups').mockRejectedValueOnce(failure);
  mount(<DriveCard />);
  await rejectWrite(/^Turn off$/, 'Turn off');
});

it.each([true, false])('reports which disconnect operation failed (backup failure %s)', async backupFails => {
  const unlink = vi.spyOn(sync, 'disconnect').mockResolvedValue(undefined);
  const disable = vi.spyOn(drive, 'turnOffDriveBackups').mockResolvedValue(undefined);
  if (backupFails) disable.mockRejectedValueOnce(failure);
  else unlink.mockRejectedValueOnce(failure);
  mount(<ConnectionCard />);
  await rejectWrite(/^Disconnect$/, 'Disconnect', backupFails
    ? 'Disconnected, but daily backups couldn’t be turned off. Try again.'
    : 'Daily backups are off, but Google could not be disconnected. Try again.');
  expect(unlink).toHaveBeenCalledTimes(1);
  expect(disable).toHaveBeenCalledTimes(1);
});

it('distinguishes failed upgrade cleanup from a failed ledger erase', async () => {
  await loadSampleData(db, today, 'USD');
  rememberView('activity.q', 'sample');
  vi.spyOn(snapshots, 'clearUpgradeSnapshot').mockRejectedValueOnce(failure);
  mount(<About />);
  fireEvent.click(await screen.findByRole('button', { name: 'Erase all data' }));
  const dialog = within(await screen.findByRole('alertdialog'));
  fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'DELETE' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Erase all data' }));
  await within(screen.getByRole('alert')).findByText(/upgrade snapshot could not be removed/);
  expect(await db.accounts.count()).toBe(0);
  expect(sessionStorage.getItem('pl-views-v1')).toBeNull();
  expect(screen.queryByText('All data erased')).toBeNull();
});

it('rolls back a backup key deletion if updating the enabled flag fails', async () => {
  await repo.setMeta(db, 'drive:key', 'test-key');
  await drive.patchDriveState(db, { enabled: true });
  vi.spyOn(repo, 'setMeta').mockRejectedValueOnce(failure);
  mount(<DriveCard />);
  await rejectWrite(/^Turn off$/, 'Turn off');
  expect(await repo.getMeta(db, 'drive:key')).toBe('test-key');
  expect((await drive.getDriveState(db)).enabled).toBe(true);
});

it('rolls back the entire sample ledger if the final statement fails', async () => {
  vi.spyOn(repo, 'saveStatement').mockRejectedValueOnce(failure);
  await expect(loadSampleData(db, today, 'USD')).rejects.toThrow();
  expect(await db.accounts.count()).toBe(0);
  expect(await db.entries.count()).toBe(0);
  expect(await db.postings.count()).toBe(0);
});
