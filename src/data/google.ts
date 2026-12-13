import { nowISO } from '@/domain/dates';
import type { PocketLedgerDB } from './db';
import { getMeta, setMeta } from './repo';

/**
 * The connection to your own Apps Script web app (bound to your Google
 * Sheet). The URL and secret work together like a password, so they are
 * kept on this device only: never in the code, never in backups.
 */

export const SCRIPT_URL_RE = /^https:\/\/script\.google\.com\/(?:macros|a\/macros\/[A-Za-z0-9.-]+)\/s\/[A-Za-z0-9_-]{8,200}\/exec$/;
export const SCRIPT_VERSION = 2;
const TIMEOUT_MS = 45_000;

export interface Connection {
  url: string;
  secret: string;
  /** Random id of this device, so the sheet can tell devices apart. */
  deviceId: string;
  deviceLabel: string;
  connectedAt: string;
  /** Sync automatically after changes while the app is open. */
  autoSync: boolean;
}

const KEY = 'google:connection';

export async function getConnection(db: PocketLedgerDB): Promise<Connection | null> {
  return (await getMeta<Connection>(db, KEY)) ?? null;
}
export async function setConnection(db: PocketLedgerDB, c: Connection | null): Promise<void> {
  if (c) await setMeta(db, KEY, c);
  else await db.meta.delete(KEY);
}

export function newDeviceId(): string {
  return `d${crypto.randomUUID().replace(/-/g, '')}`;
}

export function newConnection(url: string, secret: string, deviceLabel: string): Connection {
  // Spaces at either end are never part of a secret (they sneak in when pasting).
  return { url: url.trim(), secret: secret.trim(), deviceId: newDeviceId(), deviceLabel: deviceLabel.trim().slice(0, 40) || defaultDeviceLabel(), connectedAt: nowISO(), autoSync: true };
}

export function validateConnection(url: string, secret: string): Record<string, string> {
  const e: Record<string, string> = {};
  if (!SCRIPT_URL_RE.test(url.trim())) e.url = 'Paste the web app URL from Apps Script. It starts with https://script.google.com/ and ends in /exec.';
  if (secret.trim().length < 16) e.secret = 'Use the same secret as in the script: at least 16 characters.';
  return e;
}

export function defaultDeviceLabel(): string {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return 'Android';
  if (/Mac/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows PC';
  return 'This device';
}

export type ScriptErrorCode = 'offline' | 'network' | 'timeout' | 'bad_response' | 'wrong_secret' | 'busy' | 'outdated' | 'no_drive' | 'script';

export class ScriptError extends Error {
  readonly code: ScriptErrorCode;
  constructor(code: ScriptErrorCode, message: string) {
    super(message);
    this.name = 'ScriptError';
    this.code = code;
  }
  /** Worth retrying automatically. */
  get transient(): boolean {
    return this.code === 'offline' || this.code === 'network' || this.code === 'timeout' || this.code === 'busy' || this.code === 'script';
  }
}

export function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/**
 * One request to the script. Success is only what the script itself
 * confirms (`ok: true` in its reply); anything else is an error.
 */
export async function scriptCall<T extends Record<string, unknown>>(c: Pick<Connection, 'url' | 'secret'>, body: Record<string, unknown>, fetchImpl: typeof fetch = fetch): Promise<T> {
  if (!SCRIPT_URL_RE.test(c.url)) throw new ScriptError('script', 'That isn’t an Apps Script web app URL (it should end in /exec).');
  if (isOffline()) throw new ScriptError('offline', 'You’re offline.');
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetchImpl(c.url, {
      method: 'POST', redirect: 'follow', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: ac.signal,
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ ...body, secret: c.secret }),
    });
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw new ScriptError('timeout', 'Google didn’t answer in time.');
    throw new ScriptError('network', 'Can’t reach your script. Check your connection, the URL, and that it’s deployed as a Web app with access “Anyone”.');
  } finally {
    clearTimeout(timer);
  }
  let j: Record<string, unknown>;
  try {
    j = (await res.json()) as Record<string, unknown>;
  } catch {
    throw new ScriptError('bad_response', 'The script didn’t answer properly. Deploy it as a Web app (Execute as: Me, access: Anyone) and copy the /exec URL.');
  }
  if (!j || j.ok !== true) {
    const err = String(j?.error ?? 'Script error');
    if (err === 'Wrong secret') throw new ScriptError('wrong_secret', 'The secret doesn’t match the one in the deployed script.');
    if (err === 'busy') throw new ScriptError('busy', 'Your sheet is busy with another device. Trying again shortly.');
    if (err === 'Unknown action') throw new ScriptError('outdated', 'The script in your sheet is out of date. Paste the latest Code.gs and deploy a new version.');
    if (err === 'drive_missing') throw new ScriptError('no_drive', 'Drive backups need the Drive service: paste appsscript.json from the setup guide and deploy a new version.');
    throw new ScriptError('script', err);
  }
  return j as T;
}

export type ScriptIdentity = 'pocketledger' | 'other' | 'unknown';

/**
 * Ask the URL which script it is, with a plain GET (no secret sent).
 * PocketLedger's script answers {"ok":true,"app":"PocketLedger"}; another
 * script of yours (Work Clock answers {"ok":true}) is "other".
 */
export async function identifyScript(url: string, fetchImpl: typeof fetch = fetch): Promise<ScriptIdentity> {
  const u = url.trim();
  if (!SCRIPT_URL_RE.test(u) || isOffline()) return 'unknown';
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 20_000);
  try {
    const res = await fetchImpl(u, { method: 'GET', redirect: 'follow', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: ac.signal });
    const j = (await res.json()) as Record<string, unknown> | null;
    if (j?.app === 'PocketLedger') return 'pocketledger';
    return j?.ok === true ? 'other' : 'unknown';
  } catch {
    return 'unknown';
  } finally {
    clearTimeout(timer);
  }
}

export async function pingScript(c: Pick<Connection, 'url' | 'secret'>, fetchImpl?: typeof fetch) {
  const r = await scriptCall<{ version: number; sheet: string; sheetId: string; seq: number; counts: Record<string, number>; drive: boolean }>(c, { action: 'ping' }, fetchImpl);
  if (Number(r.version) < SCRIPT_VERSION) throw new ScriptError('outdated', 'The script in your sheet is out of date. Paste the latest Code.gs and deploy a new version.');
  return r;
}
