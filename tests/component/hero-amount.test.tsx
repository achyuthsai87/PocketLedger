import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { AmountText, HeroAmount } from '@/components/HeroAmount';

describe('HeroAmount', () => {
  it('draws everyday amounts at full size, with the cents apart', () => {
    const { container } = render(<HeroAmount text="$8,673.00" currency="USD" />);
    const p = container.querySelector('p')!;
    expect(p.querySelector('.cents')?.textContent).toBe('.00');
    expect(p.textContent).toBe('$8,673.00');
  });

  it('shrinks a very long amount to fit instead of cutting it off', () => {
    const width = (text: string) => {
      const p = render(<HeroAmount text={text} currency="INR" />).container.querySelector('p')!;
      expect(p.textContent).toBe(text); // every digit is still there
      return Number(p.style.getPropertyValue('--ems'));
    };
    // The size is the card's width divided by this, so a longer amount is drawn smaller.
    expect(width('₹27,29,804.38')).toBeGreaterThan(width('₹8,673.00'));
    expect(width('₹2,29,19,928.14')).toBeGreaterThan(width('₹27,29,804.38'));
  });
});

it.each([
  ['USD', '−$1,024.50', '.50'],
  ['EUR', '1.024,50 €', ',50'],
  ['JPY', '¥1,024', null],
  ['USD', '••••', null],
])('keeps %s totals intact in the shared compact amount', (currency, text, fraction) => {
  const { container } = render(<AmountText currency={currency!} text={text!} />);
  expect(container.textContent).toBe(text);
  expect(container.querySelector('.amount-fraction')?.textContent ?? null).toBe(fraction);
});
