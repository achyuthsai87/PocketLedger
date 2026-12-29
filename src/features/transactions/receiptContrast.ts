import library from '@techstark/opencv-js/dist/opencv.js?url';
import workerUrl from './contrast.worker.js?url&no-inline';
import { enhanceReceipt } from '@/domain/receiptImage';
import { straighten } from '@/domain/receiptPerspective';

export async function enhanceCanvas(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  let pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const flat = straighten(pixels.data, pixels.width, pixels.height);
  if (flat) {
    canvas.width = flat.width;
    canvas.height = flat.height;
    pixels = new ImageData(flat.pixels, flat.width, flat.height);
    ctx.putImageData(pixels, 0, 0);
  }
  // Transfer the buffer. The canvas retains the pixels for offline fallback.
  let worker: Worker | undefined;
  let timeout: number | undefined;
  try {
    worker = new Worker(workerUrl);
    const active = worker;
    const enhanced = await new Promise<ImageData | null>(resolve => {
      timeout = window.setTimeout(() => resolve(null), 12000);
      active.onmessage = event => resolve(event.data);
      active.onerror = active.onmessageerror = () => resolve(null);
      active.postMessage({ library: new URL(library, location.href).href, pixels }, [pixels.data.buffer]);
    });
    if (enhanced) {
      ctx.putImageData(enhanced, 0, 0);
      return;
    }
  } catch {
    // Worker creation may fail under memory pressure.
  } finally {
    window.clearTimeout(timeout);
    worker?.terminate();
  }
  if (!pixels.data.byteLength) pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  enhanceReceipt(pixels.data, pixels.width, pixels.height);
  ctx.putImageData(pixels, 0, 0);
}
