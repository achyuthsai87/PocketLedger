import { receiptNumbers } from './receiptFormat';

// A pharmacy slip may sit on a much larger prescription label. Restrict
// extraction to checkout rows so other names, dates and prices stay out.
export function saleText(text: string) {
  if (!/pharmacy/i.test(text) || !/\b(?:balance|cash|change|tax|total)\b/i.test(text)) return text;
  const rows = text.split(/\r?\n/).map(row => receiptNumbers(row.trim()));
  const product = /^(?:rx\s*)?pharmacy\s+(?:np\s*)?\$?\s*(\d+\.\d{2})\s*[QO]?$/i;
  const start = rows.findIndex(row => product.test(row));
  const label = /\b(?:DOB|NDC|prescription|refills?)\b/i.test(text);
  const slip = start >= 0 && /\bbalance\b/i.test(text) && (/\bpharmacy\s+np/i.test(text) || /king\s*soopers/i.test(text));
  if (!label && !slip) return text;
  const checkout: string[] = [];
  const merchant = rows.find(row => /^king\s*soopers$/i.test(row) || /\bkingsoopers\.com\b/i.test(row));
  if (merchant) checkout.push('King Soopers');
  const transaction = label ? rows.slice(Math.max(0, start)) : rows;
  for (const row of transaction) {
    const item = product.exec(row);
    if (item) checkout.push('Pharmacy ' + item[1]);
    else if (/^[*#\s-]*(?:tax|balance|cash|change|(?:grand )?total|amount paid)\s*:?\s*\$?\s*\d+\.\d{2}$/i.test(row)) {
      checkout.push(row.replace(/^[*#\s-]+/, ''));
    } else if (/^(?:balance|cash|change|tax|total)$/i.test(row.replace(/^[*#\s-]+/, '')) || /^\$?\d+\.\d{2}$/.test(row)) {
      checkout.push(row);
    } else if (!label && /\p{L}.*\d+\.\d{2}$/u.test(row)) checkout.push(row);
    const stamp = row.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\s+(\d{1,2}:\d{2}\s*[ap]m)\b/i);
    if (stamp) {
      const year = stamp[3]!.length === 2 ? '20' + stamp[3] : stamp[3];
      if (merchant) checkout.push(year + '-' + stamp[1]!.padStart(2,'0') + '-' + stamp[2]!.padStart(2,'0') + ' ' + stamp[4]);
      else checkout.push(stamp[0]);
      break;
    }
  }
  return checkout.join('\n');
}

// BALANCE can also be a remaining debt. Require independent evidence of
// payment, never a lone balance or the cash tendered as the expense.
export function cashBalance(rows: string[]) {
  const amounts: Record<string, string> = {};
  for (const [i, row] of rows.entries()) {
    const match = /^[*#\s-]*(balance|cash|change)\s*:?\s*(.*)$/i.exec(row);
    if (!match || !/^(?:\$|\d|$)/.test(match[2]!)) continue;
    const key = match[1]!.toLowerCase();
    const price = /^\$?\s*(\d{1,10}\.\d{2})$/.exec(receiptNumbers(match[2] || rows[i+1] || ''))?.[1];
    if (!price || amounts[key]) return '';
    amounts[key] = price;
  }
  const { balance, cash, change } = amounts;
  const cents = (value: string) => Number(value.replace('.', ''));
  return balance && cash && change && cents(balance) > 0 &&
    cents(cash) - cents(change) === cents(balance) ? balance : '';
}
