import { useAmountFit } from './useAmountFit';
import { createContext, useSyncExternalStore, useContext, useEffect, useState, type ComponentProps } from 'react';
import { Delete } from 'lucide-react';
import { appendKey, calculateAmount } from '@/domain/amountCalculator';
import { currencyExponent, parseMoneyInput, toInputString } from '@/domain/money';
import { Sheet } from './ui';

export const KeypadPreference = createContext(false);

const pref = 'pl-amount-keypad';
function subscribe(refresh: () => void) {
  window.addEventListener(pref,refresh);
  return () => window.removeEventListener(pref,refresh);
}
export function useKeypadPreference() {
  return useSyncExternalStore(subscribe, () => {
    try { return localStorage.getItem(pref) !== 'system'; }
    catch { return true; }
  });
}
export function setKeypadPreference(enabled: boolean) {
  localStorage.setItem(pref, enabled ? 'calculator' : 'system');
  window.dispatchEvent(new Event(pref));
}

type InputProps = Omit<ComponentProps<'input'>, 'value'> & {
  value: string;
  currency: string;
  symbol?: string;
  signed?: boolean;
  commit: (amount: string) => void;
  guided?: { cancel: () => void };
};

export function AmountInput({ currency, symbol, signed = false, value, commit, guided, ...input }: InputProps) {
  const enabled = useContext(KeypadPreference);
  const [open, setOpen] = useState(false);
  const [start] = useState(enabled && !!guided);
  // Mount after the parent sheet has registered its focus trap.
  useEffect(() => {
    if (!start) return;
    const frame = requestAnimationFrame(() => setOpen(true));
    return () => cancelAnimationFrame(frame);
  }, [start]);
  return <>
    <input {...input} data-money-input value={value} inputMode={enabled ? 'none' : input.inputMode}
      aria-haspopup={enabled ? 'dialog' : undefined}
      onClick={() => { if (enabled) setOpen(true); }}
      onKeyDown={e => {
        if (!enabled) return input.onKeyDown?.(e);
        if (e.key === 'Enter') { e.preventDefault(); setOpen(true); }
      }}
    />
    {open && <AmountPad currency={currency} symbol={symbol ?? currency} signed={signed} initial={value}
      close={() => { guided?.cancel(); setOpen(false); }} commit={amount => { commit(amount); setOpen(false); }} />}
  </>;
}

const keys = ['1','2','3','÷','4','5','6','×','7','8','9','−','.','0','delete','+'];
const aliases: Record<string,string> = { '*':'×', '/':'÷', '-':'−', ',':'.', Backspace:'delete', Delete:'clear' };

function AmountPad({ currency, symbol, signed, initial, close, commit }: {
  currency: string; symbol: string; signed: boolean; initial: string;
  close: () => void; commit: (amount: string) => void;
}) {
  const places = currencyExponent(currency);
  const [expression, setExpression] = useState(() => {
    if (!initial) return '';
    const negative = signed && /^[-−]/.test(initial);
    const parsed = parseMoneyInput(negative ? initial.slice(1) : initial,currency);
    return parsed.ok ? (negative ? '−' : '') + toInputString(parsed.minor,currency) : initial;
  });
  const [fresh, setFresh] = useState(!!initial);
  const result = calculateAmount(expression,currency,signed);
  const calculating = /[+−×÷]/.test(expression.slice(1));
  const preview = symbol + (calculating ? result.value ?? '…' : expression || '0');
  const previewRef = useAmountFit<HTMLSpanElement>(preview);
  function press(key: string) {
    const replace = fresh && /^[0-9.]$/.test(key);
    setFresh(false);
    setExpression(previous => appendKey(replace ? '' : previous,key,places,signed));
  }
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      const key = aliases[e.key] ?? e.key;
      if (keys.includes(key) || key === 'clear') {
        e.preventDefault();
        press(key);
      } else if (key === '=' || (key === 'Enter' && !(e.target instanceof HTMLButtonElement))) {
        e.preventDefault();
        if (result.value !== undefined) commit(result.value);
      }
    };
    document.addEventListener('keydown',handle);
    return () => document.removeEventListener('keydown',handle);
  });

  return <Sheet open title="Enter Amount" onClose={close}
    footer={<button type="button" className="btn btn-primary w-full min-h-12" disabled={result.value === undefined}
      onClick={() => { if (result.value !== undefined) commit(result.value); }}>Set Amount</button>}>
    <div className="flex items-center gap-2 border-t border-line py-3">
      <button type="button" className="min-h-11 text-sm font-semibold text-accent" onClick={() => press('clear')}>Clear</button>
      <div aria-live="polite" className="tnum min-w-0 flex-1 text-right">
        {calculating && <div className="muted break-all text-sm">{expression}</div>}
        <div className="flex min-h-11 items-center justify-end">
          <span ref={previewRef} className="w-max shrink-0 whitespace-nowrap text-[clamp(24px,8vw,36px)] font-bold tracking-tight">{preview}</span>
        </div>
        {result.error && <p className="text-sm text-bad">{result.error}</p>}
      </div>
    </div>
    <div className="grid grid-cols-4 overflow-hidden rounded-2xl bg-card">
      {keys.map(key => <button key={key} type="button" aria-label={key === 'delete' ? 'Backspace' : key}
        disabled={key === '.' && !places} onClick={() => press(key)}
        className="grid h-[clamp(44px,7.4dvh,68px)] touch-manipulation place-items-center text-[24px] font-medium active:bg-chip disabled:opacity-25">
        {key === 'delete' ? <Delete aria-hidden className="size-6" /> : key}
      </button>)}
    </div>
  </Sheet>;
}
