import type { PocketLedgerDB } from './db';

/**
 * The identity of your PocketLedger data set. Every device that holds the
 * same books (and your sheet and backups) shares this ID, so two unrelated
 * data sets are never synced or restored into each other silently.
 */
export const DATASET_KEY = 'dataset:id';
export const DATASET_RE = /^ds[0-9a-z]{8,64}$/;

export function newDatasetId(): string {
  return `ds${crypto.randomUUID().replace(/-/g, '')}`;
}

export async function getDatasetId(db: PocketLedgerDB): Promise<string> {
  const id = (await db.meta.get(DATASET_KEY))?.value;
  if (typeof id === 'string' && DATASET_RE.test(id)) return id;
  const fresh = newDatasetId();
  await db.meta.put({ key: DATASET_KEY, value: fresh });
  return fresh;
}

export async function setDatasetId(db: PocketLedgerDB, id: string): Promise<void> {
  if (DATASET_RE.test(id)) await db.meta.put({ key: DATASET_KEY, value: id });
}

export const shortId = (id: string | null | undefined) => (id ? `${id.slice(2, 6)}…${id.slice(-4)}` : '—');
