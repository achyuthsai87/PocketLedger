import { isISODate } from './dates';

// Suggestions only. Never save an imported notification or an OCR result automatically.
export function readCapture(text: string) {
  const lines = text
    .slice(0, 8000)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const amounts = lines.filter((l) => !/(sub.?total|balance|change due)/i.test(l));
  const line =
    amounts.find((l) => /\b(grand total|total due|amount paid|total|paid|debited|spent|purchase)\b/i.test(l)) ??
    amounts.find((l) => /[₹$€£]|\b(INR|USD|EUR|GBP|Rs)\b/i.test(l)) ??
    '';
  const amount =
    line.match(
      /(?:[₹$€£]|\b(?:INR|USD|EUR|GBP|Rs)\.?|total(?: due)?|amount paid|paid|debited|spent)[:\s]*([\d,]+(?:\.\d{1,3})?)/i,
    )?.[1] ?? '';
  const merchant =
    line.match(/\b(?:at|to)\s+(.+?)(?:\s+on\b|\s+using\b|$)/i)?.[1] ?? (lines.length > 1 ? lines[0] : '');
  const date = text.match(/\b\d{4}-\d\d-\d\d\b/)?.[0];
  return { amount, merchant: merchant?.slice(0, 80) ?? '', date: isISODate(date) ? date : undefined };
}
