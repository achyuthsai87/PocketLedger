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
