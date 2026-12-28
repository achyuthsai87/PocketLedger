type Point = { x: number; y: number };

// Detect a bright sheet inside a darker frame. Reject partial sheets,
// tiny regions and outlines without four well-supported straight edges.
export function paperEdges(data: Uint8ClampedArray, w: number, h: number) {
  const step = Math.max(1, Math.floor(Math.min(w, h) / 400));
  function bright(x: number, y: number) {
    const p = 4 * (y * w + x);
    return data[p]! + data[p + 1]! + data[p + 2]! > 540;
  }
  const corners: Point[] = [];
  const best = [-Infinity, -Infinity, -Infinity, -Infinity];
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      if (!bright(x, y)) continue;
      if (x < step || y < step || x >= w - step || y >= h - step) return;
      const u = x / w;
      const v = y / h;
      const scores = [-u - v, u - v, u + v, v - u];
      for (let i = 0; i < 4; i++) {
        if (scores[i]! <= best[i]!) continue;
        corners[i] = { x, y };
        best[i] = scores[i]!;
      }
    }
  }
  if (corners.length !== 4) return;
  const [a, b, c, d] = corners as [Point, Point, Point, Point];
  const length = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y);
  const width = Math.round(Math.max(length(a, b), length(c, d)));
  const height = Math.round(Math.max(length(a, d), length(b, c)));
  if (width * height < w * h * 0.2 || width * height > w * h) return;
  for (let i = 0; i < 4; i++) {
    const p = corners[i]!;
    const q = corners[(i + 1) % 4]!;
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    if (length(p, q) < (i % 2 ? height : width) / 2) return;
    let hits = 0;
    for (let j = 1; j < 20; j++) {
      const x = p.x + dx * j / 20;
      const y = p.y + dy * j / 20;
      const offset = 3 * step / length(p, q);
      if (bright(Math.round(x - dy * offset), Math.round(y + dx * offset))
        && !bright(Math.round(x + dy * offset), Math.round(y - dx * offset))) hits++;
    }
    if (hits < 15) return;
  }

  return { corners: [a, b, c, d] as const, width, height };
}

export function straighten(data: Uint8ClampedArray, w: number, h: number) {
  const edges = paperEdges(data, w, h);
  if (!edges) return;
  const { corners: [a, b, c, d], width, height } = edges;
  // Project the unit square onto the detected quadrilateral.
  const dx = b.x - c.x, dy = b.y - c.y;
  const ex = d.x - c.x, ey = d.y - c.y;
  const sx = a.x - b.x + c.x - d.x, sy = a.y - b.y + c.y - d.y;
  const det = dx * ey - ex * dy;
  if (Math.abs(det) < width * height * 0.15) return;
  const g = (sx * ey - ex * sy) / det;
  const k = (dx * sy - sx * dy) / det;
  if (Math.min(1 + g, 1 + k, 1 + g + k) <= 0) return;
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const v = y / height;
    for (let x = 0; x < width; x++) {
      const u = x / width;
      const denom = 1 + g * u + k * v;
      const ax = (1 - u - v) / denom;
      const bx = (1 + g) * u / denom;
      const dx = (1 + k) * v / denom;
      const px = Math.round(ax * a.x + bx * b.x + dx * d.x);
      const py = Math.round(ax * a.y + bx * b.y + dx * d.y);
      const from = 4 * (py * w + px);
      const to = 4 * (y * width + x);
      for (let i = 0; i < 4; i++) pixels[to + i] = data[from + i]!;
    }
  }
  return { pixels, width, height };
}
