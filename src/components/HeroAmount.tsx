import { currencyExponent } from '@/domain/money';

/** Roughly how wide a bold amount is, in ems: digits and letters are wide, separators and spaces narrow. */
const ems = (text: string) => [...text].reduce((n, c) => n + (/[.,\s'’]/.test(c) ? 0.3 : 0.64), 0);
/** The largest size, up to `max`, at which an amount fits its box on one line. The box needs the class `fit-box`. */
export const fitSize = (text: string, max: string) => `min(${max}, calc(100cqi / ${ems(text).toFixed(2)}))`;

function splitAmount(text: string, currency: string) {
  const places = currencyExponent(currency);
  return places > 0 ? new RegExp(`^(.*?)([.,]\\d{${places}})(\\D*)$`).exec(text) : null;
}

export function AmountText({ text, currency }: { text: string; currency: string }) {
  const parts = splitAmount(text, currency);
  return parts ? <>{parts[1]}<span className="amount-fraction">{parts[2]}</span>{parts[3]}</> : text;
}

/**
 * A large amount with the cents drawn smaller and softer, as on the plum cards. The currency symbol never
 * shrinks. Splits only on the currency's own decimal places, so whole-unit currencies are left alone.
 * An amount too long for its card is drawn smaller, never cut off.
 */
export function HeroAmount({ text, currency, className = '' }: { text: string; currency: string; className?: string }) {
  const match = splitAmount(text, currency);
  // The cents are drawn at up to two thirds of the size.
  const width = match ? ems(match[1]! + match[3]!) + ems(match[2]!) * 0.66 : ems(text);
  return (
    <div className="fit-box">
      <p className={`hero-amount ${className}`} style={{ '--ems': width.toFixed(2) } as React.CSSProperties}>
        {match ? <>{match[1]}<span className="cents">{match[2]}</span>{match[3]}</> : text}
      </p>
    </div>
  );
}
