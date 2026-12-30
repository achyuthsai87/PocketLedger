import { useAmountFit } from './useAmountFit';
import { AmountInput, KeypadPreference } from './AmountInput';
import { useContext, useId, useRef, useState, type ChangeEvent } from 'react';
import { currencyExponent } from '@/domain/money';

interface Props {
  label: string;
  value: string;
  onChange: (v: string) => void;
  currency: string;
  error?: string;
  hint?: string;
  big?: boolean;
  autoCents?: boolean;
  signed?: boolean;
  autoFocus?: boolean;
  guided?: { cancel: () => void; next: (amount: string) => void };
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
export function MoneyField({ label, value, onChange, currency, error, hint, big, autoCents, signed, autoFocus, guided, id, placeholder }: Props) {
  const auto = useId();
  const fid = id ?? auto;
  const exp = currencyExponent(currency);
  const symbol = symbolFor(currency);
  // Many currencies have no sign of their own and show a code, like PEN, which needs more room.
  const long = symbol.length > 1;
  const ph = placeholder ?? (exp ? `0.${'0'.repeat(exp)}` : '0');
  const amountRef = useAmountFit<HTMLSpanElement>(symbol + (value || ph), !!big, true);
  const [automatic, setAutomatic] = useState(true);
  const keypad = useContext(KeypadPreference);
  const canChoose = !keypad && autoCents && exp === 2;
  const cents = autoCents && exp === 2 && automatic;
  const instruction = hint ?? (canChoose && !value ? (automatic ? '1250 → 12.50' : '1250 → 1,250.00') : undefined);
  const caption = big && canChoose;
  // Only shift digits that were typed into an empty field. Pasted, prefilled
  // and manually edited amounts keep their literal decimal representation.
  const typed = useRef({ digits: '', display: '' });
  function change(e: ChangeEvent<HTMLInputElement>) {
    const next = e.target.value;
    const event = e.nativeEvent as InputEvent;
    const previous = typed.current;
    const continuing = previous.display === value && !!previous.digits;
    typed.current = { digits: '', display: '' };
    if (cents && !event.isComposing && e.target.selectionStart === next.length) {
      let digits = '';
      if (event.inputType === 'insertText' && event.data && next === value + event.data && (continuing || !value)) {
        if (/^[0-9]+$/.test(event.data)) digits = (continuing ? previous.digits : '') + event.data;
        // An explicit decimal separator switches to ordinary entry, e.g. 12.34.
        if (continuing && /^[.,]$/.test(event.data)) return onChange(previous.digits + event.data);
      } else if (event.inputType === 'deleteContentBackward' && continuing && next === value.slice(0, -1)) {
        digits = previous.digits.slice(0, -1);
        if (!digits) return onChange('');
      } else if (event.inputType === 'insertText' && next === event.data && /^[0-9]+$/.test(next)) {
        digits = next;
      }
      if (digits) {
        const padded = digits.replace(/^0+(?=\d)/, '').padStart(3, '0');
        const display = padded.slice(0, -2) + '.' + padded.slice(-2);
        typed.current = { digits, display };
        return onChange(display);
      }
    }
    onChange(next);
  }

  const input = (
    <AmountInput currency={currency} signed={signed} symbol={symbol}
      guided={guided}
      onKeyDown={event => {
        if (guided && event.key === 'Enter' && !event.nativeEvent.isComposing) {
          event.preventDefault();
          guided.next(value);
        }
      }}
      commit={amount => {
        typed.current = { digits: '', display: '' };
        onChange(amount);
        guided?.next(amount);
      }}
      id={fid}
      inputMode={exp ? 'decimal' : 'numeric'}
      autoComplete="off"
      enterKeyHint="done"
      value={value}
      placeholder={ph}
      aria-invalid={!!error}
      aria-describedby={error || instruction ? `${fid}-msg` : undefined}
      data-autofocus={autoFocus ? '' : undefined}
      onChange={change}
      className={big
        ? 'tnum absolute inset-0 w-full min-w-0 bg-transparent font-bold leading-none tracking-tight caret-accent outline-none placeholder:text-ink2/40'
        : 'input tnum pl-8'}
      style={!big && long ? { paddingLeft: `calc(1.25rem + ${symbol.length * 0.75}em)` } : undefined}
    />
  );
  return (
    <div className="flex flex-col">
      <label htmlFor={fid} className={big ? 'sr-only' : 'label'}>{label}</label>
      <div className={big ? 'flex items-baseline justify-center pt-4 pb-2 ' + (long ? 'gap-2' : 'gap-0.5') : 'relative'}>
        <span aria-hidden data-money-sign className={big ? (long ? 'text-[24px]' : 'text-[46px]') + ' font-bold leading-none tracking-tight' : 'pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink2'}>{symbol}</span>
        {big ? (
          <span ref={amountRef} className="entry-amount-fit relative inline-block w-max shrink-0 text-[46px]">
            <span aria-hidden className="tnum invisible block whitespace-pre font-bold leading-none tracking-tight">{(value || ph) + ' '}</span>
            {input}
          </span>
        ) : input}
      </div>
      {big && <span className="sr-only">{label}</span>}
      <div className={caption ? 'grid min-h-11 place-items-center' : 'contents'}>
      {canChoose && !value && !error ? (
        <button type="button" className="muted min-h-11 self-center text-[13px]" aria-pressed={automatic}
          onClick={() => { setAutomatic(!automatic); document.getElementById(fid)?.focus(); }}>
          <span className="font-medium underline underline-offset-2">Auto decimal {automatic ? 'on' : 'off'}</span> · <span id={`${fid}-msg`}>{instruction}</span>
        </button>
      ) : caption && value && !error ? (
        <span className="muted text-[13px]">{currency}</span>
      ) : (error || instruction) && <p id={`${fid}-msg`} role={error ? 'alert' : undefined} className={`mt-1 text-[13px] ${error ? 'text-bad' : 'muted'} ${big ? 'text-center' : ''}`}>{error ?? instruction}</p>}
      </div>
    </div>
  );
}
