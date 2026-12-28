import { cleanMerchant, merchantAlternative, receiptDraft } from './receiptScan';

export type LineScore = { text: string; score: number };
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
    const line = lines.get(key) ?? { text: '', score: 100 };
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
// Paddle scores apply to text regions. Select the whole source line rather
// than attributing a weak score to a particular digit.
export function uncertainPrices(review: string, scores: LineScore[]) {
  const weak = new Set(scores.filter(row => row.score < 80).map(row => row.text));
  let offset = 0;
  return review.split('\n').flatMap((line, index) => {
    const start = offset;
    offset += line.length + 1;
    if (!weak.has(line.trim()) || !/\d[.,]\d{2}\b|[₹$€£]\s*\d/.test(line)) return [];
    return [{ line, number: index + 1, start, end: start + line.length }];
  });
}
