import { checkBill } from './receiptBill';
import { receiptDraft } from './receiptScan';

const brokenPrice = /^(.+?)\s+([₹$€£]?\d+\.\d)[^\d\s]$/;

export function needsPriceRetry(text: string) {
  return text.split('\n').some(line => brokenPrice.test(line.trim()));
}

// Never infer a missing digit by subtraction. Offer only an OCR-observed
// price at the same row with a matching prefix and unchanged printed total.
export function priceCorrection(text: string, retry: string) {
  const total = receiptDraft(text).amount;
  if (!total || receiptDraft(retry).amount !== total || !checkBill(text, total).warnings.length) return;
  const split = (s: string) => s.split('\n').map(line => line.trim()).filter(Boolean);
  const rows = split(text);
  const other = split(retry);
  if (rows.length !== other.length) return;
  for (const [i, row] of rows.entries()) {
    const match = brokenPrice.exec(row);
    const candidate = /^(.+?)\s+([₹$€£]?\d+\.\d\d)$/.exec(other[i]!);
    if (!match || !candidate || !candidate[2]!.startsWith(match[2]!)) continue;
    const name = match[1]!;
    const alternate = candidate[1]!;
    if (name.length !== alternate.length || name.length < 3 ||
        [...name].filter((c, j) => c !== alternate[j]).length > 1) continue;
    const replacement = name + ' ' + candidate[2];
    const next = rows.slice();
    next[i] = replacement;
    const corrected = next.join('\n');
    if (!checkBill(corrected, total).warnings.length) return { row, replacement, corrected };
  }
}

// Never manufacture a total from item prices. Require a second printed
// reading and the same sequence of item and adjustment amounts in both.
export function confirmedTotalRetry(first: string, retry: string) {
  const before = receiptDraft(first);
  const after = receiptDraft(retry);
  if (!before.amount || !after.amount || before.amount === after.amount ||
      (before.date && before.date !== after.date)) return false;
  const a = checkBill(first, before.amount);
  const b = checkBill(retry, after.amount);
  return a.itemCount >= 2 && a.totalMismatch &&
    !b.warnings.length && a.rows.length === b.rows.length &&
    a.rows.every((row, i) => row.kind === b.rows[i]?.kind && row.amount === b.rows[i]?.amount);
}
