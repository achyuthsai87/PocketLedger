import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MissingReceipt, ReceiptVersion } from '@/features/backup/ReceiptRecovery';
import { restoreReceiptFile } from '@/data/receiptDrive';

vi.mock('@/data/receiptDrive', () => ({ restoreReceiptFile: vi.fn() }));
vi.mock('@/data/db', () => ({ getDb: () => ({}) }));
vi.mock('@/features/transactions/DriveReceipt', () => ({
  DriveReceipt: ({ reference }: { reference: string }) => <span>{reference}</span>,
}));
const ref = 'drive1:' + 'b'.repeat(64);
afterEach(cleanup);

it('only offers valid receipt references for conflict previews', () => {
  const { rerender } = render(<ReceiptVersion json="broken" />);
  expect(screen.queryByText(/Receipt/)).toBeNull();
  rerender(<ReceiptVersion json={JSON.stringify({ entry: { receiptRef: 'https://example.org' } })} />);
  expect(screen.queryByText(/Receipt/)).toBeNull();
  rerender(<ReceiptVersion json={JSON.stringify({ entry: { receiptRef: ref } })} />);
  expect(screen.getByText(ref)).toBeTruthy();
});

it('clears the password on failure and confirms a successful retry', async () => {
  const onRestored = vi.fn();
  vi.mocked(restoreReceiptFile).mockRejectedValueOnce(new Error('Wrong password')).mockResolvedValueOnce(undefined);
  render(<MissingReceipt reference={ref} onRestored={onRestored} />);
  fireEvent.click(screen.getByText(/Missing receipt/));
  const file = { size: 10, text: async () => 'ciphertext' };
  fireEvent.change(screen.getByLabelText('Encrypted receipt file'), { target: { files: [file] } });
  const password = screen.getByLabelText('Original backup password') as HTMLInputElement;
  fireEvent.change(password, { target: { value: 'bad' } });
  fireEvent.click(screen.getByText('Restore receipt'));
  await screen.findByText('Wrong password');
  expect(password.value).toBe('');
  expect(onRestored).not.toHaveBeenCalled();
  fireEvent.change(password, { target: { value: 'good' } });
  fireEvent.click(screen.getByText('Restore receipt'));
  await waitFor(() => expect(onRestored).toHaveBeenCalledOnce());
  expect(restoreReceiptFile).toHaveBeenLastCalledWith({}, ref, 'ciphertext', 'good');
});
