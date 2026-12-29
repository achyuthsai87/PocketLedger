import { expect, it } from 'vitest';
import { receiptDraft } from '../src/domain/receiptScan';
import { checkBill } from '../src/domain/receiptBill';

it('isolates checkout rows from a second document and preserves repeated purchases', () => {
  const text = [
    'BACKGROUND LABEL', 'DOB 2000-01-01', 'RX PHARMACY NP 9.99 Q', 'RX PHARMACY NP 7.71 Q',
    'TAX 0.00', '**** BALANCE 17.70', 'CASH 20.00', 'CHANGE 2.30',
    'NUMBER OF ITEMS SOLD = 2', '12/10/26 07:58pm 123', 'www.kingsoopers.com',
    'PRICE: $7.71', 'Savings estimate $55.00',
  ].join('\n');
  expect(receiptDraft(text)).toEqual({merchant:'King Soopers', date:'2026-12-10', amount:'17.70'});
  expect(checkBill(text,'17.70')).toMatchObject({itemCount:2, calculated:1770, warnings:[],
    rows:[{name:'Pharmacy', amount:999},{name:'Pharmacy', amount:771},{kind:'tax', amount:0}]});
});

it('requires cash evidence and preserves explicit totals', () => {
  const payment = 'Balance 17.70\nCash 20.00\nChange 2.30';
  expect(receiptDraft(payment).amount).toBe('17.70');
  expect(receiptDraft('Balance 17.70').amount).toBe('');
  expect(receiptDraft(payment.replace('2.30','2.80')).amount).toBe('');
  expect(receiptDraft('Balance due 17.70\nCash 20.00\nChange 2.30').amount).toBe('');
  expect(receiptDraft('Total 22.00\n'+payment).amount).toBe('22.00');
  expect(receiptDraft('Total ??.00\n'+payment).amount).toBe('');
});

it('keeps mixed store purchases and does not invent a merchant from a pharmacy item', () => {
  const text = 'Bread 1.25\nRX PHARMACY NP 4.00 Q\nBALANCE 5.25\nCASH 6.00\nCHANGE 0.75';
  expect(checkBill(text, '5.25')).toMatchObject({itemCount:2, calculated:525, warnings:[]});
  expect(receiptDraft(text.slice(text.indexOf('RX'))).merchant).toBe('');
  expect(receiptDraft('Local Pharmacy\nVitamin 2.00\nTotal 2.00').merchant).toBe('Local Pharmacy');
});
