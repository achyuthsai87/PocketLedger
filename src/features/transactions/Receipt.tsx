import { ReceiptCrop } from './ReceiptCrop';
import { createPortal } from 'react-dom';
import { useUI } from '@/app/ui';
import { useModalLayer } from '@/app/modalLayer';
import { useBackDismiss } from '@/app/backDismiss';
import { requestCamera } from './receiptStream';
import { ReceiptReview } from './ReceiptReview';
import './receiptFlow.css';
import { scoredReading, type LineScore, type Reading } from '@/domain/receiptConfidence';
import { softFocus } from '@/domain/receiptFocus';
import { enhanceCanvas } from './receiptContrast';
import { ReceiptCamera } from './ReceiptCamera';
import { confirmedTotalRetry, needsPriceRetry, priceCorrection } from '@/domain/receiptRetry';
import { checkBill } from '@/domain/receiptBill';
import { improveReading } from '@/domain/receiptImage';
import { joinReceipt, receiptDraft } from '@/domain/receiptScan';
import { Paperclip, Plus, X } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';

const maxBytes = 24_000;

class ReceiptError extends Error {}

export function receiptError(error: unknown) {
  return error instanceof ReceiptError ? error.message : 'Couldn’t prepare the photo. Please try again.';
}

async function loadPhoto(file: File): Promise<HTMLImageElement | ImageBitmap> {
  const url = URL.createObjectURL(file);
  try {
    // Wait for the actual load event. Some browsers reject decode() on usable photos.
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = url;
    });
  } catch {
    try {
      return await createImageBitmap(file);
    } catch {
      throw new ReceiptError('Couldn’t open this image. Try a JPEG or PNG copy.');
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function checkFocus(file: File) {
  const image = await loadPhoto(file);
  const canvas = document.createElement('canvas');
  try {
    const scale = Math.min(1, 1280 / Math.max(image.width, image.height));
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return softFocus(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
  } finally {
    canvas.width = canvas.height = 0;
    if ('close' in image) image.close();
  }
}

async function retryPhoto(file: File, recognize: (canvas: HTMLCanvasElement) => Promise<Reading>) {
  const image = await loadPhoto(file);
  const canvas = document.createElement('canvas');
  try {
    // Bound temporary pixel buffers on phones. The first pass uses the original.
    const scale = Math.min(1, Math.sqrt(4_000_000 / (image.width * image.height)));
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new ReceiptError('Image enhancement unavailable.');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    await enhanceCanvas(canvas);
    return await recognize(canvas);
  } finally {
    canvas.width = canvas.height = 0;
    if ('close' in image) image.close();
  }
}

function jpeg(canvas: HTMLCanvasElement, quality: number) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob?.type === 'image/jpeg' && blob.size) resolve(blob);
      else reject(new ReceiptError('Couldn’t encode the photo. Try a smaller image.'));
    }, 'image/jpeg', quality);
  });
}

function asDataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function compressReceipt(file: File) {
  const image = await loadPhoto(file);
  const canvas = document.createElement('canvas');
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new ReceiptError('Not enough memory to resize this photo. Try a smaller image.');
    const width = 'naturalWidth' in image ? image.naturalWidth : image.width;
    const height = 'naturalHeight' in image ? image.naturalHeight : image.height;
    const longest = Math.max(width, height);
    // Dense photos can still exceed the sync limit below 600px. Keep reducing
    // dimensions, always drawing from the original to avoid accumulated blur.
    for (let edge = Math.min(1800, longest); edge > 0; edge = Math.floor(edge * 0.82)) {
      canvas.width = Math.max(1, Math.round(width * edge / longest));
      canvas.height = Math.max(1, Math.round(height * edge / longest));
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      const compact = await jpeg(canvas, 0.39);
      if (compact.size > maxBytes) continue;
      for (const quality of [0.84, 0.68, 0.51]) {
        const candidate = await jpeg(canvas, quality);
        if (candidate.size <= maxBytes) return asDataUrl(candidate);
      }
      return asDataUrl(compact);
    }
    throw new ReceiptError('Couldn’t compress this photo to 24 KB. Try cropping the receipt.');
  } finally {
    canvas.width = canvas.height = 0;
    if ('close' in image) image.close();
  }
}

export function PhotoPreview({ photo, shared }: { photo: File | string; shared?: boolean }) {
  const image = useRef<HTMLImageElement>(null);
  useLayoutEffect(() => {
    const url = typeof photo === 'string' ? photo : URL.createObjectURL(photo);
    if (image.current) image.current.src = url;
    return () => {
      if (typeof photo !== 'string') URL.revokeObjectURL(url);
    };
  }, [photo]);
  return <img ref={image} loading="lazy" alt={shared ? 'Shared receipt' : 'Receipt preview'} className={shared ? 'max-h-32' : 'w-full'} />;
}

export function Receipt({ photos, saving, change, working }: {
  working: (busy: boolean) => void;
  photos: (File | string)[];
  saving: boolean;
  change: (photos: (File | string)[]) => void;
}) {
  const [status, setStatus] = useState('');
  const value = photos[0];
  const replace = typeof value === 'string';
  function move(index: number, offset: number) {
    const next = photos.slice();
    next.splice(index + offset, 0, ...next.splice(index, 1));
    change(next);
  }
  async function read(files: File[], index?: number) {
    // Validate replacements before discarding a working photo.
    if (index !== undefined && files[0]) {
      working(true);
      try {
        const image = await loadPhoto(files[0]);
        if ('close' in image) image.close();
      } catch (error) {
        setStatus(receiptError(error));
        return;
      } finally {
        working(false);
      }
    }
    const next = photos.slice();
    if (index === undefined) next.push(...files);
    else next.splice(index, 1, ...files);
    setStatus('');
    change(next);
  }
  return <>
    <label className="entry-attach overflow-hidden">
      <Paperclip aria-hidden className="size-4" />
      {value ? (replace ? 'Replace attachment' : 'Add photos') : 'Add attachment'}
      <Plus aria-hidden className="ml-auto size-5" />
      <input multiple={!replace} type="file" accept="image/*" disabled={saving}
        aria-label={value ? (replace ? 'Replace attachment' : 'Add photos') : 'Add attachment'}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        onChange={e => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length) void read(files, replace ? 0 : undefined);
        }} />
    </label>
    {status && <p role="status" className="muted px-4 pb-3 text-sm">{status}</p>}
    {value && <fieldset className="space-y-2 p-3" disabled={saving}>
      <legend className="sr-only">Receipt</legend>
      {photos.map((photo, i) => (
        <div key={i} className="space-y-2">
          <details>
            <summary>{photos.length === 1 ? 'Check photo' : 'Photo ' + (i + 1)}
              <span className="muted text-sm"> · {typeof photo === 'string' ? 'Saved copy' : 'Original'}</span>
            </summary>
            <PhotoPreview photo={photo} />
          </details>
          <div className="flex flex-wrap gap-2">
            {i > 0 && <button type="button" className="btn" onClick={() => move(i, -1)}>Move up</button>}
            {i + 1 < photos.length && <button type="button" className="btn" onClick={() => move(i, 1)}>Move down</button>}
            <label className="btn relative overflow-hidden">Replace
              <input type="file" accept="image/*" aria-label={'Replace photo ' + (i + 1)}
                className="absolute inset-0 h-full w-full opacity-0" onChange={e => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void read([file], i);
                }} />
            </label>
            <button type="button" className="btn text-bad" onClick={() => change(photos.filter((_, j) => j !== i))}>Remove</button>
          </div>
        </div>
      ))}
    </fieldset>}
  </>;
}

export function ReceiptScanner({ initial, accountId }: { accountId?: string; initial: ReturnType<typeof requestCamera> }) {
  const { closeSheet, openSheet } = useUI();
  const ref = useRef<HTMLDivElement>(null);
  useModalLayer(ref, true, closeSheet);
  useBackDismiss(true, closeSheet);
  const [camera, setCamera] = useState<typeof initial | null>(initial);
  const [photos, setPhotos] = useState<File[]>([]);
  const [cropping, setCropping] = useState(false);
  const [page, setPage] = useState(0);
  const [scores, setScores] = useState<LineScore[]>([]);
  const [review, setReview] = useState('');
  const [status, setStatus] = useState('');
  const focus = useRef(new WeakMap<File, boolean>());
  const cache = useRef(new WeakMap<File, Reading>());
  const [scanning, setScanning] = useState(false);
  const [language, setLanguage] = useState('eng');

  const active = useRef<import('./paddleReceipt').ReceiptEngine | undefined>(undefined);
  useLayoutEffect(() => () => {
    void active.current?.terminate();
    active.current = undefined;
  }, []);
  async function startWorker() {
    if (!ref.current) throw new Error('Closed');
    const worker = await createReader();
    if (!ref.current) {
      await worker.terminate();
      throw new Error('Closed');
    }
    active.current = worker;
    return worker;
  }
  async function release() {
    const worker = active.current;
    active.current = undefined;
    await worker?.terminate();
  }
  async function createReader(): Promise<import('./paddleReceipt').ReceiptEngine> {
    if (language !== 'eng+hin') {
      setStatus('Preparing scanner…');
      const { createPaddleReceiptEngine } = await import('./paddleReceipt');
      return createPaddleReceiptEngine();
    }
    // Hindi scans retain the existing engine until a compatible model is validated.
    const { createWorker, OEM } = await import('tesseract.js');
    const base = new URL('./ocr/', document.baseURI).href;
    return createWorker(language, OEM.LSTM_ONLY, {
        workerBlobURL: false,
        workerPath: base + 'worker.min.js',
        corePath: base + 'tesseract-core-lstm.wasm.js',
        langPath: base,
      });
  }
  async function scanPdf(file: File) {
    setCamera(null);
    setPhotos([]);
    setScanning(true);
    setStatus('Opening PDF on this device…');
    let worker: Awaited<ReturnType<typeof startWorker>> | undefined;
    try {
      const pdfScores: LineScore[] = [];
      const { readPdf } = await import('./receiptPdf');
      const result = await readPdf(file, async canvas => {
        worker ??= await startWorker();
        setStatus('Reading PDF page…');
        const reader = worker;
        const scan = async (detectStrip: boolean) => scoredReading((await reader.recognize(canvas,
          language === 'eng+hin' ? { rotateAuto: true } : { detectStrip }, { text: true, tsv: true })).data);
        const first = await scan(true);
        const data = await improveReading(first, async () => {
          await enhanceCanvas(canvas);
          const retry = await scan(false);
          const before = receiptDraft(first.text);
          const after = receiptDraft(retry.text);
          if ((before.amount && before.amount !== after.amount) ||
              (before.date && before.date !== after.date)) return first;
          return retry;
        });
        pdfScores.push(...(data.scores ?? []));
        return data.text;
      }, setStatus);
      setScores(pdfScores);
      setReview(result.text);
      setStatus(result.uncertain.length ? 'Check pages ' + result.uncertain.join(', ') + '. Some text was unreadable.' : '');
    } catch (error) {
      setStatus(error instanceof Error && error.name === 'PasswordException'
        ? 'Choose an unlocked copy of the PDF.' : 'Could not read this PDF. Try a different copy or photos.');
    } finally {
      setScanning(false);
      await release();
    }
  }
  async function scan(photos: File[]) {
    setCamera(null);
    setPhotos(photos);
    setPage(0);
    setScanning(true);
    setStatus('Reading receipt on this device…');
    try {
      let worker: Awaited<ReturnType<typeof startWorker>> | undefined;
      const engine = async () => worker ??= await startWorker();
      try {
        const photoScores: LineScore[] = [];
        let revisedTotal = false;
        let revisedPrice = '';
        const parts: string[] = [];
        const retries: string[] = [];
        const blurred: number[] = [];
        const uncertain: number[] = [];
        for (const [index, photo] of photos.entries()) {
          if (!ref.current) return;
          setPage(index);
          const progress = 'Reading photo ' + (index + 1) + ' of ' + photos.length + '…';
          setStatus(progress);
          const file = photo;
          if (!focus.current.has(file)) focus.current.set(file, await checkFocus(file).catch(() => false));
          if (focus.current.get(file)) blurred.push(index + 1);
          let reading = cache.current.get(file);
          if (!reading) {
            const reader = await engine();
            setStatus(progress);
            const { data } = await reader.recognize(photo, language === 'eng+hin' ? {} : { detectStrip: true }, { text: true, tsv: true });
            const original = scoredReading(data);
            const fields = receiptDraft(original.text);
            const unreadableTotal = photos.length === 1 && !fields.amount;
            const brokenDate = !fields.date && /\b\d{4}[-/.]\d{2}/.test(original.text);
            const mismatch = photos.length === 1 && !!fields.amount &&
              checkBill(original.text, fields.amount).totalMismatch;
            const initial = unreadableTotal || brokenDate || mismatch ? { ...original, confidence: 0 } : original;
            reading = await improveReading(initial, () => {
              setStatus('Checking perspective and contrast for photo ' + (index + 1) + '…');
              return retryPhoto(file, async canvas => {
                const result = await (await engine()).recognize(canvas, { rotateAuto: true }, { text: true, tsv: true });
                const next = receiptDraft(result.data.text);
                if (original.text && fields.amount && next.amount !== fields.amount) {
                  if (photos.length !== 1 || result.data.confidence < 80 ||
                      !confirmedTotalRetry(original.text, result.data.text)) return original;
                }
                if (original.text && (unreadableTotal || brokenDate || mismatch)) {
                  if (result.data.confidence < 80 || (unreadableTotal && !next.amount)
                    || (brokenDate && !next.date)
                    || (mismatch && checkBill(result.data.text, next.amount).warnings.length > 0)
                    || (fields.date && next.date !== fields.date)) return original;
                }
                const enhanced = scoredReading(result.data);
                if (fields.amount && fields.amount !== next.amount) enhanced.revisedTotal = true;
                if (mismatch && !brokenDate && needsPriceRetry(original.text)) {
                  const fix = priceCorrection(original.text, enhanced.text);
                  if (fix) return { ...original, text: fix.corrected, revisedPrice: fix.replacement };
                }
                return enhanced;
              });
            });
            if (reading === initial) reading = original;
            // Auto deskew handles small angles only. Try quarter turns
            // when neither the original nor the enhanced scan found a field.
            const parsed = receiptDraft(reading.text);
            if (reading.text && !parsed.amount && !parsed.date && reading.confidence < 80) {
              setStatus('Checking orientation of photo ' + (index + 1) + '…');
              const source = await loadPhoto(file).catch(() => undefined);
              if (source) {
                const canvas = document.createElement('canvas');
                try {
                  const scale = Math.min(1, 1800 / Math.max(source.width, source.height));
                  const w = Math.round(source.width * scale), h = Math.round(source.height * scale);
                  for (const turn of [2, 1, 3]) {
                    canvas.width = turn === 2 ? w : h;
                    canvas.height = turn === 2 ? h : w;
                    const ctx = canvas.getContext('2d');
                    if (!ctx) break;
                    ctx.translate(canvas.width / 2, canvas.height / 2);
                    ctx.rotate(turn * Math.PI / 2);
                    ctx.drawImage(source, -w / 2, -h / 2, w, h);
                    const result = await (await engine()).recognize(canvas, {}, { text: true, tsv: true });
                    const candidate = scoredReading(result.data);
                    const fields = receiptDraft(candidate.text);
                    if (candidate.confidence >= 80 && (fields.amount || fields.date)) {
                      reading = candidate;
                      break;
                    }
                  }
                } catch {
                  // Keep the prior result for manual review.
                } finally {
                  canvas.width = canvas.height = 0;
                  if ('close' in source) source.close();
                }
              }
            }
            if (!reading.text) {
              setStatus((blurred.includes(index + 1) ? 'Image may be blurry. ' : '') + 'Couldn’t read photo ' + (index + 1) + '. Replace it or try again.');
              return;
            }
            cache.current.set(file, reading);
          }
          if (reading.confidence < 80) uncertain.push(index + 1);
          if (reading.revisedPrice) revisedPrice = reading.revisedPrice;
          if (reading.revisedTotal) revisedTotal = true;
          photoScores.push(...(reading.scores ?? []));
          parts.push(reading.text);
          let alternate = reading.text;
          if (needsPriceRetry(reading.text)) {
            setStatus('Checking unclear prices in photo ' + (index + 1) + '…');
            alternate = await retryPhoto(file, async canvas => {
              const { data } = await (await engine()).recognize(canvas, { rotateAuto: true });
              return { text: data.text, confidence: data.confidence };
            }).then(result => result.text.trim() || alternate).catch(() => alternate);
          }
          retries.push(alternate);
        }
        const blurWarning = blurred.length ? 'Possible blur in photo ' + blurred.join(', ') + '. Check small print or retake. ' : '';
        const priceWarning = revisedPrice ? 'Check the price from the second scan for ' + revisedPrice + '. ' : '';
        const warning = priceWarning + (revisedTotal ? 'The two scans read different totals. Check the suggested amount against the receipt. ' : '') + blurWarning + (uncertain.length ? 'Low confidence. Check or retake photo(s) ' + uncertain.join(', ') + '. ' : '');
        const joined = joinReceipt(parts);
        const correction = retries.some((row, i) => row !== parts[i])
          ? priceCorrection(joined.text, joinReceipt(retries).text) : undefined;
        setScores(photoScores);
        setReview(correction?.corrected ?? joined.text);
        setStatus(warning + (correction ? 'Check the revised price for ' + correction.replacement + '. ' : '') + joined.warnings.join(' '));
      } finally {
        await release();
      }
    } catch (error) {
      if (!ref.current) return;
      // Runtime diagnostics only; never log recognized receipt text or images.
      const detail = error instanceof Error ? error.message : String(error);
      console.warn('Receipt OCR runtime failure:', detail);
      setStatus('Try another photo or enter the expense manually.');
    } finally {
      setScanning(false);
    }
  }

  function retake(append = false) {
    setCamera(requestCamera());
    if (!append) setPhotos([]);
    setReview('');
    setStatus('');
  }
  const cropButton = photos.length === 1 && <button onClick={() => setCropping(true)}>Crop and rescan</button>;
  const draft = receiptDraft(review);
  const usable = review && (draft.amount || draft.date || checkBill(review, draft.amount).itemCount);
  return createPortal(<div data-overlay="">
    <div ref={ref} role="dialog" aria-modal="true" aria-label="Scan receipt" tabIndex={-1} className="scan-flow">
      {cropping && photos[0] && <ReceiptCrop photo={photos[0]} cancel={() => setCropping(false)}
        apply={file => { setCropping(false); setReview(''); void scan([file]); }}/> }
      {camera ? <ReceiptCamera request={camera} close={closeSheet} language={language}
        setLanguage={value => { cache.current = new WeakMap(); setLanguage(value); }}
        capture={files => void scan([...photos, ...files])} pdf={scanPdf}/> :
      scanning ? <>
        {photos[page] && <PhotoPreview photo={photos[page]} />}
        <div className="scan-guide"><div className="scan-line"/></div>
        <div className="scan-hint">Reading receipt</div>
        <div className="scan-controls" role="status">
          <p>{photos.length ? '✓ Photo ready' : '✓ PDF selected'}</p>
          <strong>{status}</strong>
          <button onClick={closeSheet}>Cancel</button>
        </div>
      </> : usable ? <ReceiptReview text={review} scores={scores} warning={status}
        crop={cropButton} retake={() => retake()} append={photos.length ? () => retake(true) : undefined}
        proceed={fields => openSheet({kind:'entry', init:{mode:'expense', receiptPhotos:photos, ...fields, accountId}})}>
        {photos.map((photo, i) => <PhotoPreview key={i} photo={photo}/>)}
      </ReceiptReview> : <div className="scan-failure">
        <button aria-label="Close" onClick={closeSheet}><X/></button>
        <h2>Couldn’t read the receipt</h2>
        <p role="alert">{status || 'Try a closer photo in even light.'}</p>
        {cropButton}
        {photos.length > 0 && <button onClick={() => retake(true)}>Add next section</button>}
        <button onClick={() => retake()}>Retake</button>
        <button onClick={() => openSheet({kind:'entry',init:{mode:'expense',receiptPhotos:photos,accountId}})}>Enter manually</button>
      </div>}
    </div>
  </div>, document.body);
}
