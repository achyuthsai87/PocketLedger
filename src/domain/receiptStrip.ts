// A long receipt can touch the top of the frame, and fabric outside it may
// be brighter than the paper. Look for two sustained inward-facing edges.
export function receiptStrip(data: Uint8ClampedArray, width: number, height: number) {
  if (width < 180 || height < width || data.length !== width * height * 4) return;
  const cols = 200, rows = 100;
  const signal = new Float32Array(cols * rows);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = 4 * (Math.floor((y + 0.5) * height / rows) * width + Math.floor(x * width / cols));
      // Penalize saturated colors, even when their luminance is high.
      signal[y * cols + x] = Math.min(data[i]!, data[i + 1]!, data[i + 2]!);
    }
  }
  function side(direction: number) {
    let best = 0, start = 0, drift = 0;
    for (let d = -50; d <= 50; d++) {
      for (let x = 4; x < cols - 4; x++) {
        if (x + d < 4 || x + d >= cols - 4) continue;
        let score = 0, hits = 0, upper = 0, lower = 0;
        for (let y = 0; y < rows; y++) {
          const i = y * cols + x + Math.round(d * (y + 0.5) / rows);
          const inside = (signal[i + direction]! + signal[i + 3 * direction]!) / 2;
          const outside = (signal[i - direction]! + signal[i - 3 * direction]!) / 2;
          if (inside < 135) continue;
          const contrast = inside - outside;
          score += Math.min(65, Math.max(-30, contrast));
          if (contrast > 18) {
            hits++;
            if (y < 35) upper++;
            if (y >= 65) lower++;
          }
        }
        if (hits >= 27 && upper >= 6 && lower >= 6 && score > best) {
          best = score;
          start = x;
          drift = d;
        }
      }
    }
    if (best < 1100) return;
    const scale = width / cols;
    return { top: start * scale, bottom: (start + drift) * scale };
  }
  const left = side(1), right = side(-1);
  if (!left || !right) return;
  const a = right.top - left.top, b = right.bottom - left.bottom;
  if (Math.min(a, b) < width * 0.2 || Math.max(a, b) > width * 0.85 ||
      Math.max(a, b) > Math.min(a, b) * 1.65 || height < 1.6 * Math.max(a, b)) return;
  return { left, right };
}

// Keep a margin on both sides, including the full width at either end.
export function stripBounds(data: Uint8ClampedArray, w: number, h: number) {
  const edges = receiptStrip(data, w, h);
  if (!edges) return;
  const { left, right } = edges;
  const start = Math.max(0, Math.min(left.top, left.bottom) / w - .035);
  const end = Math.min(1, Math.max(right.top, right.bottom) / w + .035);
  if (end - start > .8) return;
  return { start, width: end - start };
}
