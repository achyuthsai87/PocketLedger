import { uncertainPrices } from '../src/domain/receiptConfidence';
import { expect, it } from 'vitest';
import { paddleReading } from '../src/features/transactions/paddleReceipt';
import { receiptDraft } from '../src/domain/receiptScan';

const box = (text: string, x: number, y: number, score = .95) => ({
  text, score, poly: [[x,y],[x+80,y],[x+80,y+12],[x,y+12]],
});
it('joins separate detected labels and prices in reading order', () => {
  const result = paddleReading([box('$36.02',200,60),box('Domino’s Pizza',10,10),box('Total',10,60),box('Balance Due',10,90),box('$0.00',200,90)]);
  expect(result.text).toBe('Domino’s Pizza\nTotal $36.02\nBalance Due $0.00');
  expect(receiptDraft(result.text).amount).toBe('36.02');
});
it('does not invent text when recognition is empty', () => {
  expect(paddleReading([])).toEqual({text:'',tsv:'',confidence:0});
});

it('aligns separated prices using local angles as the paper bends', () => {
  const tilted = (text: string, x: number, y: number, slope: number) => ({
    ...box(text, x, y),
    poly: box(text, x, y).poly.map(([u,v]) => [u!, v! + u! * slope]),
  });
  const {text} = paddleReading([
    tilted('#123 Market',0,0,.1), tilted('Shop',200,0,.1),
    tilted('Sub Total',0,80,-.1), tilted('$10.00',200,80,-.1),
    tilted('Tax',0,100,-.1), tilted('$1.50',200,100,-.1),
    tilted('Total',0,120,-.1), tilted('$11.50',200,120,-.1),
  ]);
  expect(text).toBe('#123 Market Shop\nSub Total $10.00\nTax $1.50\nTotal $11.50');
  expect(receiptDraft(text)).toMatchObject({merchant:'Market Shop',amount:'11.50'});
});

it('removes a trailing phone number from a scanned store header', () => {
  expect(receiptDraft("#123 Corner Cafe (555) 555-0100\nTotal 4.50").merchant).toBe('Corner Cafe');
});

it('selects uncertain price lines and drops them after editing', () => {
  const scores = [{text:'Roll 2.00',score:70},{text:'Total 2.00',score:95}];
  const text = 'Cafe\nRoll 2.00\nTotal 2.00';
  expect(uncertainPrices(text,scores)).toEqual([{line:'Roll 2.00',number:2,start:5,end:14}]);
  expect(uncertainPrices(text.replace('Roll','Bun'),scores)).toEqual([]);
});

it('pairs shifted fee, tax and payment columns without reusing a price', () => {
  const result = paddleReading([
    box('Delivery Charge', 10, 10), box('Retail Delivery Fee', 10, 23),
    box('$3.00', 200, 22), box('$0.20', 200, 35),
    box('Subtotal', 10, 49), box('Tax', 10, 62), box('Total', 10, 86),
    box('$13.20', 195, 60), box('$1.15', 200, 73, .63), box('$14.35', 195, 95),
    box('PAYMENTS', 85, 120),
    box('Amount Tendered', 10, 152), box('Balance Due', 10, 165),
    box('$14.35', 200, 140), box('$0.00', 200, 153),
  ]);
  expect(result.text.split('\n')).toEqual([
    'Delivery Charge $3.00', 'Retail Delivery Fee $0.20', 'Subtotal $13.20',
    'Tax $1.15', 'Total $14.35', 'PAYMENTS', 'Amount Tendered $14.35', 'Balance Due $0.00',
  ]);
  expect(result.tsv).toContain('4\t2\t0\t0\t0\t0\t63\t$1.15');
});

it('keeps incomplete columns and separate sections independent', () => {
  expect(paddleReading([
    box('Subtotal', 5, 12), box('Tax', 5, 26), box('$2.00', 200, 26),
    box('PAYMENTS', 80, 44), box('$16.00', 200, 59),
  ]).text).toBe('Subtotal\nTax $2.00\nPAYMENTS\n$16.00');
});
