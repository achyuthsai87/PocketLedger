import { currencyExponent } from '@/domain/money';

/**
 * A large amount with the cents drawn smaller and softer, as on the plum cards. The currency symbol never
 * shrinks. Splits only on the currency's own decimal places, so whole-unit currencies are left alone.
 */
export function HeroAmount({ text, currency, className = '' }: { text: string; currency: string; className?: string }) {
  const places = currencyExponent(currency);
  const match = places > 0 ? new RegExp(`^(.*?)([.,]\\d{${places}})(\\D*)$`).exec(text) : null;
  return (
    <p className={`hero-amount ${className}`}>
      {match ? <>{match[1]}<span className="cents">{match[2]}</span>{match[3]}</> : text}
    </p>
  );
}
