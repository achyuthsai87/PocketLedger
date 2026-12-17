import type { CSSProperties } from 'react';
import { currencyExponent } from '@/domain/money';

/** Characters of the whole part that fit the narrowest card at full size; longer amounts are drawn smaller, never cut off. */
const FITS = 8;

/**
 * A large amount with the cents drawn smaller and softer, as on the plum cards. The currency symbol never
 * shrinks. Splits only on the currency's own decimal places, so whole-unit currencies are left alone.
 */
export function HeroAmount({ text, currency, className = '' }: { text: string; currency: string; className?: string }) {
  const places = currencyExponent(currency);
  const match = places > 0 ? new RegExp(`^(.*?)([.,]\\d{${places}})(\\D*)$`).exec(text) : null;
  const whole = (match ? match[1]! + match[3]! : text).length;
  // The cents are drawn at about half size, so they count for half.
  const length = whole + (match ? match[2]!.length / 2 : 0);
  const style = length > FITS + 1 ? ({ '--fit': (FITS + 1) / length } as CSSProperties) : undefined;
  return (
    <p className={`hero-amount ${className}`} style={style}>
      {match ? <>{match[1]}<span className="cents">{match[2]}</span>{match[3]}</> : text}
    </p>
  );
}
