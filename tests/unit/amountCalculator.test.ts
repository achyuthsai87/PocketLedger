import { expect, it } from 'vitest';
import { calculateAmount, appendKey } from '@/domain/amountCalculator';

it.each([
  ['0.1+0.2','USD','0.30'], ['1÷3×3','USD','1.00'], ['20−3×4+1','INR','9.00'],
  ['1÷8','USD','0.13'], ['5÷2','JPY','3'], ['1÷8','KWD','0.125'],
  ['3.4×0.25','USD','0.85'], ['12÷2÷3','USD','2.00'], ['9999999999999.99','USD','9999999999999.99'],
])('evaluates %s in %s', (text, currency, expected) => {
  expect(calculateAmount(text,currency)).toEqual({ value:expected });
});

it('prevents invalid, negative and unsafe results and supports signed changes', () => {
  for (const invalid of ['1÷0','1÷','9−10','1..3','99999999999999×2']) {
    expect(calculateAmount(invalid,'USD').error).toBeTruthy();
  }
  expect(calculateAmount('−2×5','USD',true).value).toBe('-10.00');
});

it('edits operators and restricts decimal entry by currency', () => {
  expect(appendKey('2+', '×', 2,false)).toBe('2×');
  expect(appendKey('2+', '.', 2,false)).toBe('2+0.');
  expect(appendKey('1.25', '9', 2,false)).toBe('1.25');
  expect(appendKey('3', '.', 0,false)).toBe('3');
  expect(appendKey('3.14', 'delete', 2,false)).toBe('3.1');
});
