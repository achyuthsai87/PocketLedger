import { expect, it } from 'vitest';
import { joinReceipt, receiptDraft } from '../src/domain/receiptScan';

it('stitches three sections without removing repeated purchases', () => {
  const scan = joinReceipt([
    'Shop\nMilk 2\nMilk 2\nTea 3',
    'milk  2\nTea 3\nRice 4\nOil 5',
    'Rice 4\nOil 5\nTotal 16',
  ]);
  expect(scan.warnings).toEqual([]);
  expect(scan.text).toBe('Shop\nMilk 2\nMilk 2\nTea 3\nRice 4\nOil 5\nTotal 16');
  expect(receiptDraft(scan.text)).toMatchObject({ merchant: 'Shop', amount: '16' });
});

it('keeps ambiguous repeats and flags a possible gap', () => {
  const scan = joinReceipt(['Tea\nTea', 'Tea\nTea', 'Total 12']);
  expect(scan.text).toBe('Tea\nTea\nTea\nTea\nTotal 12');
  expect(scan.warnings).toHaveLength(2);
});

it('finds a final total beyond the usual capture limit', () => {
  const scan = receiptDraft('Store\n2026-05-02\nTotal 3\n' + 'Product $5\n'.repeat(900) +
    'Subtotal 4500\nGrand Total ₹4,500.00\nTotal savings $20');
  expect(scan).toEqual({ merchant: 'Store', date: '2026-05-02', amount: '4,500.00' });
});

it('does not use a product price, tax or subtotal as the bill amount', () => {
  expect(receiptDraft('Shop\nRice $5\nSubtotal $5\nTotal tax $1').amount).toBe('');
});
