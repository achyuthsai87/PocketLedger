import { readCapture } from '@/domain/capture';
import { Paperclip, Plus } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';

export async function compressReceipt(file: File) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw Error();
    const longest = Math.max(image.naturalWidth, image.naturalHeight);
    for (let edge = Math.min(1800, longest); edge > 0; edge = Math.floor(edge * 0.82)) {
      canvas.width = Math.max(1, Math.round((image.naturalWidth * edge) / longest));
      canvas.height = Math.max(1, Math.round((image.naturalHeight * edge) / longest));
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.84, 0.68, 0.51, 0.39]) {
        const data = canvas.toDataURL('image/jpeg', quality);
        if (data.startsWith('data:image/jpeg;base64,') && data.length <= 32023) return data;
      }
      if (edge < 600) break;
    }
    throw Error();
  } finally {
    URL.revokeObjectURL(url);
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
  const [original, setOriginal] = useState<File>();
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
        const result = await worker.recognize(original ?? value);
        const draft = readCapture(result.data.text);
        suggest(draft);
        setStatus(
          draft.amount
            ? 'Check the suggested fields before saving.'
            : 'Could not identify a total. Check the fields manually.',
        );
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
  const [status, setStatus] = useState('');
  async function read(file: File) {
    working(true);
    setStatus('Compressing…');
    try {
      change(await compressReceipt(file));
      setOriginal(file);
      setStatus('');
    } catch {
      setStatus('Unable to read this photo. Try a cropped JPEG or PNG.');
    } finally {
      working(false);
    }
  }
  const busy = scanning || status === 'Compressing…';
  return <>
    {/* One image input without capture lets iOS offer Library, Camera and Files directly. */}
    <label className="entry-attach relative overflow-hidden focus-within:ring-2 focus-within:ring-inset">
      <Paperclip aria-hidden className="size-4" />
      {value ? 'Replace attachment' : 'Add attachment'}
      <Plus aria-hidden className="ml-auto size-5" />
      <input ref={input} type="file" accept="image/*" disabled={busy}
        aria-label={value ? 'Replace attachment' : 'Add attachment'}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        onChange={e => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void read(file);
        }} />
    </label>
    {!value && status && <p role="status" className="muted px-4 pb-3 text-sm">{status}</p>}
    {value && <fieldset className="space-y-2 p-3" disabled={busy}>
      <legend className="sr-only">Receipt</legend>
      <details>
        <summary>Check photo <span className="muted text-sm">· {Math.ceil((value.length - 23) * 0.00075)} KB</span></summary>
        <img src={value} alt="Compressed receipt" className="w-full" />
      </details>
      <div className="flex flex-wrap gap-2">
        {value && suggest && (
          <button type="button" className="btn" onClick={scan}>
            Read receipt
          </button>
        )}
        {value && (
          <button type="button" className="btn text-bad" onClick={() => {setOriginal(undefined);setStatus('');change()}}>
            Remove
          </button>
        )}
      </div>
      <p role="status" className="muted text-sm">
        {status || 'Up to 24 KB. Check small print before saving. Included in backups and Sheets sync if enabled.'}
      </p>
    </fieldset>}
  </>;
}
