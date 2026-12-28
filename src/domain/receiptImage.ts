// Work on a temporary RGBA canvas. Estimate paper brightness separately
// in each tile so a shadow at one end doesn't hide ink at the other.
export function enhanceReceipt(data: Uint8ClampedArray, width: number, height: number) {
  const size = Math.max(32, Math.round(width / 12));
  const cols = Math.ceil(width / size);
  const rows = Math.ceil(height / size);
  const paper = new Uint8Array(cols * rows);
  const histogram = new Uint32Array(256);
  for (let y = 0; y < height; y += size) {
    for (let x = 0; x < width; x += size) {
      histogram.fill(0);
      let count = 0;
      for (let j = y; j < Math.min(height, y + size); j++) {
        for (let i = x; i < Math.min(width, x + size); i++) {
          const p = 4 * (j * width + i);
          const gray = (77 * data[p]! + 150 * data[p + 1]! + 29 * data[p + 2]!) >> 8;
          data[p] = gray;
          histogram[gray] = histogram[gray]! + 1;
          count++;
        }
      }
      let level = 255;
      let remaining = count * 0.15;
      while (level > 0 && (remaining -= histogram[level]!) > 0) level--;
      paper[(y / size) * cols + x / size] = level;
    }
  }
  // Interpolate between tile centers to avoid visible seams.
  for (let y = 0; y < height; y++) {
    const v = Math.max(0, Math.min(rows - 1, y / size - 0.5));
    const top = Math.floor(v) * cols;
    const bottom = Math.min(top + cols, (rows - 1) * cols);
    const fy = v % 1;
    for (let x = 0; x < width; x++) {
      const u = Math.max(0, Math.min(cols - 1, x / size - 0.5));
      const left = Math.floor(u);
      const right = Math.min(left + 1, cols - 1);
      const fx = u % 1;
      const a = paper[top + left]! * (1 - fx) + paper[top + right]! * fx;
      const b = paper[bottom + left]! * (1 - fx) + paper[bottom + right]! * fx;
      const p = 4 * (y * width + x);
      const ink = a * (1 - fy) + b * fy - data[p]!;
      data[p] = data[p + 1] = data[p + 2] = 255 - 4 * (ink - 5);
    }
  }
}

type Reading = { text: string; confidence: number };

export async function improveReading(original: Reading, retry: () => Promise<Reading>) {
  if (original.text.trim() && original.confidence >= 80) return original;
  try {
    const enhanced = await retry();
    if (enhanced.text.trim() && (!original.text.trim() || enhanced.confidence > original.confidence)) {
      return enhanced;
    }
  } catch {
    // Canvas memory or a second OCR pass may fail on mobile.
  }
  return original;
}
