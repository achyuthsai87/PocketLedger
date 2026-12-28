import { expect, it } from 'vitest';
import { checkBill } from '../src/domain/receiptBill';
import { receiptDraft } from '../src/domain/receiptScan';
import { straighten } from '../src/domain/receiptPerspective';

it('reads comma decimals and column quantities without mistaking item codes for quantities', () => {
  const text = 'Store\nItem Qty Rate Amount\nTea 2 1,25 2,50\nAmount payable 2,50 EUR';
  const draft = receiptDraft(text);
  expect(draft.amount).toBe('2.50');
  const bill = checkBill(text, draft.amount);
  expect(bill.rows[0]).toMatchObject({ name: 'Tea', unit: 125, quantity: 2, amount: 250 });
  expect(bill.warnings).toEqual([]);
  expect(checkBill('Cable 12 2.50', '2.50').rows[0]?.quantity).toBeUndefined();
});

it('preserves grouped amounts and rejects incomplete price tokens', () => {
  expect(receiptDraft('Net payable Rs. 1,23,456.78').amount).toBe('1,23,456.78');
  expect(receiptDraft('Amount due €1.234,56').amount).toBe('1234.56');
  expect(receiptDraft('Bill total 17.5%').amount).toBe('');
  expect(receiptDraft('Total tax 6.00').amount).toBe('');
});

it('rectifies a trapezoid without modifying the source and skips clipped paper', () => {
  const frame = new Uint8ClampedArray(100 * 100 * 4);
  for (let y = 10; y < 90; y++) {
    const inset = Math.round(25 - y / 6);
    frame.fill(255, (100 * y + inset) * 4, (100 * y + 100 - inset) * 4);
  }
  const original = frame.slice();
  const result = straighten(frame, 100, 100);
  expect(result?.width).toBeGreaterThan(70);
  expect(result?.height).toBeGreaterThan(75);
  expect(frame).toEqual(original);
  expect(straighten(frame.fill(255), 100, 100)).toBeUndefined();
});
