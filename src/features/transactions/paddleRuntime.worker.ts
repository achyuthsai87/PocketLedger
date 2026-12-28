// The OCR SDK is loaded only inside this network-served module worker.
// Do not import it into the finance page: OpenCV may use dynamic evaluation.
import { PaddleOCR } from '@paddleocr/paddleocr-js';

type Request = { id: number; type: 'init' | 'predict'; base: string; image?: ImageData };
let engine: Awaited<ReturnType<typeof PaddleOCR.create>> | undefined;
self.onmessage = async (event: MessageEvent<Request>) => {
  const { id, type, base, image } = event.data;
  try {
    if (type === 'init') {
      const det = 'PP-OCRv6_small_det';
      const rec = 'PP-OCRv6_small_rec';
      engine = await PaddleOCR.create({
        textDetectionModelName: det,
        textRecognitionModelName: rec,
        textDetectionModelAsset: { url: new URL(det + '.tar', base).href },
        textRecognitionModelAsset: { url: new URL(rec + '.tar', base).href },
        worker: false,
        textDetectionBatchSize: 1,
        textRecognitionBatchSize: 2,
        ortOptions: { backend: 'wasm', numThreads: 1, wasmPaths: base, proxy: false },
      });
      self.postMessage({ id });
    } else {
      if (!engine || !image) throw new Error('OCR worker has not initialized.');
      const [result] = await engine.predict(image, { textDetLimitSideLen: 1600, textDetLimitType: 'max', textDetBoxThresh: 0.4, textRecScoreThresh: 0 });
      self.postMessage({ id, items: result?.items ?? [] });
    }
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};
