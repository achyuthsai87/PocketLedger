import { uncertainPrices, scoredReading, fieldChecks, type LineScore, type Reading } from '@/domain/receiptConfidence';
import { softFocus } from '@/domain/receiptFocus';
import { enhanceCanvas } from './receiptContrast';
import { ReceiptCamera } from './ReceiptCamera';
import { confirmedTotalRetry, needsPriceRetry, priceCorrection } from '@/domain/receiptRetry';
import { checkBill, displayAmount } from '@/domain/receiptBill';
import { improveReading } from '@/domain/receiptImage';
import { joinReceipt, merchantAlternative, receiptDraft } from '@/domain/receiptScan';
import { Paperclip, Plus } from 'lucide-react';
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

export function Receipt({
  focusScanner,
  photos,
  saving,
  change,
  working,
  suggest,
}: {
  focusScanner: boolean;
  suggest?: (draft: ReturnType<typeof receiptDraft>) => void;
  photos: (File | string)[];
  saving: boolean;
  change: (photos: (File | string)[]) => void;
  working: (busy: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const focusOnMount = useRef(focusScanner);
  useLayoutEffect(() => {
    if (!focusOnMount.current) return;
    const frame = requestAnimationFrame(() => input.current?.scrollIntoView({ block: 'center' }));
    return () => cancelAnimationFrame(frame);
  }, []);
  const value = photos[0];
  const [camera, setCamera] = useState(false);
  const [retryText, setRetryText] = useState('');
  const [scores, setScores] = useState<LineScore[]>([]);
  const [shown, setShown] = useState(50);
  const editor = useRef<HTMLTextAreaElement>(null);
  const [review, setReview] = useState('');
  const [status, setStatus] = useState('');
  const focus = useRef(new WeakMap<File, boolean>());
  const cache = useRef(new WeakMap<File, Reading>());
  function update(next: (File | string)[]) {
    setReview('');
    setStatus('');
    setRetryText('');
    change(next);
  }
  function move(index: number, offset: number) {
    const next = photos.slice();
    next.splice(index + offset, 0, ...next.splice(index, 1));
    update(next);
  }
  const [scanning, setScanning] = useState(false);
  const [language, setLanguage] = useState('eng');
  async function startWorker(): Promise<import('./paddleReceipt').ReceiptEngine> {
    if (language !== 'hin') {
      setStatus('Preparing PaddleOCR on this device…');
      const { createPaddleReceiptEngine } = await import('./paddleReceipt');
      return createPaddleReceiptEngine();
    }
    // Hindi retains the existing engine until a compatible model is validated.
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
    setShown(50);
    setScanning(true);
    working(true);
    setStatus('Opening PDF on this device…');
    let worker: Awaited<ReturnType<typeof startWorker>> | undefined;
    try {
      const pdfScores: LineScore[] = [];
      const { readPdf } = await import('./receiptPdf');
      const result = await readPdf(file, async canvas => {
        worker ??= await startWorker();
        const reader = worker;
        const scan = async (detectStrip: boolean) => scoredReading((await reader.recognize(canvas,
          language === 'hin' ? { rotateAuto: true } : { detectStrip }, { text: true, tsv: true })).data);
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
      setRetryText('');
      setStatus(!result.text ? 'No readable receipt found.' : result.uncertain.length
        ? 'Check unreadable pages ' + result.uncertain.join(', ') + ' before applying.'
        : 'Read ' + result.count + ' page(s). Check all lines. The PDF is not attached.');
    } catch (error) {
      setStatus(error instanceof Error && error.name === 'PasswordException'
        ? 'Choose an unlocked copy of the PDF.' : 'Could not read this PDF. Try a different copy or photos.');
    } finally {
      working(false);
      setScanning(false);
      await worker?.terminate();
    }
  }
  async function scan() {
    if (!value || !suggest) return;
    setShown(50);
    setScanning(true);
    working(true);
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
          setStatus('Reading photo ' + (index + 1) + ' of ' + photos.length + '…');
          const file = typeof photo === 'string' ? undefined : photo;
          if (file) {
            if (!focus.current.has(file)) focus.current.set(file, await checkFocus(file).catch(() => false));
            if (focus.current.get(file)) blurred.push(index + 1);
          }
          let reading = file && cache.current.get(file);
          if (!reading) {
            const { data } = await (await engine()).recognize(photo, language === 'hin' ? {} : { detectStrip: true }, { text: true, tsv: true });
            const original = scoredReading(data);
            const fields = receiptDraft(original.text);
            const unreadableTotal = photos.length === 1 && !fields.amount;
            const brokenDate = !fields.date && /\b\d{4}[-/.]\d{2}/.test(original.text);
            const mismatch = photos.length === 1 && !!fields.amount &&
              checkBill(original.text, fields.amount).totalMismatch;
            const initial = unreadableTotal || brokenDate || mismatch ? { ...original, confidence: 0 } : original;
            reading = file ? await improveReading(initial, () => {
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
            }) : original;
            if (reading === initial) reading = original;
            // Auto deskew handles small angles only. Try quarter turns
            // when neither the original nor the enhanced scan found a field.
            const parsed = receiptDraft(reading.text);
            if (file && reading.text && !parsed.amount && !parsed.date && reading.confidence < 80) {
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
            if (file) cache.current.set(file, reading);
          }
          if (reading.confidence < 80) uncertain.push(index + 1);
          if (reading.revisedPrice) revisedPrice = reading.revisedPrice;
          if (reading.revisedTotal) revisedTotal = true;
          photoScores.push(...(reading.scores ?? []));
          parts.push(reading.text);
          let alternate = reading.text;
          if (file && needsPriceRetry(reading.text)) {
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
        const draft = receiptDraft(parts[0]!);
        const checkName = merchantAlternative(draft.merchant);
        if (parts.length === 1 && !warning && !checkName && !checkBill(parts[0]!, draft.amount).rows.length) {
          suggest(draft);
          setStatus(draft.amount ? 'Check the suggested fields before saving.' : 'Check the total manually.');
        } else {
          const joined = joinReceipt(parts);
          setRetryText(retries.some((row, i) => row !== parts[i]) ? joinReceipt(retries).text : '');
          setScores(photoScores);
          setReview(joined.text);
          setStatus(warning + (checkName ? 'Check the merchant spelling. ' : '') + joined.warnings.join(' ') || 'Edit the receipt text to correct any rows before applying.');
        }
      } finally {
        await worker?.terminate();
      }
    } catch (error) {
      // Runtime diagnostics only; never log recognized receipt text or images.
      const detail = error instanceof Error ? error.message : String(error);
      console.warn('Receipt OCR runtime failure:', detail);
      setStatus('Receipt reader failed to start or process the image. Try again online, or enter the receipt manually.');
    } finally {
      working(false);
      setScanning(false);
    }
  }
  async function read(files: File[], index?: number) {
    // Validate replacements before discarding a working photo or edited OCR.
    if (index !== undefined && files[0]) {
      working(true);
      setScanning(true);
      try {
        const image = await loadPhoto(files[0]);
        if ('close' in image) image.close();
      } catch (error) {
        setStatus(receiptError(error));
        return;
      } finally {
        setScanning(false);
        working(false);
      }
    }
    const next = photos.slice();
    if (index === undefined) next.push(...files);
    else next.splice(index, 1, ...files);
    update(next);
  }
  const preview = receiptDraft(review);
  const bill = checkBill(review, preview.amount);
  const uncertainLines = uncertainPrices(review, scores);
  const checks = fieldChecks(review, scores, bill.warnings.length > 0, preview);
  const alternative = merchantAlternative(preview.merchant);
  const correction = retryText ? priceCorrection(review, retryText) : undefined;
  const busy = scanning || saving || camera;
  return <>
    {suggest && <div className="flex flex-wrap items-center gap-2 p-3">
      <label>Scan language <select className="bg-transparent" disabled={busy || !!review} value={language}
        onChange={e => {
          cache.current = new WeakMap();
          setLanguage(e.target.value);
        }}>
        <option value="eng">English</option>
        <option value="eng+hin">हिन्दी + English</option>
        <option value="spa+eng">Español + English</option>
      </select></label>
      {!value && !review && <label className="btn relative overflow-hidden">Read PDF
        <input aria-label="Read PDF" type="file" accept=".pdf,application/pdf" disabled={busy}
          className="absolute inset-0 h-full w-full opacity-0" onChange={e => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void scanPdf(file);
          }} />
      </label>}
    </div>}
    {suggest && !review && (camera ? <ReceiptCamera finish={file => {
      setCamera(false);
      working(false);
      if (file) void read([file]);
    }} /> : <button type="button" className="btn" disabled={busy} onClick={() => {
      working(true);
      setCamera(true);
    }}>{value ? 'Photograph next section' : 'Open camera'}</button>)}
    {/* One image input without capture lets iOS offer Library, Camera and Files directly. */}
    <label className="entry-attach overflow-hidden">
      <Paperclip aria-hidden className="size-4" />
      {value ? (suggest ? 'Add photos' : 'Replace attachment') : 'Add attachment'}
      <Plus aria-hidden className="ml-auto size-5" />
      <input ref={input} multiple={!!suggest} type="file" accept="image/*" disabled={busy || (!!review && !value)}
        aria-label={value ? (suggest ? 'Add photos' : 'Replace attachment') : 'Add attachment'}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        onChange={e => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length) void read(files, suggest ? undefined : 0);
        }} />
    </label>
    {!value && !review && status && <p role="status" className="muted px-4 pb-3 text-sm">{status}</p>}
    {(value || review) && <fieldset className="space-y-2 p-3" disabled={busy}>
      <legend className="sr-only">Receipt</legend>
      {suggest && value && <p className="muted text-sm">For angled photos, show all four corners against a dark background. Add photos from top to bottom with two or more lines in common.</p>}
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
            {suggest && <label className="btn relative overflow-hidden">Replace
              <input type="file" accept="image/*" aria-label={'Replace photo ' + (i + 1)}
                className="absolute inset-0 h-full w-full opacity-0" onChange={e => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void read([file], i);
                }} />
            </label>}
            <button type="button" className="btn text-bad" onClick={() => update(photos.filter((_, j) => j !== i))}>Remove</button>
          </div>
        </div>
      ))}
      {suggest && !review && <button type="button" className="btn" onClick={scan}>Read receipt</button>}
      {suggest && review && <>
        <button type="button" className="btn" onClick={() => { setReview(''); setStatus(''); }}>Close review</button>
        {!!uncertainLines.length && <details open>
          <summary>Check prices on {uncertainLines.length} low-confidence {uncertainLines.length === 1 ? 'line' : 'lines'}</summary>
          <div className="max-h-40 overflow-auto">
            {uncertainLines.map(({ line, number, start, end, price }) =>
              <button type="button" key={number} className="block w-full break-words py-2 text-left text-sm text-bad"
                onClick={() => {
                  editor.current?.focus();
                  editor.current?.setSelectionRange(start, end);
                }}>{price ? 'Edit price on line' : 'Edit line'} {number} · {price
                  ? <>{line.trimEnd().slice(0, -price.length)}<strong className="underline">{price}</strong></>
                  : line}</button>)}
          </div>
        </details>}
        <textarea ref={editor} aria-label="Combined receipt text" className="w-full text-base" rows={8}
          value={review} onChange={e => setReview(e.target.value)} />
        {correction && <button type="button" className="btn" onClick={() => {
          setReview(correction.corrected);
          setRetryText('');
        }}>Use second scan · {correction.row} → {correction.replacement}</button>}
        {alternative && <button type="button" className="btn" onClick={() =>
          setReview(review.replace(preview.merchant, () => alternative))}>Change {preview.merchant} to {alternative}</button>}
        {!!bill.rows.length && <details open>
          <summary>{bill.itemCount} item lines · Review only</summary>
          <ul className="max-h-56 overflow-auto py-2 text-sm">
            {bill.rows.slice(0, shown).map((row, index) => <li key={index} className="flex justify-between gap-3 py-1">
              <span className="min-w-0 break-words">{row.name}
                {row.unit !== undefined && <> · {row.quantity}{row.measure} × {displayAmount(row.unit)}</>}
              </span>
              <span className="tnum">{displayAmount(row.amount)}</span>
            </li>)}
          </ul>
          {shown < bill.rows.length && <button type="button" className="btn" onClick={() => setShown(n => n + 50)}>
            Show more rows ({shown} of {bill.rows.length})
          </button>}
          <p>Sum including adjustments · {displayAmount(bill.calculated)}</p>
        </details>}
        <div aria-live="polite" className="text-sm">
          {bill.warnings.length ? bill.warnings.map((message, i) =>
            <p key={i} className="text-bad">{message}</p>) : <p>Recognized lines add up to the printed total.</p>}
        </div>
        <dl className="space-y-1 text-sm" aria-label="Receipt field checks">
          {[
            ['Merchant', preview.merchant, checks.merchant],
            ['Receipt date', preview.date, checks.date],
            ['Suggested total', preview.amount, checks.amount],
          ].map(([name, field, check]) => <div key={name} className="flex justify-between gap-2">
            <dt className="min-w-0 break-words">{name} · {field || 'Enter manually'}</dt>
            <dd className={check === 'Check' || check === 'Missing' ? 'text-bad' : 'muted'}>{check}</dd>
          </div>)}
        </dl>
        <p className="muted text-sm">Clear OCR means the words were readable. Confirm the values. Edited or digital text may be unscored.</p>
        <button type="button" className="btn" disabled={!review.trim()} onClick={() => {
          suggest(preview);
          setReview('');
          setStatus('Only empty fields were filled. Check the amount, merchant and date before saving.');
        }}>{bill.warnings.length ? 'Use suggestions after checking' : 'Use suggestions'}</button>
      </>}
      <p role="status" className="muted text-sm">{status}</p>
    </fieldset>}
  </>;
}
