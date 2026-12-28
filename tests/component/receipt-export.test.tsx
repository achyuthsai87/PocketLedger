import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ReceiptExport } from '@/features/transactions/ReceiptExport';

const pages = ['data:image/jpeg;base64,/9j/AAAA', 'data:image/jpeg;base64,/9j/BBBB'];
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('offers every compressed JPEG to the native share sheet on a tap', () => {
  const share = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { canShare: () => true, share });
  render(<ReceiptExport pages={pages} />);
  expect(share).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button'));
  expect(share).toHaveBeenCalledWith({ files: [
    expect.objectContaining({ name: 'receipt-1.jpg', type: 'image/jpeg', size: 6 }),
    expect.objectContaining({ name: 'receipt-2.jpg', type: 'image/jpeg', size: 6 }),
  ] });
});

it('offers compressed downloads when file sharing is unavailable', () => {
  vi.stubGlobal('navigator', { canShare: () => false });
  render(<ReceiptExport pages={pages} />);
  expect(screen.getAllByRole('link').map(link => link.getAttribute('href'))).toEqual(pages);
});
