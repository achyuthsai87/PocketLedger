import { readCapture } from './capture';

function lines(text: string) {
  return text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
}

// Compare adjacent boundaries only. A single line or repeated identical rows
// cannot distinguish overlap from another purchase of the same product.
export function joinReceipt(parts: string[]) {
  const merged: string[] = [];
  const warnings: string[] = [];
  let previous: string[] = [];
  for (const [index, text] of parts.entries()) {
    const rows = lines(text);
    const keys = rows.map(row => row.toLowerCase().replace(/\s+/g, ' '));
    let overlap = Math.min(previous.length, keys.length);
    for (; overlap >= 2; overlap--) {
      const start = previous.length - overlap;
      if (previous[start] !== keys[0]) continue;
      const prefix = keys.slice(0, overlap);
      if (prefix.every((key, i) => previous[start + i] === key)
        && new Set(prefix.filter(key => /[\p{L}\d]/u.test(key))).size >= 2) break;
    }
    if (overlap < 2) {
      overlap = 0;
      if (index) warnings.push('Check the join between photos ' + index + ' and ' + (index + 1) + '. No clear overlap.');
    }
    merged.push(...rows.slice(overlap));
    previous = keys;
  }
  return { text: merged.join('\n'), warnings };
}

export function receiptDraft(text: string) {
  const rows = lines(text);
  // Long receipts can exceed readCapture's input limit. Search from the
  // bottom, preferring explicit final amounts over intermediate totals.
  const totals = rows.slice().reverse().filter(row =>
    !/sub[\s-]?total|balance|change due/i.test(row));
  const draft = readCapture(text);
  for (const pattern of [/\b(grand total|total due|amount paid)\b/i, /\btotal\b/i]) {
    for (const row of totals) {
      const match = pattern.exec(row);
      if (!match) continue;
      const tail = row.slice(match.index + match[0].length);
      if (!/^[: ]*(?:[₹$€£]|INR|USD|EUR|GBP|Rs\.?|\d)/i.test(tail)) continue;
      const amount = readCapture(row.slice(match.index)).amount;
      if (amount) return { ...draft, amount };
    }
  }
  return { ...draft, amount: '' };
}
