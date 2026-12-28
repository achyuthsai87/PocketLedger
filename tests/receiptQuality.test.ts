import { expect, it } from 'vitest';
import { checkBill } from '../src/domain/receiptBill';
import { softFocus } from '../src/domain/receiptFocus';
import { joinReceipt } from '../src/domain/receiptScan';

it('distinguishes gradual edges from crisp edges and ignores blank frames', () => {
  function frame(edge: (x: number) => number) {
    const data = new Uint8ClampedArray(128 * 128 * 4);
    for (let i = 0; i < data.length; i++) data[i] = edge(Math.floor(i / 4) % 32);
    return softFocus(data, 128, 128);
  }
  expect(frame(x => Math.abs(x - 16) * 15)).toBe(true);
  expect(frame(x => x < 16 ? 255 : 0)).toBe(false);
  expect(frame(() => 255)).toBe(false);
});

const first = 'Market\nCoffee 5.00\nRice 3.00\nTea 2.00';
it('flags a one-letter overlap substitution and keeps the first spelling', () => {
  const result = joinReceipt([first, 'Coffee 5.00\nRice 3.00\nTea 2.00\nSugar 1.00'.replace('Coffee', 'Coftee')]);
  expect(result.text).toBe(first + '\nSugar 1.00');
  expect(result.warnings.join()).toContain('spelling');
});

it('never relaxes price or quantity matching or relies on a single anchor', () => {
  for (const next of ['Coffee 6.00\nRice 3.00\nTea 2.00', 'Coffee 2 5.00\nRice 3.00\nTea 2.00',
    'Rice 3.00\nTee 2.00']) {
    expect(joinReceipt([first, next]).text).toBe(first + '\n' + next);
  }
});

it('checks weighted groceries, quantity-first rows and fees separately', () => {
  const result = checkBill('Apples 0.750 kg @ 3.50 2.63\n2 x Bread @ 1.20 2.40\nDelivery fee 1.00\nTotal 6.03', '6.03');
  expect(result.warnings).toEqual([]);
  expect(result.itemCount).toBe(2);
  expect(result.rows[0]).toMatchObject({ name: 'Apples', quantity: 0.75, measure: 'kg', unit: 350 });
  expect(result.rows[1]).toMatchObject({ name: 'Bread', quantity: 2, unit: 120 });
  expect(result.rows[2]?.kind).toBe('fee');
  expect(checkBill('Rice 2 kg x 3.00 4.00', '4.00').warnings.join()).toContain('weight');
});
