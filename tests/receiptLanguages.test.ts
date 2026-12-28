import { expect, it } from 'vitest';
import { receiptDraft } from '../src/domain/receiptScan';
import { checkBill } from '../src/domain/receiptBill';

it.each([
  ['MERCADO\nCafé 10,00\nPan 22,00\nDescuento 2,00\nTotal a pagar 30,00\nEfectivo 40,00\nCambio 10,00', 'MERCADO'],
  ['भारत बाजार\nचाय १०.००\nदूध २०.००\nकुल राशि ३०.००', 'भारत बाजार'],
])('checks multilingual item prices and totals for %s', (text, merchant) => {
  const draft = receiptDraft(text);
  expect(draft).toMatchObject({ merchant, amount: '30.00' });
  const bill = checkBill(text, draft.amount);
  expect(bill.itemCount).toBe(2);
  expect(bill.warnings).toEqual([]);
});