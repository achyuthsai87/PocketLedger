/* global self */
// A short-lived classic worker releases the OpenCV heap before OCR resumes.
self.onmessage = async ({ data: { library, pixels } }) => {
  try {
    if (new URL(library).origin !== self.location.origin) throw new Error('Invalid library');
    self.importScripts(library);
    const cv = await self.cv;
    const source = cv.matFromImageData(pixels);
    const gray = new cv.Mat();
    const ink = new cv.Mat();
    try {
      cv.cvtColor(source, gray, cv.COLOR_RGBA2GRAY);
      // Blend local thresholding with grayscale to preserve faint strokes.
      cv.adaptiveThreshold(gray, ink, 255, cv.ADAPTIVE_THRESH_GAUSSIAN_C,
        cv.THRESH_BINARY, 31, 8);
      cv.addWeighted(gray, 0.4, ink, 0.6, 0, gray);
      cv.cvtColor(gray, source, cv.COLOR_GRAY2RGBA);
      pixels.data.set(source.data);
      self.postMessage(pixels, [pixels.data.buffer]);
    } finally {
      ink.delete();
      gray.delete();
      source.delete();
    }
  } catch {
    self.postMessage(null);
  }
};
