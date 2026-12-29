import { saleText } from '@/domain/receiptSale';
import { useState, type ReactNode } from 'react';
import { Check, Pencil, X, ChevronDown, Image } from 'lucide-react';
import { useUI } from '@/app/ui';
import { receiptDraft } from '@/domain/receiptScan';
import { fieldChecks, type LineScore } from '@/domain/receiptConfidence';
import { checkBill, displayAmount } from '@/domain/receiptBill';
import type { EntryFormInit } from './entryForm';

function printedTime(text: string) {
  const match = /\b([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?\s*(am|pm)?\b/i.exec(text);
  if (!match) return '';
  let hour = Number(match[1]);
  if (match[3]) {
    if (!hour || hour > 12) return '';
    hour = hour % 12 + (match[3].toLowerCase() === 'pm' ? 12 : 0);
  }
  return String(hour).padStart(2, '0') + ':' + match[2];
}

function minor(value: string) {
  if (!/^-?\d+(?:[.,]\d{1,2})?$/.test(value)) return NaN;
  const amount = Math.round(Number(value.replace(',', '.')) * 100);
  return Number.isSafeInteger(amount) ? amount : NaN;
}

export function ReceiptReview({ text, scores, warning, crop, retake, append, proceed, children }: {
  text: string; scores: LineScore[]; warning: string;
  crop: ReactNode; retake: () => void; append?: () => void; proceed: (fields: EntryFormInit) => void; children: ReactNode;
}) {
  const { closeSheet } = useUI();
  const [draft] = useState(() => receiptDraft(text));
  const [bill] = useState(() => checkBill(text, draft.amount));
  const [checks] = useState(() => fieldChecks(text, scores, !!bill.warnings.length, draft));
  const [merchant, setMerchant] = useState(draft.merchant);
  const [date, setDate] = useState<string>(draft.date ?? '');
  const [originalTime] = useState(() => printedTime(saleText(text)));
  const [time, setTime] = useState(originalTime);
  const [amount, setAmount] = useState(draft.amount.replaceAll(',', ''));
  const [rows, setRows] = useState(() => bill.rows.map(row => ({
    kind: row.kind, price: displayAmount(row.amount),
    check: !scores.some(line => line.score >= 80 && line.text.includes(row.name) &&
      line.text.endsWith(displayAmount(Math.abs(row.amount)))),
    label: row.quantity ? row.quantity + (row.measure ?? '') + ' × ' + row.name : row.name,
  })));
  const [editing, edit] = useState('');
  const symbol = text.match(/[₹$€£]/)?.[0] ?? '';
  const total = minor(amount);
  const valid = (!amount || total > 0) && rows.every(row => row.label.trim() && Number.isFinite(minor(row.price)));
  const sum = rows.reduce((n, row) => n + minor(row.price), 0);
  const cautions = bill.warnings.filter(w => !/^(Difference of|No comparable|No item prices)/.test(w));
  const match = valid && bill.itemCount > 0 && sum === total && !cautions.length;
  const parts = (['item','fee','discount','tax'] as const).flatMap(kind => {
    const group = rows.filter(row => row.kind === kind);
    if (!group.length) return [];
    const value = group.reduce((n, row) => n + minor(row.price), 0);
    return [(kind === 'item' ? 'Items' : kind === 'fee' ? 'fees' : kind) + ' ' + symbol + displayAmount(Math.abs(value))];
  });
  const lines = rows.map(row => row.label.trim() + ' ' + displayAmount(minor(row.price)));
  const notes = lines.join('\n');
  // Never truncate a price in the middle of a number.
  const summary = notes.length <= 500 ? notes : notes.slice(0, 498).replace(/[^\n]*$/, '') + '…';
  function pencil(label: string) {
    const open = editing === label;
    return <button aria-label={(open ? 'Done editing ' : 'Edit ') + label} onClick={() => edit(open ? '' : label)}>
      {open ? <Check size={20}/> : <Pencil size={18}/>}
    </button>;
  }
  function field(label: string, value: string, change: (s: string) => void, clear: boolean, type = 'text') {
    return <div className="review-row">
      <div>
        <div className="review-label">{label} {clear && value ? <Check aria-label="Clear" size={16}/> : <span>Check this</span>}</div>
        {editing === label ? <input autoFocus aria-label={label} value={value} type={type} maxLength={80}
          inputMode={label === 'Total' ? 'decimal' : undefined} onChange={e => change(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') edit(''); }}/> :
          <strong>{value ? (label === 'Total' ? symbol : '') + value : 'Not read'}</strong>}
      </div>
      {pencil(label)}
    </div>;
  }
  return <div className="scan-review">
    <header><h2>Check your receipt</h2><button aria-label="Close" onClick={closeSheet}><X/></button></header>
    <section className="review-total">
      {field('Total', amount, setAmount, checks.amount === 'Clear OCR' && !warning && match)}
      <p role="status">{match ? '✓ ' + parts.join(' + ').replace(' + discount', ' − discount') + ' match the total' :
        !valid ? 'Check the amounts and item names.' :
        !bill.itemCount || !amount ? 'Couldn’t verify the total. Check the printed receipt.' :
        sum !== total ? 'Items and adjustments add up to ' + symbol + displayAmount(sum) + '. Check the difference of ' + symbol + displayAmount(Math.abs(total - sum)) + '.' :
        'Check the printed breakdown before continuing.'}</p>
    </section>
    <section>
      {field('Merchant', merchant, setMerchant, checks.merchant === 'Clear OCR')}
      {field('Date', date, setDate, checks.date === 'Clear OCR' && text.includes(date), 'date')}
      {originalTime && field('Time', time, setTime, false, 'time')}
    </section>
    {!!rows.length && <details className="review-items">
      <summary>{bill.itemCount} item {bill.itemCount === 1 ? 'line' : 'lines'} {(rows.some(row => row.check) || !match) && <span>Check this</span>}<ChevronDown size={18}/></summary>
      {rows.map((row, i) => {
        const label = 'line ' + (i + 1);
        const update = (patch: Partial<typeof row>) => setRows(rows.map((r,j) => j === i ? {...r,...patch} : r));
        return <div className="review-row" key={i}>
          {editing === label ? <div>
            <input autoFocus aria-label={'Name ' + label} value={row.label} onChange={e => update({label:e.target.value})}/>
            <input aria-label={'Price ' + label} inputMode="decimal" value={row.price} onChange={e => update({price:e.target.value})}/>
          </div> : <><div>{row.label} {row.check && <span>Check this</span>}</div><strong>{row.price}</strong></>}
          {pencil(label)}
        </div>;
      })}
    </details>}
    {(warning || cautions.length > 0) && <p className="review-warning">{warning} {cautions.join(' ')}</p>}
    {notes.length > 500 && <p className="review-warning">Only the first lines fit in Notes (500 characters).</p>}
    {append && <>
      <details><summary><Image size={18}/>View receipt</summary>{children}</details>
      {crop}
      <button onClick={append}>Scan next section</button>
    </>}
    <footer><button onClick={retake}>Retake</button>
      <button disabled={!valid} onClick={() => proceed({
        amount: amount ? displayAmount(total) : '', merchant: merchant.trim(), transactionTitle: merchant.trim() || undefined,
        date: date || undefined, transactionTime: time || undefined, notes: summary,
      })}>Continue</button>
    </footer>
  </div>;
}
