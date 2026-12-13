import { useId } from 'react';
import { currencyExponent } from '@/domain/money';

interface Props {
  label: string;
  value: string;
  onChange: (v: string) => void;
  currency: string;
  error?: string;
  hint?: string;
  big?: boolean;
  autoFocus?: boolean;
  id?: string;
  placeholder?: string;
}

function symbolFor(currency: string): string {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).formatToParts(0).find((p) => p.type === 'currency')?.value ?? currency;
  } catch {
    return currency;
  }
}

/** Decimal keypad input; the exact value is parsed into minor units by the form on save. */
export function MoneyField({ label, value, onChange, currency, error, hint, big, autoFocus, id, placeholder }: Props) {
  const auto = useId();
  const fid = id ?? auto;
  const exp = currencyExponent(currency);
  const ph = placeholder ?? (exp ? `0.${'0'.repeat(exp)}` : '0');
  return (
    <div className="flex flex-col">
      <label htmlFor={fid} className={big ? 'sr-only' : 'label'}>{label}</label>
      <div className={big ? 'flex items-baseline justify-center gap-1 py-3' : 'relative'}>
        <span aria-hidden className={big ? 'text-3xl font-semibold text-ink2' : 'pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink2'}>{symbolFor(currency)}</span>
        <input
          id={fid}
          inputMode={exp ? 'decimal' : 'numeric'}
          autoComplete="off"
          enterKeyHint="done"
          value={value}
          placeholder={ph}
          aria-invalid={!!error}
          aria-describedby={error || hint ? `${fid}-msg` : undefined}
          data-autofocus={autoFocus ? '' : undefined}
          onChange={(e) => onChange(e.target.value)}
          className={big
            ? 'tnum w-[7ch] max-w-[70%] bg-transparent text-[44px] font-bold tracking-tight outline-none placeholder:text-ink2/40'
            : 'input tnum pl-8'}
          style={big ? { width: `${Math.max(4, (value || ph).length + 1)}ch` } : undefined}
        />
      </div>
      {big && <span className="sr-only">{label}</span>}
      {(error || hint) && <p id={`${fid}-msg`} role={error ? 'alert' : undefined} className={`mt-1 text-[13px] ${error ? 'text-bad' : 'muted'} ${big ? 'text-center' : ''}`}>{error ?? hint}</p>}
    </div>
  );
}
