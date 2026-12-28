import { receiptLabels, receiptNumbers } from './receiptFormat';
import { isISODate } from './dates';
import { readCapture } from './capture';

function lines(text: string) {
  return text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
}

// Allow a single substituted letter in a long product word. Quantities,
// prices, punctuation and every other character must still agree.
function similarItem(a: string, b: string) {
  if (a.length !== b.length || !/\d[.,]\d{2}$/.test(a)) return false;
  const words = a.split(' ');
  const other = b.split(' ');
  if (words.length !== other.length) return false;
  let changes = 0;
  return words.every((word, i) => {
    const next = other[i]!;
    if (word === next) return true;
    if (word.length < 5 || word.length !== next.length ||
        !/^[a-z]+$/.test(word) || !/^[a-z]+$/.test(next)) return false;
    for (let j = 0; j < word.length; j++) {
      if (word[j] !== next[j] && ++changes > 1) return false;
    }
    return true;
  });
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
      if (overlap >= 3) {
        let mismatch = false;
        const anchors = new Set<string>();
        let valid = true;
        for (let j = 0; j < overlap; j++) {
          const key = keys[j]!;
          if (key === previous[start + j]) {
            if (/\d[.,]\d{2}$/.test(key) && /\p{L}/u.test(key)) anchors.add(key);
          } else if (!mismatch && similarItem(previous[start + j]!, key)) {
            mismatch = true;
          } else {
            valid = false;
            break;
          }
        }
        if (valid && mismatch && anchors.size >= 2) {
          warnings.push('Check photos ' + index + ' and ' + (index + 1) + '. One overlapping item differed in spelling. Kept the first spelling.');
          break;
        }
      }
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

function localDate(text: string) {
  const match = text.match(/\b(\d{1,2})([./-])(\d{1,2})\2(\d{4})\b/);
  if (!match) return;
  const a = match[1]!.padStart(2, '0');
  const b = match[3]!.padStart(2, '0');
  const dayFirst = match[4] + '-' + b + '-' + a;
  const monthFirst = match[4] + '-' + a + '-' + b;
  if (/₹|\bINR\b/i.test(text)) return isISODate(dayFirst) ? dayFirst : undefined;
  if (!isISODate(dayFirst)) return isISODate(monthFirst) ? monthFirst : undefined;
  if (!isISODate(monthFirst) || a === b) return dayFirst;
}

export function merchantAlternative(name: string) {
  // Offer an editable correction without silently renaming stores like 0DAY.
  if (/\b0(?=[A-Za-z]{2,}\b)/.test(name)) return name.replace(/\b0(?=[A-Za-z]{2,}\b)/g, 'O');
}

export function receiptDraft(text: string) {
  text = receiptLabels(text);
  const rows = lines(text);
  // Long receipts can exceed readCapture's input limit. Search from the
  // bottom, preferring explicit final amounts over intermediate totals.
  const totals = rows.slice().reverse().filter(row =>
    !/(?:tax|gst|vat|discount|savings)\s+total\b|sub[\s-]?total|balance|change due/i.test(row));
  const draft = readCapture(text);
  draft.date ??= localDate(text);
  for (const pattern of [/\b(grand\s+total|total due|amount paid|amount due|amount payable|net payable|net total|bill total|total payable)\b/i, /\btotal\b/i]) {
    for (const row of totals) {
      const match = pattern.exec(row);
      if (!match) continue;
      const tail = receiptNumbers(row.slice(match.index + match[0].length));
      const amount = tail.match(/^\s*[:=]?\s*(?:[₹$€£]|INR|USD|EUR|GBP|Rs\.?)?\s*((?:\d{1,3}(?:,\d{2})*,\d{3}|\d+)(?:\.\d{1,3})?)(?:\s*(?:[₹$€£]|INR|USD|EUR|GBP))?\s*$/i)?.[1];
      if (amount) return { ...draft, amount };
    }
  }
  return { ...draft, amount: '' };
}
