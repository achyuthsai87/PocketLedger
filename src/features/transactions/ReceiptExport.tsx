import { useState } from 'react';

export function ReceiptExport({ pages }: { pages: string[] }) {
  const [fallback, setFallback] = useState(false);
  const files = pages.map((src, i) => new File([
    Uint8Array.from(atob(src.slice(src.indexOf(',') + 1)), c => c.charCodeAt(0)),
  ], 'receipt-' + (i + 1) + '.jpg', { type: 'image/jpeg' }));
  if (fallback || !navigator.share || !navigator.canShare?.({ files })) {
    return <div>{pages.map((src, i) => <a className="btn" key={i} href={src} download={files[i]?.name}>
      Download compressed page {i + 1}
    </a>)}</div>;
  }
  return <button type="button" className="btn" onClick={async () => {
    try {
      await navigator.share({ files });
    } catch (error) {
      if (!(error instanceof Error && error.name === 'AbortError')) setFallback(true);
    }
  }}>Share compressed photos · choose Save Images</button>;
}
