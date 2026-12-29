import { saleText, cashBalance } from './receiptSale';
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

export function cleanMerchant(header: string) {
  return header.replace(/^#\d+\s+(?=\p{L})/u, '')
    .replace(/\s+\(\d{3}\)\s*\d{3}[- ]\d{4}$/, '');
}

export function receiptDraft(text: string) {
  text = receiptLabels(saleText(text));
  const rows = lines(text);
  const draft = readCapture(text);
  draft.merchant = cleanMerchant(draft.merchant);
  if (/^(?:pharmacy|tax|balance|cash|change)\s+\$?\d/i.test(draft.merchant)) draft.merchant = '';
  draft.date ??= localDate(text);
  // Prefer the bill over money already tendered or a remaining balance.
  // A bare label may be followed by a standalone amount on the next row.
  const priorities = [
    /^(?:grand\s+total|net total|bill total)\b/i,
    /^total\b(?!\s+(?:due|payable)\b)/i,
    /^(?:total due|amount due|amount payable|net payable|total payable)\b/i,
    /^amount paid\b/i,
  ];
  for (const pattern of priorities) {
    let candidate = '';
    let damaged = false;
    for (let i = rows.length - 1; i >= 0; i--) {
      const row = rows[i]!.replace(/^[*#= -]+/, '');
      const match = pattern.exec(row);
      if (!match) continue;
      const suffix = row.slice(match[0].length).replace(/^\s*[:=]?\s*/, '');
      if (/^(?:tax|items?|qty|quantity|discount|savings?|change|paid|cash|gst|vat|points)\b/i.test(suffix)) continue;
      const currencyOnly = /^(?:[₹$€£]|INR|USD|EUR|GBP|Rs\.?)$/i.test(suffix);
      const tail = receiptNumbers(currencyOnly ? suffix + ' ' + (rows[i + 1] ?? '') : suffix || rows[i + 1] || '');
      if (!suffix && !/[₹$€£]|[.,]\d{2}\b|INR|USD|EUR|GBP|Rs\b/i.test(tail)) continue;
      const amount = tail.match(/^(?:[₹$€£]|INR|USD|EUR|GBP|Rs\.?)?\s*((?:\d{1,3}(?:,\d{2})*,\d{3}|\d+)(?:\.\d{1,3})?)(?:\s*(?:[₹$€£]|INR|USD|EUR|GBP))?\s*$/i)?.[1];
      if (amount) {
        // A duplicate printing is common. Two distinct totals at the same
        // priority may be separate bills or a digit misread across photos.
        const key = (value: string) => value.replaceAll(',', '').replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
        if (candidate && key(candidate) !== key(amount)) return { ...draft, amount: '' };
        candidate ||= amount;
      } else if (/^(?:[₹$€£?*\d]|INR|USD|EUR|GBP|Rs\b)/i.test(suffix)) {
        damaged = true;
      }
    }
    if (candidate) return { ...draft, amount: candidate };
    // A damaged bill total must not fall through to a partial payment.
    if (damaged) return { ...draft, amount: '' };
  }
  return { ...draft, amount: cashBalance(rows) };
}
