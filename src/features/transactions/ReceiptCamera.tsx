import { inspectFrame } from '@/domain/receiptLive';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X, Zap, Camera, Images, FileText, ScanLine } from 'lucide-react';

type Props = {
  request: Promise<MediaStream | null>;
  close: () => void;
  capture: (files: File[]) => void;
  pdf: (file: File) => void;
  language: string;
  setLanguage: (value: string) => void;
};

function stop(stream: MediaStream | null) {
  stream?.getTracks().forEach(track => track.stop());
}

export function ReceiptCamera({ request, close, capture, pdf, language, setLanguage }: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const owner = useRef<Props['request'] | null>(null);
  const [error, setError] = useState(false);
  const [ready, setReady] = useState(false);
  const [torch, setTorch] = useState<MediaStreamTrack>();
  const [lit, setLit] = useState(false);
  useLayoutEffect(() => {
    owner.current = request;
    let disposed = false;
    let interrupted = false;
    let stream: MediaStream | null = null;
    function unavailable() {
      if (disposed) return;
      interrupted = true;
      disposed = true;
      stop(stream);
      setReady(false);
      setTorch(undefined);
      setError(true);
    }
    function hide() { if (document.hidden) unavailable(); }
    document.addEventListener('visibilitychange', hide);
    void request.then(async result => {
      if (disposed) {
        // Strict Mode may have mounted a second listener on this same request.
        if (owner.current !== request || interrupted) stop(result);
        return;
      }
      stream = result;
      if (!stream || !video.current || document.hidden) return unavailable();
      const track = stream.getVideoTracks()[0];
      track?.addEventListener('ended', unavailable, { once: true });
      video.current.srcObject = stream;
      await video.current.play();
      if (disposed) return;
      setReady(true);
      if ((track?.getCapabilities?.() as MediaTrackCapabilities & { torch?: boolean })?.torch) setTorch(track);
    }).catch(unavailable);
    return () => {
      disposed = true;
      owner.current = null;
      document.removeEventListener('visibilitychange', hide);
      stream?.getVideoTracks()[0]?.removeEventListener('ended', unavailable);
      stop(stream);
    };
  }, [request]);

  const [frame, setFrame] = useState<ReturnType<typeof inspectFrame>>();
  useEffect(() => {
    if (!ready) return;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    function sample() {
      const source = video.current;
      if (!ctx || !source?.videoWidth || source.readyState < 2 || document.hidden) return;
      const scale = Math.min(1, 480 / Math.max(source.videoWidth, source.videoHeight));
      const w = Math.round(source.videoWidth * scale);
      const h = Math.round(source.videoHeight * scale);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      try {
        ctx.drawImage(source, 0, 0, w, h);
        const next = inspectFrame(ctx.getImageData(0, 0, w, h).data, w, h);
        setFrame(prev => prev?.hint === next.hint && prev.points === next.points ? prev : next);
      } catch {
        // The guide is optional. Capture remains available without pixel access.
        setFrame(undefined);
      }
    }
    const timer = window.setInterval(sample, 400);
    return () => {
      window.clearInterval(timer);
      canvas.width = canvas.height = 0;
    };
  }, [ready]);

  function shutter() {
    const source = video.current;
    if (!source || !ready) return;
    setReady(false);
    setTorch(undefined);
    const canvas = document.createElement('canvas');
    canvas.width = source.videoWidth;
    canvas.height = source.videoHeight;
    try {
      const context = canvas.getContext('2d');
      if (!context) throw new Error();
      context.drawImage(source, 0, 0);
      canvas.toBlob(blob => {
        if (!owner.current) return;
        if (blob) capture([new File([blob], 'receipt.png', { type: 'image/png' })]);
        else setError(true);
      }, 'image/png');
    } catch {
      setError(true);
    } finally {
      stop(source.srcObject as MediaStream | null);
    }
  }
  const sources = <div className="scan-sources">
        <label>{error && <Images size={20}/>}Photos<input aria-label="Choose photos" type="file" multiple accept="image/*" onChange={e => {
          if (e.target.files?.length) capture(Array.from(e.target.files));
        }}/></label>
        <label>{error && <FileText size={20}/>}PDF<input aria-label="Read PDF" type="file" accept="application/pdf" onChange={e => {
          if (e.target.files?.[0]) pdf(e.target.files[0]);
        }}/></label>
        <select aria-label="Scan language" value={language} onChange={e => setLanguage(e.target.value)}>
          <option value="eng">English</option><option value="eng+hin">हिन्दी + English</option>
          <option value="spa+eng">Español + English</option>
        </select>
      </div>;
  if (error) return <div className="scan-fallback">
    <button aria-label="Close" onClick={close}><X/></button>
    <ScanLine size={48} aria-hidden/>
    <h2>Scan a receipt</h2>
    <p>Live camera unavailable. Take a photo with your device or choose a saved receipt.</p>
    <label className="scan-native"><Camera size={20}/> Take photo
      <input aria-label="Take photo" type="file" accept="image/*" capture="environment" onChange={e => {
        if (e.target.files?.[0]) capture([e.target.files[0]]);
      }}/>
    </label>
    {sources}
  </div>;
  return <>
    <video ref={video} muted playsInline autoPlay /><div className="scan-guide"/>
    <div className="scan-hint">{frame?.hint ?? 'Fit the receipt inside the frame'}</div>
    <div className="scan-controls">
      {sources}
      <div className="scan-buttons">
        <button aria-label="Close" onClick={close}><X/></button>
        <button className="shutter" aria-label="Capture receipt" disabled={!ready} onClick={shutter}/>
        {torch && <button aria-label="Flash" aria-pressed={lit} onClick={async () => {
          try {
            await torch.applyConstraints({ advanced: [{ torch: !lit } as MediaTrackConstraintSet] });
            setLit(!lit);
          } catch { setTorch(undefined); }
        }}><Zap fill={lit ? 'currentColor' : 'none'}/></button>}
      </div>
    </div>
  </>;
}
