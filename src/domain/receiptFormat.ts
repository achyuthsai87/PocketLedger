// Normalize only unambiguous comma decimals. Keep grouped values like
// 1,234 and 1,23,456.78 intact; the entry form expects a decimal point.
export function receiptNumbers(line: string) {
  return line.replace(/(^|[^\d.,])(\d{1,3}(?:\.\d{3})+|\d+),(\d{2})(?![\d.,])/g,
    (_, prefix: string, whole: string, fraction: string) =>
      prefix + whole.replaceAll('.', '') + '.' + fraction);
}
