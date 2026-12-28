import { useEffect, useRef, useState } from 'react';

export function ReceiptCamera({ finish }: { finish: (file?: File) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let closed = false;
    let stream: MediaStream | undefined;
    function stop() {
      closed = true;
      stream?.getTracks().forEach(track => track.stop());
    }
    function hide() {
      if (document.hidden) {
        stop();
        setReady(false);
        setError('Camera paused. Close and reopen to continue.');
      }
    }
    async function start() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1920 } },
        });
        if (closed || !video.current) return stop();
        video.current.srcObject = stream;
        await video.current.play();
        if (!closed) setReady(true);
      } catch {
        if (!closed) setError('Camera unavailable. Check permissions or select a photo.');
        stop();
      }
    }
    document.addEventListener('visibilitychange', hide);
    void start();
    return () => {
      document.removeEventListener('visibilitychange', hide);
      stop();
    };
  }, []);

  function capture() {
    const source = video.current;
    if (!source?.videoWidth) return;
    setReady(false);
    const canvas = document.createElement('canvas');
    canvas.width = source.videoWidth;
    canvas.height = source.videoHeight;
    const context = canvas.getContext('2d');
    if (!context) return setError('Unable to capture this frame.');
    context.drawImage(source, 0, 0);
    canvas.toBlob(blob => {
      canvas.width = canvas.height = 0;
      if (!video.current) return;
      if (!blob) return setError('Could not capture the photo. Try again.');
      finish(new File([blob], 'receipt.png', { type: 'image/png' }));
    }, 'image/png');
  }

  return <div className="space-y-2 p-3">
    <div className="relative">
      <video ref={video} playsInline muted className="w-full rounded-xl bg-black" />
      {ready && <div aria-hidden className="absolute inset-[6%] rounded-lg border-2 border-dashed border-white" />}
    </div>
    <p className="text-sm" role="status">{error || 'Keep the receipt flat. Include two lines from the previous photo.'}</p>
    <button type="button" className="btn btn-primary" disabled={!ready} onClick={capture}>Take photo</button>
    <button type="button" className="btn" onClick={() => finish()}>Close camera</button>
  </div>;
}
