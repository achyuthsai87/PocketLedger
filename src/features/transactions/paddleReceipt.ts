import { columnPairs } from '@/domain/receiptColumns';
import { stripBounds } from '@/domain/receiptStrip';
type Item = { text: string; score: number; poly: readonly (readonly number[])[] };

// Preserve recognized strings and scores when grouping labels and prices.
export function paddleReading(items: readonly Item[]) {
  const detected = items.filter(item => item.text.trim() && item.poly.length > 0);
  // Project each local baseline to a common column. A creased receipt
  // can lean in opposite directions near the header and the totals.
  const mid = detected.reduce((sum, item) => {
    const xs = item.poly.map(point => point[0] ?? 0);
    return sum + (Math.min(...xs) + Math.max(...xs)) / 2;
  }, 0) / (detected.length || 1);
  const boxes = detected.map(item => {
    const xs = item.poly.map(point => point[0] ?? 0);
    const rawY = item.poly.map(point => point[1] ?? 0);
    const [a,b,c,d] = item.poly;
    const slope = a && b && c && d && item.poly.length === 4
      ? (b[1]! - a[1]! + c[1]! - d[1]!) / (b[0]! - a[0]! + c[0]! - d[0]!) : 0;
    const tilt = Math.abs(slope) < 0.35 ? slope : 0;
    const ys = item.poly.map(point => (point[1] ?? 0) - ((point[0] ?? 0) - mid) * tilt);
    return { text: item.text.trim().replace(/\s+/g, ' '), score: Math.max(0, Math.min(100, item.score * 100)),
      left: Math.min(...xs), right: Math.max(...xs), centerY: (Math.min(...rawY) + Math.max(...rawY)) / 2,
      top: Math.min(...ys), bottom: Math.max(...ys) };
  }).sort((a, b) => (a.top + a.bottom) - (b.top + b.bottom) || a.left - b.left);
  const pairs = columnPairs(boxes);
  const reserved = new Set(pairs.values());
  const rows: (typeof boxes)[] = [];
  for (const box of boxes) {
    if (reserved.has(box)) continue;
    const price = pairs.get(box);
    if (price) { rows.push([box, price]); continue; }
    const row = rows.find(parts => {
      const first = parts[0]!;
      if (pairs.has(first)) return false;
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
  recognize(input: ReceiptInput, options?: { rotateAuto?: boolean; detectStrip?: boolean }, output?: { text?: boolean; tsv?: boolean }): Promise<{ data: { text: string; confidence: number; tsv?: string | null } }>;
  terminate(): Promise<unknown>;
};

async function normalizedImage(input: ReceiptInput, detectStrip = false): Promise<HTMLCanvasElement> {
  const image = input instanceof HTMLCanvasElement ? input : await new Promise<HTMLImageElement>((resolve, reject) => {
    const url = typeof input === 'string' ? input : URL.createObjectURL(input);
    const el = new Image();
    const cleanup = () => { if (typeof input !== 'string') URL.revokeObjectURL(url); };
    el.onload = () => { cleanup(); resolve(el); };
    el.onerror = () => { cleanup(); reject(new Error('Receipt image could not be decoded.')); };
    el.src = url;
  });
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Receipt image preparation unavailable.');
  let left = 0, width = image.width;
  if (detectStrip && image.height >= image.width && image.width >= 400 && image.height <= image.width * 4) {
    canvas.width = 400;
    canvas.height = Math.round(400 * image.height / image.width);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const crop = stripBounds(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
    if (crop) {
      left = Math.floor(crop.start * image.width);
      width = Math.ceil(crop.width * image.width);
    }
  }
  const scale = Math.min(1, 2400 / Math.max(width, image.height), Math.sqrt(4_000_000 / (width * image.height)));
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, left, 0, width, image.height, 0, 0, canvas.width, canvas.height);
  return canvas;
}

// Transport protocol from the pinned PaddleOCR.js 0.4.2 SDK worker.
// Keep the browser entry (and its OpenCV import) out of the finance page.
type WorkerReply = { kind: string; requestId: number; status: string; payload?: unknown; error?: { message?: string } };
export async function createPaddleReceiptEngine(): Promise<ReceiptEngine> {
  const base = new URL('./paddle-ocr/', document.baseURI);
  const worker = new Worker(new URL('sdk/receipt-worker.js', base), { type: 'module' });
  let nextId = 0;
  let closed = false;
  const pending = new Map<number, { resolve: (payload: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  function close(error = new Error('OCR worker closed.')) {
    if (closed) return;
    closed = true;
    worker.terminate();
    for (const job of pending.values()) { clearTimeout(job.timer); job.reject(error); }
    pending.clear();
  }
  worker.onmessage = (event: MessageEvent<WorkerReply>) => {
    const reply = event.data;
    if (reply.kind !== 'worker-transport-response') return;
    const job = pending.get(reply.requestId);
    if (!job) return;
    pending.delete(reply.requestId);
    clearTimeout(job.timer);
    if (reply.status === 'success') job.resolve(reply.payload);
    else job.reject(new Error(reply.error?.message || 'OCR worker request failed.'));
  };
  worker.onerror = event => close(new Error(event.message || 'OCR worker could not load.'));
  worker.onmessageerror = () => close(new Error('OCR worker response could not be decoded.'));
  function request(type: 'init' | 'predict', payload: unknown, transfer: Transferable[] = []) {
    return new Promise<unknown>((resolve, reject) => {
      if (closed) { reject(new Error('OCR worker closed.')); return; }
      const requestId = ++nextId;
      const timer = setTimeout(() => close(new Error('OCR worker timed out.')), 60000);
      pending.set(requestId, { resolve, reject, timer });
      try {
        worker.postMessage({ kind: 'worker-transport-request', requestId, type, payload }, transfer);
      } catch (error) { close(error instanceof Error ? error : new Error('OCR worker request failed.')); }
    });
  }
  const det = 'PP-OCRv6_small_det';
  const rec = 'PP-OCRv6_small_rec';
  try {
    await request('init', { options: {
      pipelineConfig: {
        modelSelection: { textDetectionModelName: det, textRecognitionModelName: rec },
        assets: { det: { url: new URL(det + '.tar', base).href }, rec: { url: new URL(rec + '.tar', base).href } },
        runtimeDefaults: {}, textDetectionBatchSize: 1, textRecognitionBatchSize: 2, pipelineBatchSize: 1, warnings: [],
      },
      ortOptions: { backend: 'wasm', numThreads: 1, wasmPaths: base.href, disableWasmProxy: true },
    } });
  } catch (error) { close(); throw error; }
  return {
    async recognize(input, options) {
      const canvas = await normalizedImage(input, options?.detectStrip);
      let bitmap: ImageBitmap | undefined;
      try {
        bitmap = await createImageBitmap(canvas);
        canvas.width = canvas.height = 0;
        const result = await request('predict', { sources: [{ kind: 'imageBitmap', imageBitmap: bitmap }], params: { textDetLimitSideLen: 1600, textDetLimitType: 'max', textDetBoxThresh: 0.4, textRecScoreThresh: 0 } }, [bitmap]) as { items: Item[] }[];
        return { data: paddleReading(result[0]?.items ?? []) };
      } finally { bitmap?.close(); canvas.width = canvas.height = 0; }
    },
    async terminate() { close(); },
  };
}
