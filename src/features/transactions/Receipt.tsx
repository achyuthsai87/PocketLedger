import { joinReceipt, receiptDraft } from '@/domain/receiptScan';
import { readCapture } from '@/domain/capture';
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

export function Receipt({
  autoPick,
  value,
  change,
  working,
  suggest,
}: {
  autoPick: boolean;
  suggest?: (draft: ReturnType<typeof readCapture>) => void;
  value?: string;
  change: (value?: string) => void;
  working: (busy: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const pickOnMount = useRef(autoPick);
  useLayoutEffect(() => {
    if (pickOnMount.current) {
      pickOnMount.current = false;
      input.current?.click();
    }
  }, []);
  type Photo = { preview: string; file?: File };
  const [photos, setPhotos] = useState<Photo[]>(value ? [{ preview: value }] : []);
  const [review, setReview] = useState('');
  const [status, setStatus] = useState('');
  const cache = useRef(new WeakMap<File, string>());
  function update(next: Photo[]) {
    setPhotos(next);
    setReview('');
    setStatus('');
    change(next[0]?.preview);
  }
  function move(index: number, offset: number) {
    const next = photos.slice();
    next.splice(index + offset, 0, ...next.splice(index, 1));
    update(next);
  }
  const [scanning, setScanning] = useState(false);
  async function scan() {
    if (!value || !suggest) return;
    setScanning(true);
    working(true);
    setStatus('Reading receipt on this device…');
    try {
      const { createWorker, OEM } = await import('tesseract.js');
      const base = new URL('./ocr/', document.baseURI).href;
      const worker = await createWorker('eng', OEM.LSTM_ONLY, {
        workerBlobURL: false,
        workerPath: base + 'worker.min.js',
        corePath: base + 'tesseract-core-lstm.wasm.js',
        langPath: base,
      });
      try {
        const parts: string[] = [];
        for (const [index, photo] of photos.entries()) {
          setStatus('Reading photo ' + (index + 1) + ' of ' + photos.length + '…');
          let text = photo.file && cache.current.get(photo.file);
          if (!text) {
            try {
              text = (await worker.recognize(photo.file ?? photo.preview)).data.text.trim();
            } catch {
              text = '';
            }
            if (!text) {
              setStatus('Couldn’t read photo ' + (index + 1) + '. Replace it or try again.');
              return;
            }
            if (photo.file) cache.current.set(photo.file, text);
          }
          parts.push(text);
        }
        if (parts.length === 1) {
          const draft = readCapture(parts[0]!);
          suggest(draft);
          setStatus(draft.amount ? 'Check the suggested fields before saving.' : 'Check the total manually.');
        } else {
          const joined = joinReceipt(parts);
          setReview(joined.text);
          setStatus(joined.warnings.join(' ') || 'Check the overlapping rows before applying.');
        }
      } finally {
        await worker.terminate();
      }
    } catch {
      setStatus('Scanning unavailable. Enter the receipt manually.');
    } finally {
      working(false);
      setScanning(false);
    }
  }
  async function read(files: File[], index?: number) {
    working(true);
    setStatus('Compressing…');
    try {
      const added: Photo[] = [];
      for (const file of files) added.push({ file, preview: await compressReceipt(file) });
      const next = photos.slice();
      if (index === undefined) next.push(...added);
      else next.splice(index, 1, ...added);
      update(next);
    } catch (error) {
      setStatus(receiptError(error));
    } finally {
      working(false);
    }
  }
  const busy = scanning || status === 'Compressing…';
  return <>
    {/* One image input without capture lets iOS offer Library, Camera and Files directly. */}
    <label className="entry-attach overflow-hidden">
      <Paperclip aria-hidden className="size-4" />
      {value ? (suggest ? 'Add photos' : 'Replace attachment') : 'Add attachment'}
      <Plus aria-hidden className="ml-auto size-5" />
      <input ref={input} multiple={!!suggest} type="file" accept="image/*" disabled={busy}
        aria-label={value ? (suggest ? 'Add photos' : 'Replace attachment') : 'Add attachment'}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        onChange={e => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length) void read(files, suggest ? undefined : 0);
        }} />
    </label>
    {!value && status && <p role="status" className="muted px-4 pb-3 text-sm">{status}</p>}
    {value && <fieldset className="space-y-2 p-3" disabled={busy}>
      <legend className="sr-only">Receipt</legend>
      {suggest && <p className="muted text-sm">Add photos from top to bottom with two or more lines in common. Only the first photo is saved. Other photos are for scanning only.</p>}
      {photos.map((photo, i) => (
        <div key={i} className="space-y-2">
          <details>
            <summary>{photos.length === 1 ? 'Check photo' : 'Photo ' + (i + 1)}
              <span className="muted text-sm"> · {Math.ceil((photo.preview.length - 23) * 0.00075)} KB</span>
            </summary>
            <img src={photo.preview} alt="Compressed receipt" className="w-full" />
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
        <textarea aria-label="Combined receipt text" className="w-full text-base" rows={8}
          value={review} onChange={e => setReview(e.target.value)} />
        <p>Suggested total · {receiptDraft(review).amount || 'Enter manually'}</p>
        <button type="button" className="btn" disabled={!review.trim()} onClick={() => {
          suggest(receiptDraft(review));
          setReview('');
          setStatus('Only empty fields were filled. Check the amount, merchant and date before saving.');
        }}>Use suggestions</button>
      </>}
      <p role="status" className="muted text-sm">{status}</p>
      <p className="muted text-sm">Up to 24 KB. Check small print before saving. Included in backups and Sheets sync if enabled.</p>
    </fieldset>}
  </>;
}
