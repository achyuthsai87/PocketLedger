import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { UIProvider } from '@/app/ui';
import { LedgerProvider } from '@/app/ledger';
import { getDb } from '@/data/db';
import * as repo from '@/data/repo';
import { Budget } from '@/features/budget/Budget';

beforeEach(async () => {
  const db = getDb();
  await db.open();
  await repo.clearAllData(db);
  await repo.createAccount(db, { name: 'Checking', accountType: 'checking', currencyCode: 'USD', openingBalanceMinor: 100_000, openingDate: '2026-01-01' });
});
afterEach(() => localStorage.clear());

const journalSize = async () => (await getDb().entries.count()) + (await getDb().postings.count());

describe('Plan tab', () => {
  it('shows the planning cards, answers “before you buy” without writing anything, and explains an empty emergency fund', async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><UIProvider><LedgerProvider fallback={<p>loading</p>}><Budget /></LedgerProvider></UIProvider></MemoryRouter>);
    await user.click(await screen.findByRole('radio', { name: 'Plan' }));
    expect(await screen.findByText('Emergency fund')).toBeInTheDocument();
    expect(screen.getByText(/no completed month of essential spending/i)).toBeInTheDocument();
    expect(screen.getByText('Sinking funds')).toBeInTheDocument();
    expect(screen.getByText('Next 30 days')).toBeInTheDocument();
    const before = await journalSize();
    await user.click(screen.getByLabelText('Price'));
    await user.paste('400');
    await waitFor(() => expect(screen.getByText(/Safe to spend goes from/)).toBeInTheDocument());
    expect(screen.getByText(/Safe to spend goes from \$1,000\.00 to \$600\.00/)).toBeInTheDocument();
    expect(screen.getByText('Fits comfortably')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Price'));
    await user.click(screen.getByLabelText('Price'));
    await user.paste('950');
    expect(await screen.findByText('Fits, but it’s tight')).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Card' }));
    expect(await screen.findByText(/counts against safe to spend when you pay the card/)).toBeInTheDocument();
    expect(await journalSize()).toBe(before);
  }, 20_000);
});
