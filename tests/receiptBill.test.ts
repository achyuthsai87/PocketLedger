import { expect, it } from 'vitest';
import { checkBill } from '../src/domain/receiptBill';
import { receiptDraft } from '../src/domain/receiptScan';

function scan(text: string) {
  return checkBill(text, receiptDraft(text).amount);
}

it('checks quantity, subtotal, GST and discount in integer hundredths', () => {
  const bill = scan('Shop\nTea 3 x ₹0.10 ₹0.30\nSubtotal 0.30\nDiscount -0.05\nCGST 5% 0.01\nSGST 5% 0.01\nGrand Total INR 0.27');
  expect(bill.rows[0]).toMatchObject({ name: 'Tea', unit: 10, quantity: 3, amount: 30 });
  expect(bill.calculated).toBe(27);
  expect(bill.warnings).toEqual([]);
});

it('flags inconsistent quantities and subtotals even if the total agrees', () => {
  const bill = scan('Shop\nTea 2 @ 1.50 4.00\nSubtotal 3.00\nTotal 4.00');
  expect(bill.warnings).toHaveLength(2);
});

it('keeps repeated items and excludes payment and change', () => {
  const bill = scan('Shop\nMilk $2.00\nMilk $2.00\nTotal Tax $0.20\nTotal $4.20\nCash $5.00\nChange $0.80');
  expect(bill.itemCount).toBe(2);
  expect(bill.warnings).toEqual([]);
});

it('flags dropped lines and missing totals', () => {
  expect(scan('Shop\nTea 1.00\nTotal 4.50').warnings.join()).toContain('3.50');
  expect(scan('Shop\nTea 1.00').warnings.join()).toContain('No comparable');
  expect(scan('Shop\nTotal 4.00').warnings.join()).toContain('No item');
});

it('does not treat a unit price as the extended amount', () => {
  const bill = scan('Shop\nTea 2 x 3.00\nTotal 6.00');
  expect(bill.itemCount).toBe(0);
  expect(bill.warnings.join()).toContain('missing line total');
});

it('counts delivery fees in a printed subtotal and excludes a garbled tender line', () => {
  const text = ['Lunch 12.00', 'Drink 3.00', '1 Delivery Charge 2.00',
    '1 CO Retail Delivery Fee 0.25', 'Sub Total 17.25', 'Tax 1 1.10',
    'Total 18.35', 'Amount Tendemed 18.35', 'Balance Due 0.00'].join('\n');
  expect(checkBill(text, '18.35')).toMatchObject({itemCount:2, calculated:1835, warnings:[]});
  expect(checkBill(text.replace('Drink 3.00','Drink 4.00'), '18.35').totalMismatch).toBe(true);
});

it('uses a unique summary to separate a single quantity from product size', () => {
  const items = '112" Pie $7.00\n1 2-Liter Soda $3.00\nTotal $10.00';
  const summary = 'SUMMARY\n1-12" Pie\n1-2-Liter Soda\nTOTAL ITEMS: 2\n';
  const bill = checkBill(summary + items, '10.00');
  expect(bill.rows.map(row => row.name)).toEqual(['12" Pie', '2-Liter Soda']);
  expect(bill.calculated).toBe(1000);
  expect(checkBill(items,'10.00').rows[0]?.name).toBe('112" Pie');
  expect(checkBill(summary.replace('SUMMARY', 'SUMMARY\n1-12" Pie') + items,'10.00').rows[0]?.name).toBe('112" Pie');
});

it('handles divider lines around summaries and punctuation on delivery charges', () => {
  const bill = checkBill("---- SUMMARY ----\n1-2-Liter Soda\nTOTAL ITEMS: 1\n1 2-Liter Soda $4.00\n1 Delivery' Charge $1.75\nTotal $5.75", '5.75');
  expect(bill.rows).toMatchObject([{name:'2-Liter Soda',kind:'item'},{amount:175,kind:'fee'}]);
  expect(bill.warnings).toEqual([]);
});
