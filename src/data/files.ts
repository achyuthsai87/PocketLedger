/**
 * Hand a generated file to the person. This never sends data anywhere:
 * - inside Claude's preview frame it uses the frame's save prompt;
 * - on phones it opens the share sheet (Save to Files, AirDrop, …);
 * - elsewhere it starts a normal download.
 */
type ClaudeDownloads = { save: (r: { filename: string; data: string }) => Promise<unknown> };
type ClaudeRuntime = { use: (name: string) => Promise<unknown> };

export type SaveResult = 'saved' | 'cancelled';

export async function saveTextFile(filename: string, text: string, mime: string): Promise<SaveResult> {
  return saveFile(filename, text, mime);
}

/** Text or binary (a PDF). Claude's preview frame only takes text, so binary skips it. */
export async function saveFile(filename: string, data: string | Uint8Array<ArrayBuffer>, mime: string): Promise<SaveResult> {
  const text = typeof data === 'string' ? data : null;
  const runtime = (window as unknown as { claude?: ClaudeRuntime }).claude;
  if (text !== null && runtime && typeof runtime.use === 'function') {
    const dl = (await runtime.use('downloads').catch(() => null)) as ClaudeDownloads | null;
    if (dl) {
      try {
        await dl.save({ filename, data: text });
        return 'saved';
      } catch (e) {
        if ((e as { code?: string }).code === 'declined') return 'cancelled';
        throw new Error('Saving files isn’t available here.', { cause: e });
      }
    }
  }
  const file = new File([data], filename, { type: mime });
  const coarse = window.matchMedia?.('(pointer: coarse)').matches;
  if (coarse && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: filename });
      return 'saved';
    } catch (e) {
      if ((e as Error).name === 'AbortError') return 'cancelled';
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  return 'saved';
}

export function timestampedName(prefix: string, ext: string, date: string): string {
  return `${prefix}-${date}.${ext}`;
}
