import config from './dropbox-config.json';
import { authorizationUrl, finishDropbox } from '@/data/dropbox';

export const dropboxKey = import.meta.env.VITE_DROPBOX_APP_KEY || config.appKey;
type Result = { session: Awaited<ReturnType<typeof finishDropbox>> } | { error: string };
let pending: Promise<Result> | undefined;

export async function connectDropbox() {
  const redirect = new URL('./', location.href).href;
  location.assign(await authorizationUrl(dropboxKey, redirect));
}

// Strip the single-use code before startup logging and the hash router.
export function handleDropboxReturn() {
  const params = new URLSearchParams(location.search);
  if (!dropboxKey || !params.has('state') || !(params.has('code') || params.has('error'))) return;
  history.replaceState(null, '', location.pathname + '#/backup');
  pending = finishDropbox(dropboxKey, params).then(session => ({ session }),
    e => ({ error: e instanceof Error ? e.message : 'Dropbox connection failed.' }));
  const current = pending;
  setTimeout(() => { if (current === pending) pending = undefined; }, 120000);
}

export function dropboxReturn() { return pending; }
export function clearDropboxReturn() { pending = undefined; }
