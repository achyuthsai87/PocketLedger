// Compare local second differences to edge energy. Soft transitions have
// small second differences even when paper and ink have high contrast.
export function softFocus(data: Uint8ClampedArray, width: number, height: number) {
  let energy = 0;
  let curvature = 0;
  let samples = 0;
  const stride = width * 4;
  for (let y = 1; y < height - 1; y += 2) {
    for (let x = 1; x < width - 1; x += 2) {
      const i = y * stride + x * 4 + 1;
      const left = data[i - 4]!, right = data[i + 4]!;
      const up = data[i - stride]!, down = data[i + stride]!;
      const gradient = (left - right) ** 2 + (up - down) ** 2;
      if (gradient < 144) continue;
      samples++;
      energy += gradient;
      curvature += (left + right + up + down - 4 * data[i]!) ** 2;
    }
  }
  // Blank or sparse frames provide too little evidence to diagnose blur.
  return samples >= 80 && curvature / energy < 0.14;
}
