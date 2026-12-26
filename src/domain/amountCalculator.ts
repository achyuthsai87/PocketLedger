import { currencyExponent, toInputString } from './money';

const operation = /[+−×÷]/;
export const maxLength = 80;

export function appendKey(expression: string, key: string, places: number, signed: boolean) {
  if (key === 'clear') return '';
  if (key === 'delete') return expression.slice(0, -1);
  if (expression.length >= maxLength) return expression;
  if (operation.test(key)) {
    if (!expression || expression === '−') return signed && key === '−' ? '−' : expression;
    if (operation.test(expression.slice(-1))) return expression.slice(0, -1) + key;
    return expression.replace(/\.$/, '') + key;
  }
  const operand = expression.split(operation).at(-1) ?? '';
  if (key === '.') {
    if (!places || operand.includes('.')) return expression;
    return expression + (operand ? '.' : '0.');
  }
  if (!/^\d$/.test(key)) return expression;
  const fraction = operand.split('.')[1];
  if (fraction !== undefined && fraction.length >= places) return expression;
  return (operand === '0' ? expression.slice(0, -1) : expression) + key;
}

type Result = { value: string; error?: never } | { error: string; value?: never };

// Accumulate a sum of fractions. Keep products and quotients exact until the
// final rounding to the currency's smallest unit, including for 1 ÷ 3 × 3.
export function calculateAmount(expression: string, currency: string, signed = false): Result {
  if (!expression) return { value: '' };
  if (expression.length > maxLength + 1 || !/^−?\d+\.?\d*(?:[+−×÷]\d+\.?\d*)*$/.test(expression)) {
    return { error: 'Complete the calculation.' };
  }
  const scale = 10n ** BigInt(currencyExponent(currency));
  let sum = 0n, divisor = 1n, term = 0n, denominator = 1n;
  for (const [, op, number] of expression.matchAll(/([+−×÷]?)(\d+\.?\d*)/g)) {
    const [whole, fraction = ''] = number!.split('.');
    const n = BigInt(whole! + fraction);
    const d = 10n ** BigInt(fraction.length);
    if (op === '÷') {
      if (!n) return { error: 'Cannot divide by zero.' };
      term *= d;
      denominator *= n;
    } else if (op === '×') {
      term *= n;
      denominator *= d;
    } else {
      sum = sum * denominator + term * divisor;
      divisor *= denominator;
      term = op === '−' ? -n : n;
      denominator = d;
    }
  }
  const total = (sum * denominator + term * divisor) * scale;
  if (!signed && total < 0n) return { error: 'Enter a positive amount or zero.' };
  const base = divisor * denominator;
  const rounded = ((total < 0n ? -total : total) + base / 2n) / base;
  if (rounded >= 10n ** 15n) return { error: 'Amount is too large.' };
  return { value: (total < 0n && rounded ? '-' : '') + toInputString(Number(rounded), currency) };
}
