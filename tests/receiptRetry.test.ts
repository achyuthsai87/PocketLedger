import { expect, it } from 'vitest';
import { needsPriceRetry, priceCorrection } from '../src/domain/receiptRetry';

const first = 'Market\nRice 12.00\nTea 3.5%\nMilk 2.00\nTOTAL 17.50';
const retry = first.replace('Tea 3.5%', 'Tes 3.50');

it('uses only the observed price and retains the original product name', () => {
  expect(needsPriceRetry(first)).toBe(true);
  expect(needsPriceRetry(retry)).toBe(false);
  expect(priceCorrection(first, retry)?.corrected).toBe(first.replace('%', '0'));
});

it('rejects different totals, wrong products, gaps and unbalanced prices', () => {
  for (const other of [retry.replace('17.50', '17.51'), retry.replace('Tes', 'Jam'),
    retry.replace('Milk 2.00\n', ''), retry.replace('3.50', '3.51')]) {
    expect(priceCorrection(first, other)).toBeUndefined();
  }
});
