import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { HeroAmount } from '@/components/HeroAmount';

describe('HeroAmount', () => {
  it('draws everyday amounts at full size, with the cents apart', () => {
    const { container } = render(<HeroAmount text="$8,673.00" currency="USD" />);
    const p = container.querySelector('p')!;
    expect(p.style.getPropertyValue('--fit')).toBe('');
    expect(p.querySelector('.cents')?.textContent).toBe('.00');
    expect(p.textContent).toBe('$8,673.00');
  });

  it('shrinks a very long amount to fit instead of cutting it off', () => {
    const { container } = render(<HeroAmount text="$1,234,576,563.12" currency="USD" />);
    const p = container.querySelector('p')!;
    const fit = Number(p.style.getPropertyValue('--fit'));
    expect(fit).toBeGreaterThan(0.5);
    expect(fit).toBeLessThan(1);
    expect(p.textContent).toBe('$1,234,576,563.12'); // every digit is still there
  });
});
