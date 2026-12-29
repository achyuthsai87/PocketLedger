// Request permission in the original tap, before switching sheets.
export function requestCamera() {
  try {
    return navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1920 } },
    }).catch(() => null);
  } catch {
    return Promise.resolve(null);
  }
}
