import { saleText } from './receiptSale';
import { receiptLabels, receiptNumbers } from './receiptFormat';

type Row = {
  kind: 'item' | 'tax' | 'discount' | 'fee';
  name: string;
  amount: number;
  quantity?: number;
  unit?: number;
  measure?: string;
};

// A summary such as "1-12 inch pie" can disambiguate a printed
// quantity fused to the size. Only normalize display names, never prices.
function summaryNames(text: string) {
  const names = new Map<string, string | undefined>();
  const block = /^[-= ]*summary[-= :]*\r?\n([\s\S]*?)^total items?\b/im.exec(text)?.[1];
  if (!block) return names;
  for (const line of block.split('\n')) {
    const match = /^1\s*[-×]\s*(\d+\D.+)$/u.exec(line.trim());
    if (!match || !/\p{L}/u.test(match[1]!) || /[₹$€£]/.test(line)) continue;
    const name = match[1]!;
    for (const key of ['1' + name, '1 ' + name]) {
      names.set(key, names.has(key) ? undefined : name);
    }
  }
  return names;
}

// Only compare amounts representable in hundredths. Never fill a missing
// total from a sum: OCR can drop entire rows.
function cents(value: string) {
  if (!/^(?:\d+|\d{1,3}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?$/.test(value)) return;
  const [whole, fraction = ''] = value.replaceAll(',', '').split('.');
  const n = Number(whole + fraction.padEnd(2, '0'));
  if (Number.isSafeInteger(n)) return n;
}

export function displayAmount(n: number) {
  return (n / 100).toFixed(2);
}

export function checkBill(text: string, printed: string) {
  text = saleText(text);
  const rows: Row[] = [];
  const names = summaryNames(text);
  const warnings: string[] = [];
  let subtotal: number | undefined;
  let items = 0;
  let adjustments = 0;
  let itemCount = 0;
  let feesBeforeSubtotal = 0;
  let quantityColumns = false;
  for (const raw of text.split('\n')) {
    const line = receiptNumbers(receiptLabels(raw.trim())).replace(/(?:₹|\$|€|£|\b(?:INR|USD|EUR|GBP|Rs)\b\.?)\s*/gi, '');
    if (/\b(?:qty|quantity)\s+(?:rate|price|unit price)\s+(?:amount|total)\b/i.test(line)) {
      quantityColumns = true;
      continue;
    }
    const match = /^(.+?)\s+(-?[\d,]+\.\d{2})$/.exec(line);
    if (!match) continue;
    const label = match[1]!.replace(/[:\s]+$/, '');
    const amount = cents(match[2]!.replace(/^-/, ''));
    if (amount === undefined || !/\p{L}/u.test(label)) continue;
    if (/^sub[\s-]?total\b/i.test(label)) {
      subtotal = amount;
      continue;
    }
    if (/^(?:total\s+)?(?:[cis]?gst|tax|vat|sales tax)\b/i.test(label)) {
      if (/incl/i.test(label)) {
        warnings.push('Check whether tax is included in the prices.');
        continue;
      }
      adjustments += amount;
      rows.push({ kind: 'tax', name: label, amount });
      continue;
    }
    // OCR can merge the "re" in "tendered" into an "m".
    if (/^amount\s+tende\p{L}{1,4}$/iu.test(label)) continue;
    if (/^(?:\d+\s+)?(?:service charge|(?:[A-Z]{2} )?(?:retail )?delivery['’]? (?:fee|charge)|packing charge|tip)\b/i.test(label) && !match[2]!.startsWith('-')) {
      adjustments += amount;
      if (subtotal === undefined) feesBeforeSubtotal += amount;
      rows.push({ kind: 'fee', name: label, amount });
      continue;
    }
    if (/^(?:discount|coupon|promo|total discount)\b/i.test(label)) {
      adjustments -= amount;
      rows.push({ kind: 'discount', name: label, amount: -amount });
      continue;
    }
    if (/\b(?:total|paid|payable|balance|change|cash|card|tendered|savings|due|rounding|refund|invoice|date|time)\b/i.test(label)
      || match[2]!.startsWith('-')) continue;
    if (/\d\s*[x×@]$/i.test(label)) {
      warnings.push('Check the missing line total for ' + label + '.');
      continue;
    }
    // Normalize quantity-first rows only with explicit multiplication and
    // price markers. A leading number alone could be a product code.
    const leading = /^(\d{1,6})\s*[x×]\s+(.+?)\s+@\s*([\d,]+\.\d{2})$/i.exec(label);
    const weighted = /^(.+?)\s+(\d{1,5}(?:\.\d{1,3})?)\s*(kg|lb|l)\s*[x×@]\s*([\d,]+\.\d{2})$/i.exec(label);
    const detail = /^(.+?)\s+(\d{1,6})\s*[x×@]\s*([\d,]+\.\d{2})$/i.exec(label)
      ?? (quantityColumns ? /^(.+?)\s+(\d{1,6})\s+([\d,]+\.\d{2})$/.exec(label) : null)
      ?? (leading ? [label, leading[2], leading[1], leading[3]] : null);
    const row: Row = { kind: 'item', name: detail?.[1] ?? names.get(label) ?? label, amount };
    if (weighted) {
      row.name = weighted[1]!;
      row.measure = weighted[3];
      const [whole, fraction = ''] = weighted[2]!.split('.');
      const thousandths = Number(whole + fraction.padEnd(3, '0'));
      row.quantity = thousandths / 1000;
      row.unit = cents(weighted[4]!);
      const product = thousandths * (row.unit ?? 0);
      if (!thousandths || row.unit === undefined || !Number.isSafeInteger(product)
        || Math.round(product / 1000) !== amount) {
        warnings.push('Check weight and price for ' + row.name + '.');
      }
    } else if (detail) {
      row.quantity = Number(detail[2]);
      row.unit = cents(detail[3]!);
      if (!row.quantity || row.unit === undefined || row.quantity * row.unit !== amount) {
        warnings.push('Check quantity and price for ' + row.name + '.');
      }
    }
    rows.push(row);
    itemCount++;
    items += amount;
  }
  const calculated = items + adjustments;
  const total = cents(printed);
  if (!itemCount) warnings.push('No item prices recognized. Check the printed amount.');
  const discounts = rows.reduce((sum, row) => row.kind === 'discount' ? sum + row.amount : sum, 0);
  if (subtotal !== undefined && ![items, items + discounts, items + feesBeforeSubtotal,
    items + feesBeforeSubtotal + discounts].includes(subtotal)) {
    warnings.push('The item sum differs from the subtotal.');
  }
  if (total === undefined) warnings.push('No comparable final total. Check the receipt manually.');
  else if (itemCount && total !== calculated) {
    warnings.push('Difference of ' + displayAmount(Math.abs(total - calculated)) + '. Check for missing or repeated lines.');
  }
  return { rows, itemCount, calculated, warnings, totalMismatch: total !== undefined && itemCount > 0 && total !== calculated };
}
