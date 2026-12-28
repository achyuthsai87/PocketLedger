import { expect, it } from 'vitest';
import { receiptDraft } from '../src/domain/receiptScan';
import { checkBill } from '../src/domain/receiptBill';
import { fieldChecks } from '../src/domain/receiptConfidence';

it.each([
  ['Total 64.00\nItems Total 32', '64.00'],
  ['Total 64.00\nAmount paid 20.00\nBalance due 44.00', '64.00'],
  ['Grand Total:\nINR 64.00', '64.00'],
  ['Total\n€64,00', '64.00'],
  ['Total\nItem 64.00', ''],
  ['Total\n32', ''],
  ['Items Total 32\nAmount paid in cash', ''],
  ['Subtotal 64.00\nGrand Total 6?.00', ''],
])('checks totals without using item counts or partial prices: %s', (rows, expected) => {
  expect(receiptDraft('Store\n' + rows).amount).toBe(expected);
});

it('reconciles 50 pages worth of product codes and catches a dropped row beyond the preview', () => {
  const items = Array.from({ length: 1600 }, (_, i) => 'Item ' + (1000 + i) + ' 2.00');
  const text = ['Store', '2026-05-02', ...items, 'Total 3200.00'].join('\n');
  const draft = receiptDraft(text);
  const scores = items.map(text => ({ text, score: 95 }));
  expect(draft.amount).toBe('3200.00');
  expect(checkBill(text, draft.amount)).toMatchObject({ itemCount: 1600, calculated: 320000, warnings: [] });
  expect(fieldChecks(text, scores, false, draft).date).toBe('Unscored');
  expect(checkBill(text.replace('Item 2500 2.00', ''), draft.amount).warnings.join()).toContain('2.00');
});