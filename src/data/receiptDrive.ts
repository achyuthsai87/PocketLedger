import { isReceiptPage, isReceiptRef } from '@/domain/receiptRef';
import { deriveKey, PBKDF2_ITERATIONS, sha256Hex, toB64 } from './backup';
import { getBackupKey, getDriveState, type BackupKey } from './driveBackup';
import { getConnection, scriptCall } from './google';
import { getSyncState } from './sync';
import { getDatasetId } from './dataset';
import type { PocketLedgerDB } from './db';

const bytes = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const encoder = new TextEncoder();
const context = encoder.encode('PocketLedger:receipt:v1');

function checkPages(value: unknown): asserts value is string[] {
  if (!Array.isArray(value) || !value.length || value.length > 100 || !value.every(isReceiptPage)) {
    throw new Error('Expected 1–100 compressed JPEG receipt pages.');
  }
}

async function seal(pages: string[], saved: BackupKey) {
  checkPages(pages);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: context },
    saved.key, encoder.encode(JSON.stringify(pages)));
  return JSON.stringify({ version: 1, salt: saved.salt, iterations: saved.iterations,
    iv: toB64(iv), data: toB64(new Uint8Array(encrypted)) });
}

export class ReceiptPasswordRequired extends Error {}

async function open(content: string, saved: BackupKey | null, password?: string) {
  const { version, salt, iterations, iv, data } = JSON.parse(content);
  if (version !== 1 || typeof salt !== 'string' || bytes(salt).length !== 16 ||
    !Number.isInteger(iterations) || iterations < 1 || iterations > PBKDF2_ITERATIONS ||
    typeof iv !== 'string' || bytes(iv).length !== 12 || typeof data !== 'string') {
    throw new Error('Invalid encrypted receipt.');
  }
  const key = password ? await deriveKey(password, bytes(salt), iterations)
    : saved?.salt === salt && saved.iterations === iterations ? saved.key : null;
  if (!key) throw new ReceiptPasswordRequired('Enter the backup password used when this receipt was saved.');
  let plain: ArrayBuffer;
  try {
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(iv), additionalData: context }, key, bytes(data));
  } catch {
    throw new ReceiptPasswordRequired('Check the original backup password and try again.');
  }
  const pages: unknown = JSON.parse(new TextDecoder().decode(plain));
  checkPages(pages);
  return pages;
}

export type PendingReceipt = { content: string; sheetId: string; dataset: string; sha256: string };
export const queuePrefix = 'receipt:drive1:';

export async function prepareUpload(db: PocketLedgerDB, pages: string[]): Promise<PendingReceipt> {
  const [saved, state] = await Promise.all([getBackupKey(db), getSyncState(db)]);
  if (!saved || !state.sheetId) throw new Error('Set up encrypted Drive backups and Sheets first.');
  const content = await seal(pages, saved);
  return { content, sha256: await sha256Hex(content), sheetId: state.sheetId, dataset: await getDatasetId(db) };
}

export async function uploadReceipt(db: PocketLedgerDB, item: PendingReceipt, send = fetch) {
  const [conn, state, drive] = await Promise.all([getConnection(db), getSyncState(db), getDriveState(db)]);
  if (!conn?.key || !drive.enabled || state.sheetId !== item.sheetId || state.hold || state.paused ||
    await getDatasetId(db) !== item.dataset) throw new Error('Reconnect the original ledger and resume sync.');
  const response = await scriptCall<{ sha256: string }>(conn, { ...item, action: 'saveReceipt' }, send);
  if (response.sha256 !== item.sha256) throw new Error('Drive did not verify the receipt.');
}

export async function tryUpload(db: PocketLedgerDB, item: PendingReceipt, send = fetch) {
  try {
    await uploadReceipt(db, item, send);
  } catch {
    await uploadReceipt(db, item, send);
  }
}

export async function queueReceipt(db: PocketLedgerDB, item: PendingReceipt) {
  await db.meta.put({ key: queuePrefix + item.sha256, value: item });
}

export async function flushReceipts(db: PocketLedgerDB, send = fetch) {
  const keys = await db.meta.where('key').startsWith(queuePrefix).primaryKeys();
  if (!keys.length) return;
  // Saving a queued receipt commits the upload independently of later edits.
  const sheet = (await getSyncState(db)).sheetId;
  const dataset = await getDatasetId(db);
  for (const key of keys) {
    const row = await db.meta.get(key);
    if (!row) continue;
    const item = row.value as PendingReceipt;
    if (item.sheetId !== sheet || item.dataset !== dataset) continue;
    await uploadReceipt(db, item, send);
    await db.meta.delete(key);
  }
}

export async function downloadReceipt(db: PocketLedgerDB, ref: string, password?: string, send = fetch) {
  if (!isReceiptRef(ref)) throw new Error('Invalid receipt reference.');
  const sha256 = ref.slice('drive1:'.length);
  const local = (await db.meta.get(queuePrefix + sha256))?.value as PendingReceipt | undefined;
  let content = local?.content;
  if (!content) {
    const conn = await getConnection(db);
    if (!conn?.key) throw new Error('Reconnect the original Google Sheet to view this receipt.');
    content = (await scriptCall<{ content: string }>(conn, { action: 'fetchReceipt', sha256 }, send)).content;
  }
  if (typeof content !== 'string' || content.length > 5_000_000 || await sha256Hex(content) !== sha256) {
    throw new Error('The receipt failed its integrity check.');
  }
  return open(content, await getBackupKey(db), password);
}
