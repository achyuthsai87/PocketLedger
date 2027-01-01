import { useState } from 'react';
import { useSyncIfAvailable } from '@/app/sync';
import { useUI } from '@/app/ui';
import type { EntryFormInit } from './entryForm';

// Originals never enter the persisted draft. Compression happens on save.
export function useEntryAttachments(init: EntryFormInit | undefined, receipt: string | undefined, showDetails: (target: string) => void) {
  const { toast } = useUI();
  const [photos, setPhotos] = useState<(File | string)[]>(() => init?.receiptPhotos ? init.receiptPhotos : init?.sharedPhoto ? [init.sharedPhoto] : receipt ? [receipt] : []);
  const sync = useSyncIfAvailable();
  const canUpload = !!(sync?.hasBackupKey && sync.drive?.enabled && sync.connection?.key && sync.sync?.sheetId);
  const [destination, setDestination] = useState<string>();
  const storage = destination ?? (canUpload ? 'drive' : 'none');
  const [exportPages, setExportPages] = useState<string[]>([]);
  const [checkingPhoto, setCheckingPhoto] = useState(false);
  async function attach(file: File) {
    setCheckingPhoto(true);
    try {
      const pages = file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
        ? await (await import('./receiptPdf')).attachmentPages(file) : [file];
      setPhotos(pages);
      setExportPages([]);
      setDestination(canUpload ? 'drive' : 'local');
      if (!canUpload && pages.length > 1) {
        showDetails('.entry-scanner');
        toast('Only the first page can be saved locally. Review the pages before saving.');
      }
    } catch {
      toast('Could not open this attachment. Try an unlocked PDF with up to 100 pages or a photo.', { tone: 'error' });
    } finally { setCheckingPhoto(false) }
  }
  const [unlink, setUnlink] = useState(false);
  return {
    photos, setPhotos, storage, setDestination, canUpload, checkingPhoto, setCheckingPhoto,
    exportPages, setExportPages, unlink, setUnlink, attach,
  };
}
