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

export async function saveWithReceipt<T>(db: PocketLedgerDB, item: PendingReceipt | undefined, write: () => Promise<T>) {
  if (!item) return write();
  return db.transaction('rw', [db.meta, db.accounts, db.entries, db.postings, db.categories, db.statements], async () => {
    await queueReceipt(db, item);
    return await write();
  });
}

const active = new WeakMap<PocketLedgerDB, Promise<void>>();

export function flushReceipts(db: PocketLedgerDB, send = fetch) {
  const current = active.get(db);
  if (current) return current;
  const task = drain(db, send).finally(() => active.delete(db));
  active.set(db, task);
  return task;
}

async function drain(db: PocketLedgerDB, send: typeof fetch) {
  const keys = await db.meta.where('key').startsWith(queuePrefix).primaryKeys();
  if (!keys.length) return;
  const sheet = (await getSyncState(db)).sheetId;
  const dataset = await getDatasetId(db);
  const linked = new Set((await db.entries.toArray()).map(e => e.receiptRef));
  let failure: unknown;
  for (const key of keys) {
    const item = (await db.meta.get(key))?.value as PendingReceipt | undefined;
    if (!item || item.sheetId !== sheet || item.dataset !== dataset || !linked.has('drive1:' + item.sha256)) continue;
    try {
      if (key !== queuePrefix + item.sha256 || await sha256Hex(item.content) !== item.sha256) {
        throw new Error('A queued receipt failed its integrity check.');
      }
      await tryUpload(db, item, send);
      await db.meta.delete(key);
    } catch (error) {
      failure ??= error;
      if (error instanceof Error && /Drive storage is full|offline/i.test(error.message)) break;
    }
  }
  if (failure) throw failure;
}

export async function auditReceipts(db: PocketLedgerDB, send = fetch) {
  const conn = await getConnection(db);
  const { sheetId } = await getSyncState(db);
  if (!conn?.key || !sheetId) throw new Error('Connect the original Sheet first.');
  const { hashes } = await scriptCall<{ hashes: string[] }>(conn, {
    action: 'receiptInventory', sheetId, dataset: await getDatasetId(db),
  }, send);
  if (!Array.isArray(hashes) || hashes.some(h => typeof h !== 'string' || !isReceiptRef('drive1:' + h))) {
    throw new Error('Invalid receipt inventory.');
  }
  const remote = new Set(hashes.map(h => 'drive1:' + h));
  const linked = new Set((await db.entries.toArray()).map(e => e.receiptRef).filter(isReceiptRef));
  const queued = (await db.meta.where('key').startsWith(queuePrefix).primaryKeys()).map(k => k.slice('receipt:'.length));
  return {
    duplicates: hashes.length - remote.size,
    unlinked: [...remote].filter(ref => !linked.has(ref)),
    localOnly: queued.filter(ref => !linked.has(ref)),
    missing: [...linked].filter(ref => !remote.has(ref) && !queued.includes(ref)),
  };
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

// Keep the original ciphertext intact so a replacement device can verify the
// transaction's existing digest without changing the ledger or the password.
export async function receiptRecoveryFile(db: PocketLedgerDB, ref: string) {
  if (!isReceiptRef(ref)) throw new Error('Invalid receipt link.');
  const item = (await db.meta.get('receipt:' + ref))?.value as PendingReceipt | undefined;
  if (!item || 'drive1:' + await sha256Hex(item.content) !== ref) {
    throw new Error('No verified local copy remains. Check receipt links in Backup & sync.');
  }
  return new File([item.content], 'receipt-' + ref.slice(7) + '.enc.json', { type: 'application/json' });
}

export async function restoreReceiptFile(db: PocketLedgerDB, ref: string, content: string, password: string) {
  if (!isReceiptRef(ref) || content.length > 5_000_000 || 'drive1:' + await sha256Hex(content) !== ref) {
    throw new Error('This file does not match the missing receipt. Choose the original encrypted file.');
  }
  await open(content, await getBackupKey(db), password);
  const dataset = await getDatasetId(db);
  await db.transaction('rw', [db.meta, db.entries], async () => {
    const state = await getSyncState(db);
    if (!state.sheetId || state.hold || state.sheetDatasetId !== dataset || await getDatasetId(db) !== dataset) {
      throw new Error('Finish reconnecting the original Sheet before restoring photos.');
    }
    if (!await db.entries.filter(e => e.receiptRef === ref).first()) {
      throw new Error('This receipt is no longer linked. Check receipt links again.');
    }
    const existing = (await db.meta.get('receipt:' + ref))?.value as PendingReceipt | undefined;
    if (existing && existing.content !== content) throw new Error('A different local copy exists. Nothing was replaced.');
    await queueReceipt(db, { content, sheetId: state.sheetId, dataset, sha256: ref.slice(7) });
  });
}
