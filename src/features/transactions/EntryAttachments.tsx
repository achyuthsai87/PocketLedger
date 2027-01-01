import { Receipt } from './Receipt';
import { ReceiptExport } from './ReceiptExport';
import type { useEntryAttachments } from './useEntryAttachments';

interface Props {
  attachments: ReturnType<typeof useEntryAttachments>;
  linked: boolean;
  busy: boolean;
  keypad: boolean;
}

export function EntryAttachments({ attachments, linked, busy, keypad }: Props) {
  const {
    photos, setPhotos, storage, setDestination, canUpload, checkingPhoto, setCheckingPhoto,
    exportPages, setExportPages, unlink, setUnlink,
  } = attachments;
  return (
    <div className="entry-group entry-scanner">
      {linked && <label className="block p-3 text-sm">
        <input type="checkbox" checked={unlink} disabled={busy} onChange={e => setUnlink(e.target.checked)} /> Unlink existing Drive receipt on save. The encrypted file stays in Drive.
      </label>}
      {(!keypad || photos.length > 0) && <Receipt photos={photos} saving={busy || checkingPhoto} working={setCheckingPhoto} change={next => {
        setPhotos(next);
        setExportPages([]);
        setDestination(next.length ? storage : undefined);
      }} />}
      {photos[0] && typeof photos[0] !== 'string' && <div className="space-y-2 p-3 text-sm">
        <label>Receipt photos
          <select className="input" value={storage} disabled={busy} onChange={e => setDestination(e.target.value)}>
            <option value="none">Scan only · discard photos</option>
            <option value="drive" disabled={!canUpload}>Encrypted Drive · all photos</option>
            <option value="local">Attach first photo to ledger</option>
          </select>
        </label>
        {exportPages.length > 0 && <ReceiptExport pages={exportPages} />}
        <p className="muted">{storage === 'drive'
          ? 'Save keeps compressed pages encrypted here until Drive verifies the upload. Only the link goes into the ledger. Keep the backup password.'
          : storage === 'local' ? 'One compressed image stays on this device and is included in ledger backups and sync.'
          : 'No new photos will be saved. Only the transaction details you confirm are kept.'}</p>
        {!canUpload && <p>For cloud photos, connect Sheets and enable encrypted Drive backups in Backup &amp; sync.</p>}
        {linked && storage !== 'none' && <p>Saving replaces the old receipt link. The previous file stays in Drive.</p>}
      </div>}
    </div>
  );
}
