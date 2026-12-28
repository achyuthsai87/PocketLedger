// Normalize only unambiguous comma decimals. Keep grouped values like
// 1,234 and 1,23,456.78 intact; the entry form expects a decimal point.
export function receiptNumbers(line: string) {
  return line.replace(/(^|[^\d.,])(\d{1,3}(?:\.\d{3})+|\d+),(\d{2})(?![\d.,])/g,
    (_, prefix: string, whole: string, fraction: string) =>
      prefix + whole.replaceAll('.', '') + '.' + fraction);
}

export function receiptLabels(text: string) {
  return text.replace(/[०-९]/g, digit => String(digit.charCodeAt(0) - 0x966))
    .replace(/^(?:total a pagar|importe total|कुल राशि|कुल योग|देय राशि)(?=[:\s])/gim, 'Grand Total')
    .replace(/^कुल(?=[:\s])/gm, 'Total')
    .replace(/^(?:उप योग|उपकुल)(?=[:\s])/gm, 'Subtotal')
    .replace(/^(?:descuento|छूट)(?=[:\s])/gim, 'Discount')
    .replace(/^(?:iva|impuesto|कर)(?=[:\s])/gim, 'Tax')
    .replace(/^(?:efectivo|नकद)(?=[:\s])/gim, 'Cash')
    .replace(/^(?:cambio|vuelto)(?=[:\s])/gim, 'Change');
}
