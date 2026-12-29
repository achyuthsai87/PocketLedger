import { expect, it } from 'vitest';
import { fieldChecks, scoredReading, uncertainPrices } from '../src/domain/receiptConfidence';
import { inspectFrame } from '../src/domain/receiptLive';

it('distinguishes dark, washed-out and framed previews', () => {
  const data = new Uint8ClampedArray(160 * 120 * 4);
  expect(inspectFrame(data, 160, 120).hint).toContain('dark');
  expect(inspectFrame(data.fill(255), 160, 120).hint).toContain('glare');
  data.fill(0);
  for (let y = 12; y < 108; y++) data.fill(228, (y * 160 + 30) * 4, (y * 160 + 130) * 4);
  expect(inspectFrame(data, 160, 120).points?.split(' ')).toHaveLength(4);
});

const text = 'SHOP\n2026-05-02\nTotal 7.50';
const scores = text.split('\n').map(line => ({ text: line, score: 92 }));

it('uses the lowest word score on a line even when the overall score is high', () => {
  const tsv = ['Total', '7.50'].map((word, i) =>
    [5, 1, 1, 1, 1, i + 1, 0, 0, 1, 1, i ? 60 : 92, word].join('\t')).join('\n');
  const reading = scoredReading({ text, confidence: 96, tsv });
  expect(reading.scores).toEqual([{ text: 'Total 7.50', score: 60, weakPrice: '7.50' }]);
  const [target] = uncertainPrices('Shop\nTotal 7.50', reading.scores!);
  expect('Shop\nTotal 7.50'.slice(target!.start, target!.end)).toBe('7.50');
  expect(fieldChecks(text, reading.scores!, false).amount).toBe('Check');
});

it('does not transfer confidence to edited fields or text-only PDFs', () => {
  expect(fieldChecks(text.replace('SHOP', 'STORE'), scores, false)).toEqual({
    merchant: 'Unscored', date: 'Clear OCR', amount: 'Clear OCR',
  });
  expect(fieldChecks(text, [], false).amount).toBe('Unscored');
  expect(fieldChecks(text.replace('7.50', '8.50'), scores, false).amount).toBe('Unscored');
});

it('flags missing dates, uncertain merchant spelling and unbalanced totals', () => {
  expect(fieldChecks('0AK STORE\nTotal 7.50', scores, true)).toEqual({
    merchant: 'Check', date: 'Missing', amount: 'Check',
  });
});