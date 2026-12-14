import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const downloadBackup = vi.fn();
vi.mock('@/features/backup/actions', async (orig) => ({ ...(await orig<typeof import('@/features/backup/actions')>()), downloadBackup: (d: string) => downloadBackup(d) }));

import { ErrorBoundary } from '@/app/App';

function Boom({ message }: { message: string }): never {
  throw new Error(message);
}

beforeEach(() => {
  downloadBackup.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('error screen', () => {
  it('offers to save a copy of the data before reloading, and says when it is saved', async () => {
    downloadBackup.mockResolvedValue('saved');
    const user = userEvent.setup();
    render(<ErrorBoundary><Boom message="Something odd" /></ErrorBoundary>);
    expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save a copy of my data first' }));
    expect(await screen.findByText('Backup file saved.')).toBeInTheDocument();
    expect(downloadBackup).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
  });

  it('says plainly when the data can’t be read, without claiming anything changed', async () => {
    downloadBackup.mockRejectedValue(new Error('nope'));
    const user = userEvent.setup();
    render(<ErrorBoundary><Boom message="Something odd" /></ErrorBoundary>);
    await user.click(await screen.findByRole('button', { name: 'Save a copy of my data first' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('hasn’t been changed'));
  });

  it('does not offer it when the storage itself can’t be opened', async () => {
    render(<ErrorBoundary><Boom message="IndexedDB blocked" /></ErrorBoundary>);
    expect(await screen.findByText('PocketLedger can’t open its storage')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save a copy of my data first' })).toBeNull();
  });
});
