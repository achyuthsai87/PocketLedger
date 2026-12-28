import { PaddleOCR } from '@paddleocr/paddleocr-js';

type Item = { text: string; score: number; poly: readonly (readonly number[])[] };

// Detection may return labels and prices as separate boxes. Merge only
// vertically overlapping boxes, left to right; never synthesize a number.
export function paddleReading(items: readonly Item[]) {
  const boxes = items.filter(item => item.text.trim() && item.poly.length > 0).map(item => {
    const xs = item.poly.map(point => point[0] ?? 0);
    const ys = item.poly.map(point => point[1] ?? 0);
    return { text: item.text.trim().replace(/\s+/g, ' '), score: Math.max(0, Math.min(100, item.score * 100)),
      left: Math.min(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
  }).sort((a, b) => (a.top + a.bottom) - (b.top + b.bottom) || a.left - b.left);
  const rows: (typeof boxes)[] = [];
  for (const box of boxes) {
    const row = rows.find(parts => {
      const first = parts[0]!;
      const overlap = Math.min(first.bottom, box.bottom) - Math.max(first.top, box.top);
      return overlap > 0.55 * Math.min(first.bottom - first.top, box.bottom - box.top);
    });
    if (row) row.push(box); else rows.push([box]);
  }
  const ordered = rows.map(row => row.sort((a, b) => a.left - b.left));
  const text = ordered.map(row => row.map(box => box.text).join(' ')).join('\n');
  const tsv = ordered.flatMap((row, i) => row.map((box, j) =>
    [5, 1, 1, 1, i + 1, j + 1, 0, 0, 0, 0, box.score, box.text].join('\t'))).join('\n');
  return { text, tsv, confidence: boxes.length ? boxes.reduce((sum, box) => sum + box.score, 0) / boxes.length : 0 };
}

export type ReceiptInput = File | Blob | string | HTMLCanvasElement;
export type ReceiptEngine = {
  recognize(input: ReceiptInput, options?: { rotateAuto?: boolean }, output?: { text?: boolean; tsv?: boolean }): Promise<{ data: { text: string; confidence: number; tsv?: string | null } }>;
  terminate(): Promise<unknown>;
};

async function normalizedImage(input: ReceiptInput): Promise<HTMLCanvasElement> {
  const image = input instanceof HTMLCanvasElement ? input : await new Promise<HTMLImageElement>((resolve, reject) => {
    const url = typeof input === 'string' ? input : URL.createObjectURL(input);
    const el = new Image();
    const cleanup = () => { if (typeof input !== 'string') URL.revokeObjectURL(url); };
    el.onload = () => { cleanup(); resolve(el); };
    el.onerror = () => { cleanup(); reject(new Error('Receipt image could not be decoded.')); };
    el.src = url;
  });
  const scale = Math.min(1, 2400 / Math.max(image.width, image.height), Math.sqrt(4_000_000 / (image.width * image.height)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Receipt image preparation unavailable.');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export async function createPaddleReceiptEngine(): Promise<ReceiptEngine> {
  const base = new URL('./paddle-ocr/', document.baseURI);
  const det = 'PP-OCRv6_small_det';
  const rec = 'PP-OCRv6_small_rec';
  const ocr = await PaddleOCR.create({
    textDetectionModelName: det,
    textRecognitionModelName: rec,
    textDetectionModelAsset: { url: new URL(det + '.tar', base).href },
    textRecognitionModelAsset: { url: new URL(rec + '.tar', base).href },
    worker: true,
    textDetectionBatchSize: 1,
    textRecognitionBatchSize: 2,
    ortOptions: { backend: 'wasm', numThreads: 1, wasmPaths: base.href },
  });
  return {
    async recognize(input) {
      const canvas = await normalizedImage(input);
      try {
        const [result] = await ocr.predict(canvas, { textDetLimitSideLen: 1600, textDetLimitType: 'max', textDetBoxThresh: 0.4, textRecScoreThresh: 0 });
        return { data: paddleReading(result?.items ?? []) };
      } finally { canvas.width = canvas.height = 0; }
    },
    async terminate() { await ocr.dispose(); },
  };
}
