import { groupKeys } from '@/components/groupKeys';
import { useAmountFit } from '@/components/useAmountFit';
import { useEffect, type ReactNode } from 'react';
import './keypad.css';
import { appendKey, calculateAmount } from '@/domain/amountCalculator';
import { Paperclip, Check } from 'lucide-react';
import { currencyExponent } from '@/domain/money';
import { Sheet } from '@/components/ui';

type Props = {
  returning?: boolean;
  list?: ReactNode;
  line?: { done: () => void; fields: ReactNode; blank: boolean };
  first?: boolean;
  title: string;
  mode: string;
  currency: string;
  locale: string;
  amount: string;
  expression: string;
  setAmount: (value: string, expression: string) => void;
  types: ReactNode;
  children: ReactNode;
  chips: ReactNode;
  error?: string;
  busy: boolean;
  dirty: boolean;
  cancel: () => void;
  details: (target?: string) => void;
  action: string;
  save: () => void;
  attachment: string;
  attach: (file: File) => void;
  summary: string;
};

export function EntryPad(p: Props) {
  const digits = currencyExponent(p.currency);
  const expr = p.expression || p.amount.replace(',', '.');
  const math = /[+−×÷]/.test(expr);
  const incomplete = /[+−×÷]$/.test(expr);
  const result = calculateAmount(incomplete ? expr.slice(0, -1) : expr, p.currency, true);
  const value = math ? (result.value ?? '') : expr;
  const fraction = value.split('.')[1];
  const point =
    new Intl.NumberFormat(p.locale).formatToParts(1.1).find((t) => t.type === 'decimal')?.value ?? '.';
  const format = new Intl.NumberFormat(p.locale, {
    style: 'currency',
    currency: p.currency,
    minimumFractionDigits: fraction?.length ?? 0,
    maximumFractionDigits: Math.max(digits, fraction?.length ?? 0),
  });
  const display = format.format(Number(value));
  const shown = result.error
    ? 'Error'
    : fraction === ''
      ? display.replace(/(\p{N})(\P{N}*)$/u, '$1' + point + '$2')
      : display;
  // Ease down from the fifth whole digit, then fit the full localized text.
  const wholeDigits = value.split('.')[0]!.replace('-', '').length;
  const preferredSize = Math.max(36, 64 - 4 * Math.max(0, wholeDigits - 4));
  const amountRef = useAmountFit<HTMLOutputElement>(shown);
  const invalid = incomplete || !!result.error || Number(value) <= 0;
  const keys: Record<string, string> = { Backspace: 'delete', ',': '.', '-': '−', '*': '×', '/': '÷' };
  function press(input: string) {
    if (p.busy || p.list || (p.line && /[+*/=−÷×-]/.test(input))) return;
    const key = keys[input] ?? input;
    if (key === '=' && invalid) return;
    const next =
      key === '='
        ? value.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')
        : appendKey(expr, key, digits, false);
    if (next === expr) return;
    const mathNext = /[+−×÷]/.test(next);
    const amount = mathNext ? (calculateAmount(next, p.currency).value ?? '') : next;
    p.setAmount(point === ',' ? amount.replace('.', ',') : amount, mathNext ? next : '');
  }
  useEffect(() => {
    function type(e: KeyboardEvent) {
      if (
        e.ctrlKey ||
        e.altKey ||
        e.metaKey ||
        !(e.target instanceof HTMLElement) ||
        !e.target.closest('[role=dialog]:has(.ledger-pad)') ||
        e.target.closest('input,textarea,select') ||
        !/^(?:[0-9.,+*/=-]|Backspace)$/.test(e.key)
      )
        return;
      e.preventDefault();
      press(e.key);
    }
    document.addEventListener('keydown', type);
    return () => document.removeEventListener('keydown', type);
  });
  return (
    <Sheet open returning={p.returning} title={p.title} entry="form" dirty={p.dirty || math} busy={p.busy} onClose={p.cancel}>
      {(close) => (
        <main
          className="ledger-pad"
          data-mode={p.mode}
          data-items={p.list ? 'list' : p.line ? 'edit' : undefined}
        >
          <section className="top">
            <div className="bar">
              <button type="button" aria-label="Cancel" onClick={close}>
                ✕
              </button>
              {p.types}
              {p.line ? (
                <button
                  type="button"
                  disabled={!!p.error || (!p.line.blank && invalid)}
                  onClick={p.line.done}
                >
                  Done
                </button>
              ) : (
                <button type="button" aria-label="Details" onClick={() => p.details()}>
                  ⋯
                </button>
              )}
            </div>
            <div className="mid">
              <div className="expr" dir="ltr">
                {math ? expr.replaceAll('.', point) : ''}
              </div>
              <div
                className="pad-amount"
                style={{ fontSize: Math.min(preferredSize, p.line ? 52 : p.list ? 46 : 64) }}
              >
                <output key={shown} ref={amountRef} aria-label="Amount">
                  {shown}
                </output>
              </div>
              {p.children}
              {p.summary && (
                <button
                  type="button"
                  className="text-xs"
                  onClick={() => p.details(p.attachment ? '.entry-scanner' : undefined)}
                >
                  {p.summary}
                </button>
              )}
            </div>
            <div className="chips">{p.chips}</div>
          </section>
          {math && !result.error && !incomplete && Number(value) <= 0 && (
            <p role="status" className="text-center text-sm">
              Enter a total above zero to save.
            </p>
          )}
          {(result.error || p.error) && (
            <p role="alert" className="px-4 pt-2 text-center text-sm text-bad">
              {result.error || p.error}
            </p>
          )}
          {p.list || (
            <>
              {p.line ? (
                p.line.fields
              ) : (
                <div className="ops">
                  {[
                    ['+', 'Add'],
                    ['−', 'Subtract'],
                    ['×', 'Multiply'],
                    ['÷', 'Divide'],
                    ['=', 'Equals'],
                  ].map(([key, label]) => (
                    <button
                      type="button"
                      key={key}
                      aria-label={label}
                      disabled={p.busy || !expr || (key === '=' && (!math || invalid))}
                      onClick={() => press(key!)}
                    >
                      {key}
                    </button>
                  ))}
                </div>
              )}
              <div className="pad" role="group" aria-label="Keypad">
                {['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'Backspace'].map((key) => (
                  <button
                    type="button"
                    key={key}
                    disabled={p.busy || (!digits && key === '.') || (key === 'Backspace' && !expr)}
                    aria-label={key === 'Backspace' ? 'Delete' : undefined}
                    onClick={() => press(key)}
                  >
                    {key === 'Backspace' ? '⌫' : key === '.' ? point : key}
                  </button>
                ))}
              </div>
            </>
          )}
          <div className="act">
            {!p.line && (
              <label className="clip">
                {p.attachment ? <Check aria-hidden /> : <Paperclip aria-hidden />}
                <input
                  type="file"
                  accept="image/*,application/pdf"
                  disabled={p.busy}
                  aria-label={
                    p.attachment ? 'Attached: ' + p.attachment + '. Change attachment' : 'Add attachment'
                  }
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) p.attach(file);
                  }}
                />
              </label>
            )}
            <button
              type="button"
              disabled={p.busy || (!!p.line && !!p.error) || (!p.first && invalid)}
              onClick={p.save}
            >
              {p.busy ? 'Saving…' : p.action}
            </button>
          </div>
        </main>
      )}
    </Sheet>
  );
}

export function PadSegment<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: ReactNode }[];
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <nav className="seg" role="radiogroup" onKeyDown={groupKeys} aria-label={label}>
      {options.map((o, index) => (
        <button
          key={o.value}
          type="button"
          role="radio" tabIndex={o.value === value || (index === 0 && !options.some(option => option.value === value)) ? 0 : -1}
          className={value === o.value ? 'on' : ''}
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </nav>
  );
}
