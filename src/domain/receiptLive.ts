import { paperEdges } from './receiptPerspective';
import { softFocus } from './receiptFocus';

export function inspectFrame(data: Uint8ClampedArray, width: number, height: number) {
  const edges = paperEdges(data, width, height);
  const points = edges?.corners.map(p => (100 * p.x / width).toFixed(1) + ',' +
    (100 * p.y / height).toFixed(1)).join(' ');
  let dark = 0;
  let bright = 0;
  let count = 0;
  // Measure the center so a dark tabletop doesn't dominate the reading.
  for (let y = Math.floor(height / 4); y < height * 0.75; y += 3) {
    for (let x = Math.floor(width / 4); x < width * 0.75; x += 3) {
      const green = data[(y * width + x) * 4 + 1]!;
      count++;
      if (green < 85) dark++;
      if (green > 248) bright++;
    }
  }
  let hint = 'Show all four corners or overlap two lines for a long bill.';
  if (dark > count * 0.8) hint = 'Too dark. Add light without casting a shadow.';
  else if (bright > count * 0.99) hint = 'Little detail visible. Check glare or move closer.';
  else if (softFocus(data, width, height)) hint = 'Possible blur. Hold steady and let the camera focus.';
  else if (points) hint = 'All four corners visible. Check the small print.';
  return { points, hint };
}