import { cleanMerchant, merchantAlternative, receiptDraft } from './receiptScan';

export type LineScore = { text: string; score: number; weakPrice?: string };
export type Reading = { text: string; confidence: number; revisedTotal?: boolean; revisedPrice?: string; scores?: LineScore[] };

// Keep only the weakest word score on each source line, not the OCR geometry.
export function scoredReading(data: { text: string; confidence: number; tsv?: string | null }): Reading {
  const lines = new Map<string, LineScore>();
  for (const row of data.tsv?.split('\n') ?? []) {
    const cells = row.split('\t');
    if (cells[0] !== '5' || !cells[11]?.trim()) continue;
    const score = Number(cells[10]);
    if (!Number.isFinite(score) || score < 0 || score > 100) continue;
    const key = cells.slice(1, 5).join(':');
    const line: LineScore = lines.get(key) ?? { text: '', score: 100 };
    // Select only a separately recognized final price with a clear label.
    delete line.weakPrice;
    if (line.text && line.score >= 80 && score < 80 && /^[₹$€£]?\d+[.,]\d{2}$/.test(cells[11])) {
      line.weakPrice = cells[11];
    }
    line.text = (line.text + ' ' + cells[11]).trim();
    line.score = Math.min(line.score, score);
    lines.set(key, line);
  }
  return { text: data.text.trim(), confidence: data.confidence, scores: [...lines.values()] };
}

export function fieldChecks(text: string, scores: LineScore[], mismatch: boolean, draft = receiptDraft(text)) {
  const remaining = new Set(text.split('\n').map(line => line.trim()));
  const matches = scores.filter(line => remaining.has(line.text));
  const merchant = matches.filter(line => cleanMerchant(line.text) === draft.merchant);
  const amounts = matches.filter(line => /total|paid|payable|due|pagar|कुल|देय/i.test(line.text) &&
    receiptDraft(line.text).amount === draft.amount);
  const region = /₹|\bINR\b/i.test(text) ? '\nINR' : '';
  const dates = matches.filter(line => /\d{4}[-/.]|[-/.]\d{4}/.test(line.text) &&
    receiptDraft(line.text + region).date === draft.date);
  function label(value: string | undefined, rows: LineScore[], check = false) {
    if (!value) return 'Missing';
    if (check || rows.some(row => row.score < 80)) return 'Check';
    return rows.length ? 'Clear OCR' : 'Unscored';
  }
  return {
    merchant: label(draft.merchant, merchant, !!merchantAlternative(draft.merchant)),
    date: label(draft.date, dates),
    amount: label(draft.amount, amounts, mismatch),
  };
}
// Ambiguous, repeated and jointly recognized labels stay line-level.
export function uncertainPrices(review: string, scores: LineScore[]) {
  const weak = new Map<string, string | undefined>();
  for (const row of scores) {
    if (row.score < 80) weak.set(row.text, weak.has(row.text) ? undefined : row.weakPrice);
  }
  let offset = 0;
  return review.split('\n').flatMap((line, index) => {
    const start = offset;
    offset += line.length + 1;
    const text = line.trim();
    if (!weak.has(text) || !/\d[.,]\d{2}\b|[₹$€£]\s*\d/.test(text)) return [];
    const price = weak.get(text);
    const end = start + line.trimEnd().length;
    return [{ line, number: index + 1, start: price ? end - price.length : start, end, price }];
  });
}
