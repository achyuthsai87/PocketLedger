import { useLayoutEffect, useRef, useState } from 'react';

type Point = { x: number; y: number };

export function ReceiptCrop({ photo, cancel, apply }: {
  photo: File; cancel: () => void; apply: (file: File) => void;
}) {
  const image = useRef<HTMLImageElement>(null);
  const [start, setStart] = useState<Point>({x:.2,y:.05});
  const [end, setEnd] = useState<Point>({x:.8,y:.6});
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    const url = URL.createObjectURL(photo);
    image.current!.src = url;
    return () => URL.revokeObjectURL(url);
  }, [photo]);
  const left = Math.min(start.x,end.x), top = Math.min(start.y,end.y);
  const width = Math.abs(start.x-end.x), height = Math.abs(start.y-end.y);
  function position(event: React.PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const clamp = (n: number) => Math.max(0,Math.min(1,n));
    return {x:clamp((event.clientX-box.left)/box.width), y:clamp((event.clientY-box.top)/box.height)};
  }
  function crop() {
    const source = image.current!;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * source.naturalWidth);
    canvas.height = Math.round(height * source.naturalHeight);
    setBusy(true);
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx || !canvas.width || !canvas.height) throw new Error();
      ctx.drawImage(source, left*source.naturalWidth, top*source.naturalHeight,
        canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(blob => {
        if (!image.current) return;
        if (blob) apply(new File([blob], 'receipt.png', {type:'image/png'}));
        else { setBusy(false); setError(true); }
      }, 'image/png');
    } catch {
      setBusy(false);
      setError(true);
    }
  }
  return <div className="scan-crop">
    <h2>Crop receipt</h2>
    <p>Drag across the receipt. Only the selected area will be scanned and kept.</p>
    <div className="crop-image" onPointerDown={e => {
      if (!e.isPrimary || busy) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      setStart(position(e));
      setEnd(position(e));
    }} onPointerMove={e => {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) setEnd(position(e));
    }}>
      <img ref={image} alt="Original photo" draggable={false} onError={() => setError(true)}/>
      <div style={{left:left*100+'%',top:top*100+'%',width:width*100+'%',height:height*100+'%'}}/>
    </div>
    {error && <p role="alert">Couldn’t crop this photo. Try a different image.</p>}
    <div className="flex gap-4">
      <button onClick={cancel}>Cancel</button>
      <button disabled={busy || width < .05 || height < .05} onClick={crop}>Scan selection</button>
    </div>
  </div>;
}
