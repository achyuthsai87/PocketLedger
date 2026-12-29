import { expect, it } from 'vitest';
import { stripBounds } from '../src/domain/receiptStrip';

function frame(start: number, end: number) {
  const data = new Uint8ClampedArray(400 * 600 * 4);
  for (let y = 0; y < 600; y++) {
    const offset = 400 * y + Math.floor(y / 20);
    data.fill(220, 4 * (offset + start), 4 * (offset + end));
  }
  return stripBounds(data, 400, 600);
}

it('keeps both ends and the price margin on tilted paper touching the frame', () => {
  const crop = frame(100,270)!;
  expect(crop.start).toBeLessThan(.25);
  expect(crop.start + crop.width).toBeGreaterThan(.75);
  expect(crop.width).toBeLessThan(.65);
});

it('leaves full frames and narrow highlights unchanged', () => {
  expect(frame(0,400)).toBeUndefined();
  expect(frame(170,200)).toBeUndefined();
  expect(frame(100,100)).toBeUndefined();
});
