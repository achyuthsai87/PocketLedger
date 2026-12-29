/// <reference types="vite/client" />
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = workerUrl;

export async function readPdf(
  file: File,
  recognize: (canvas: HTMLCanvasElement) => Promise<string>,
  progress: (status: string) => void,
) {
  // Render via the main canvas path. WebKit can otherwise return an empty
  // scan for large image-only PDFs even when page.render resolves.
  const task = getDocument({ isOffscreenCanvasSupported: false, isImageDecoderSupported: false, data: new Uint8Array(await file.arrayBuffer()) });
  const pages: string[] = [];
  const uncertain: number[] = [];
  try {
    const pdf = await task.promise;
    for (let index = 1; index <= pdf.numPages; index++) {
      progress('Reading page ' + index + ' of ' + pdf.numPages + '…');
      const page = await pdf.getPage(index);
      const canvas = document.createElement('canvas');
      try {
        const content = await page.getTextContent();
        let text = '';
        for (const item of content.items) {
          if (!('str' in item)) continue;
          text += item.str + (item.hasEOL ? '\n' : ' ');
        }
        // Scans sometimes include just a selectable page number or header.
        if (!/\d+[.,]\d{2}\b/.test(text) || !/\p{L}/u.test(text) || text.includes('\uFFFD')) {
          const size = page.getViewport({ scale: 1 });
          const scale = Math.min(3, Math.sqrt(4_000_000 / (size.width * size.height)), 4096 / Math.max(size.width, size.height));
          const viewport = page.getViewport({ scale });
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          await page.render({ canvas, viewport }).promise;
          const scanned = await recognize(canvas);
          if (scanned.trim()) text = scanned;
          else uncertain.push(index);
        }
        if (text.trim()) pages.push(text.trim());
      } finally {
        canvas.width = canvas.height = 0;
        page.cleanup();
      }
    }
    // PDF pages have fixed boundaries. Never delete legitimate repeated rows.
    return { text: pages.join('\n'), uncertain, count: pdf.numPages };
  } finally {
    await task.destroy();
  }
}