import { expect, it, vi } from 'vitest';
import { enhanceReceipt, improveReading } from '../src/domain/receiptImage';

it('brightens shadowed paper and darkens faint ink without changing alpha', () => {
  const pixels = new Uint8ClampedArray(64 * 32 * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    const x = (i / 4) % 64;
    const gray = (x < 32 ? 120 : 220) - (x % 32 === 16 ? 50 : 0);
    pixels.set([gray, gray, gray, 255], i);
  }
  enhanceReceipt(pixels, 64, 32);
  for (const x of [16, 48]) {
    expect(pixels[x * 4]).toBeLessThan(90);
    expect(pixels[(x + 1) * 4]).toBeGreaterThan(230);
    expect(pixels[x * 4 + 3]).toBe(255);
  }
});

const weak = { text: 'Total 1', confidence: 42 };
const strong = { text: 'Total 17.50', confidence: 93 };

it('skips extra work on confident scans', async () => {
  const retry = vi.fn(async () => weak);
  expect(await improveReading(strong, retry)).toBe(strong);
  expect(retry).not.toHaveBeenCalled();
});

it('uses a better reading after weak or blank OCR', async () => {
  for (const first of [weak, { text: ' ', confidence: 99 }]) {
    expect(await improveReading(first, async () => strong)).toBe(strong);
  }
});

it('preserves the original after an empty, worse or failed retry', async () => {
  for (const candidate of [{ text: '', confidence: 99 }, { text: 'X', confidence: 5 }]) {
    expect(await improveReading(weak, async () => candidate)).toBe(weak);
  }
  expect(await improveReading(weak, async () => { throw Error('memory'); })).toBe(weak);
});
