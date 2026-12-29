type Box = { text: string; left: number; right: number; top: number; bottom: number; centerY: number };
const money = /^-?[₹$€£]?\s*\d[\d,]*[.,]\d{2}$/;
const financial = /^(?:(?:grand|sub|net|bill)\s*total|total|tax|sales tax|vat|[cis]?gst|discount|tip|amount tendered|balance(?: due)?|cash|change|(?:\d+\s+)?(?:(?:[a-z]{2} )?(?:retail )?delivery['’]? (?:charge|fee)|service charge|packing charge))\b/i;
const height = (box: Box) => Math.max(1, box.bottom - box.top);
const projected = (box: Box) => (box.top + box.bottom) / 2;

// A fold can offset the entire price column by one line. Preserve order
// within each column instead of giving a price to its nearest neighbour.
// Only reserve complete, geometrically consistent blocks. Other boxes
// still use ordinary overlap matching (including split product names).
export function columnPairs<T extends Box>(boxes: readonly T[]) {
  const paired = new Map<T,T>();
  let labels: T[] = [], prices: T[] = [];
  function match() {
    if (!labels.length || labels.length !== prices.length) return;
    const byY = (a: T,b: T) => a.centerY - b.centerY;
    labels.sort(byY);
    prices.sort(byY);
    const anchor = prices[0]!;
    const offset = anchor.centerY - labels[0]!.centerY;
    for (const [i, label] of labels.entries()) {
      const price = prices[i]!;
      const unit = Math.max(height(price),height(label));
      if (price.left <= label.right || Math.abs(price.right - anchor.right) > unit ||
          Math.abs(label.left - labels[0]!.left) > unit * 1.5) return;
      const shift = price.centerY - label.centerY;
      if (Math.abs(shift - offset) > unit || Math.min(Math.abs(shift),
        Math.abs(projected(price) - projected(label))) > unit * 1.6) return;
      if (i && (price.centerY - prices[i-1]!.centerY < .4 * height(price) ||
                label.centerY - labels[i-1]!.centerY < .4 * height(label))) return;
      // An isolated price needs closer alignment than a supported column.
      if (labels.length === 1 && Math.abs(projected(price) - projected(label)) > unit * .85) return;
    }
    labels.forEach((label,i) => paired.set(label,prices[i]!));
  }
  let previous: T | undefined;
  for (const box of boxes) {
    const price = money.test(box.text);
    const label = !/\d[.,]\d{2}\s*$/.test(box.text) &&
      (financial.test(box.text.replace(/^[*# ]+/, '')) || /^\d{1,3}\s+.*\p{L}/u.test(box.text));
    if ((!price && !label) || (previous &&
        projected(box) - projected(previous) > 3 * Math.max(height(box), height(previous)))) {
      match();
      labels = [];
      prices = [];
    }
    if (price) prices.push(box);
    else if (label) labels.push(box);
    previous = box;
  }
  match();
  return paired;
}
