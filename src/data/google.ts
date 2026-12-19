import { nowISO } from '@/domain/dates';
import type { PocketLedgerDB } from './db';
import { getMeta, setMeta } from './repo';

/**
 * The connection to your own Apps Script web app (bound to your Google
 * Sheet), secured with one strong secret that you keep in your password
 * manager and in the script's Script properties (PL_SECRET).
 *
 * On this device the secret is turned into a non-extractable Web Crypto
 * HMAC key: the app can sign with it, but the secret can't be read back out,
 * and the typed text is not kept. Every request is signed with HMAC-SHA-256
 * over a timestamp, a one-time nonce and the SHA-256 of the request, so the
 * secret itself is never sent. The script refuses unsigned, stale (over 5
 * minutes) or replayed requests before touching any data.
 *
 * Limits: this is not OAuth (Google doesn't check who is calling; the script
 * trusts whoever can sign). Browser storage isn't a vault: someone with your
 * unlocked phone can use the app, and harmful code running inside the page
 * could sign requests while it runs (it still can't extract the secret).
 */

export const SCRIPT_URL_RE = /^https:\/\/script\.google\.com\/(?:macros|a\/macros\/[A-Za-z0-9.-]+)\/s\/[A-Za-z0-9_-]{8,200}\/exec$/;
export const SCRIPT_VERSION = 3;
const TIMEOUT_MS = 45_000;

export interface Connection {
  url: string;
  /** Random id of this device, so the sheet can tell devices apart. */
  deviceId: string;
  deviceLabel: string;
  connectedAt: string;
  /** Signing key made from the secret; can't be exported. Missing = enter the secret again. */
  key?: CryptoKey;
  /** Connected by an older app version that sent the secret itself: the script needs its one-time update too. */
  legacy?: boolean;
}

const KEY = 'google:connection';

/**
 * The stored connection. Read-only (it runs inside live queries): the old
 * text secret is removed by the v5 database upgrade, and is never used here.
 */
export async function getConnection(db: PocketLedgerDB): Promise<Connection | null> {
  const c = await getMeta<Connection & { secret?: string; autoSync?: boolean }>(db, KEY);
  if (!c) return null;
  if ('secret' in c || 'autoSync' in c) {
    const { secret: _s, autoSync: _a, key: _k, ...rest } = c;
    return { ...rest, legacy: true };
  }
  return c;
}
export async function setConnection(db: PocketLedgerDB, c: Connection | null): Promise<void> {
  if (c) await setMeta(db, KEY, c);
  else await db.meta.delete(KEY);
}

export function newDeviceId(): string {
  return `d${crypto.randomUUID().replace(/-/g, '')}`;
}

/* ---------------- the secret ---------------- */

const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford base32: no I, L, O or U

/** A new secret: 260 random bits as 52 characters in groups of four. */
export function generateSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(52));
  const chars = [...bytes].map((b) => B32[b & 31]).join('');
  return (chars.match(/.{4}/g) as string[]).join('-');
}

/** Ignore spaces, dashes and case; read O as 0 and I or L as 1 (easy to mistype). */
export function normalizeSecret(s: string): string {
  return s.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
}

export function validSecret(s: string): boolean {
  return /^[0-9A-Z]{40,128}$/.test(normalizeSecret(s));
}

const enc = new TextEncoder();
const hex = (buf: ArrayBuffer | Uint8Array) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Turn the secret into a signing key that can't be read back out. */
export async function keyFromSecret(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', enc.encode(normalizeSecret(secret)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}

async function hmacHex(key: CryptoKey, msg: string): Promise<string> {
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
}
async function sha256Hex(text: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}

export async function newConnection(url: string, secret: string, deviceLabel: string): Promise<Connection> {
  return { url: url.trim(), deviceId: newDeviceId(), deviceLabel: deviceLabel.trim().slice(0, 40) || defaultDeviceLabel(), connectedAt: nowISO(), key: await keyFromSecret(secret) };
}

export function validateConnection(url: string, secret: string): Record<string, string> {
  const e: Record<string, string> = {};
  if (!SCRIPT_URL_RE.test(url.trim())) e.url = 'Paste the web app URL from Apps Script. It starts with https://script.google.com/ and ends in /exec.';
  if (!validSecret(secret)) e.secret = 'Paste your PocketLedger secret (the long code in groups of four from your password manager).';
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

/* ---------------- talking to the script ---------------- */

export type ScriptErrorCode =
  | 'offline' | 'network' | 'timeout' | 'bad_response' | 'unauthorized' | 'needs_secret' | 'clock' | 'not_set_up'
  | 'busy' | 'outdated' | 'no_drive' | 'other_dataset' | 'script';

export function connectionIssue(code?: string | null): boolean {
  return code === 'network' || code === 'timeout' || code === 'offline';
}

const NETWORK_HELP = 'Can’t confirm a reply from Google. If you’re on public Wi-Fi, finish signing in or try cellular. If this continues on other networks, check the web app URL and access settings.';

export class ScriptError extends Error {
  readonly code: ScriptErrorCode;
  readonly detail?: Record<string, unknown>;
  constructor(code: ScriptErrorCode, message: string, detail?: Record<string, unknown>) {
    super(message);
    this.name = 'ScriptError';
    this.code = code;
    this.detail = detail;
  }
  /** Worth retrying automatically. */
  get transient(): boolean {
    return connectionIssue(this.code) || this.code === 'busy' || this.code === 'script';
  }
}

export function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

const nonceHex = () => hex(crypto.getRandomValues(new Uint8Array(16)));

/** Sign a request: {v: 1, ts, nonce, sig, payload}. The secret never leaves the device. */
async function sign(key: CryptoKey, body: Record<string, unknown>, nonce = nonceHex()) {
  const payload = JSON.stringify(body);
  const ts = Date.now();
  const sig = await hmacHex(key, `PL1\n${ts}\n${nonce}\n${await sha256Hex(payload)}`);
  return { v: 1, ts, nonce, sig, payload };
}

async function post(url: string, body: unknown, fetchImpl: typeof fetch): Promise<Record<string, unknown>> {
  if (!SCRIPT_URL_RE.test(url)) throw new ScriptError('script', 'That isn’t an Apps Script web app URL (it should end in /exec).');
  if (isOffline()) throw new ScriptError('offline', 'You’re offline.');
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, {
      method: 'POST', redirect: 'follow', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: ac.signal,
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
    });
    if (res.status === 408 || res.status === 429 || res.status >= 500) {
      throw new ScriptError('busy', 'Google is temporarily unavailable. Try again shortly.');
    }
    if (res.ok === false) throw new ScriptError('bad_response', NETWORK_HELP);
    // The connection can stall after headers arrive. Keep the timeout through body parsing.
    const reply: unknown = await res.json();
    if (!reply || typeof reply !== 'object' || !('ok' in reply) || typeof reply.ok !== 'boolean') {
      throw new ScriptError('network', NETWORK_HELP);
    }
    return reply;
  } catch (e) {
    if (e instanceof ScriptError) throw e;
    if (ac.signal.aborted || (e as Error)?.name === 'AbortError') throw new ScriptError('timeout', 'Google didn’t answer in time. Try another connection.');
    throw new ScriptError('network', NETWORK_HELP);
  } finally {
    clearTimeout(timer);
  }
}

const OUTDATED = 'Your sheet still runs an older script. Paste the latest Code.gs and deploy a New version (the URL stays the same).';

function fail(j: Record<string, unknown> | null): never {
  const err = String(j?.error ?? 'Script error');
  if (err === 'unauthorized') throw new ScriptError('unauthorized', 'Your script didn’t accept this device’s secret. If you changed the secret, enter the new one here.');
  if (err === 'clock') throw new ScriptError('clock', 'This device’s clock is more than 5 minutes off, so the script refused the request. Turn on Settings › General › Date & Time › Set Automatically.', { serverTime: j?.serverTime });
  if (err === 'replay') throw new ScriptError('network', 'The request was refused as a repeat. Trying again.');
  if (err === 'not_set_up') throw new ScriptError('not_set_up', 'Your script has no secret yet. Add PL_SECRET in Apps Script › Project Settings › Script properties, then try again.');
  if (err === 'busy') throw new ScriptError('busy', 'Your sheet is busy with another device. Trying again shortly.');
  if (err === 'other_dataset') throw new ScriptError('other_dataset', 'This sheet belongs to a different PocketLedger dataset.', { datasetId: j?.datasetId });
  if (err === 'Unknown action' || err === 'Wrong secret' || /^Set a real SECRET/.test(err)) throw new ScriptError('outdated', OUTDATED);
  if (err === 'drive_missing') throw new ScriptError('no_drive', 'Drive backups need the Drive service: paste appsscript.json from the setup guide and deploy a new version.');
  throw new ScriptError('script', err);
}

/**
 * One signed request. Success is only what the script itself confirms
 * (`ok: true` in its reply); anything else is an error.
 */
export async function scriptCall<T extends Record<string, unknown>>(c: Pick<Connection, 'url' | 'key'>, body: Record<string, unknown>, fetchImpl: typeof fetch = fetch): Promise<T> {
  if (!c.key) throw new ScriptError('needs_secret', 'Enter your PocketLedger secret on this device to sync again.');
  const j = await post(c.url, await sign(c.key, body), fetchImpl);
  if (!j || j.ok !== true) fail(j);
  return j as T;
}

export interface ScriptInfo {
  version: number;
  sheet: string;
  sheetId: string;
  seq: number;
  counts: Record<string, number>;
  drive: boolean;
  account: string;
  datasetId: string | null;
  devices: { id: string; label: string; at: string }[];
  info: { lastChange?: string; lastDevice?: string; verifiedAt?: string; checksum?: string; schema?: number };
}

export async function pingScript(c: Pick<Connection, 'url' | 'key'>, fetchImpl?: typeof fetch): Promise<ScriptInfo> {
  const r = await scriptCall<Record<string, unknown>>(c, { action: 'ping' }, fetchImpl);
  if (Number(r.version) < SCRIPT_VERSION) throw new ScriptError('outdated', OUTDATED);
  return r as unknown as ScriptInfo;
}

export type ScriptIdentity = { kind: 'pocketledger'; version: number; setup: 'ready' | 'needed' | 'unknown' } | { kind: 'other' } | { kind: 'unknown' };

/**
 * Ask the URL which script it is, with a plain GET (nothing secret sent).
 * PocketLedger's script answers {"ok":true,"app":"PocketLedger",...};
 * another script of yours (Work Clock answers {"ok":true}) is "other".
 */
export async function identifyScript(url: string, fetchImpl: typeof fetch = fetch): Promise<ScriptIdentity> {
  const u = url.trim();
  if (!SCRIPT_URL_RE.test(u) || isOffline()) return { kind: 'unknown' };
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 20_000);
  try {
    const res = await fetchImpl(u, { method: 'GET', redirect: 'follow', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: ac.signal });
    const j = (await res.json()) as Record<string, unknown> | null;
    if (j?.app === 'PocketLedger') return { kind: 'pocketledger', version: Number(j.version ?? 2), setup: j.setup === 'ready' || j.setup === 'needed' ? j.setup : 'unknown' };
    return j?.ok === true ? { kind: 'other' } : { kind: 'unknown' };
  } catch {
    return { kind: 'unknown' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Change the secret where the script checks it. The new secret is sent
 * masked with a keystream made from the old secret and this request's
 * nonce (never in plain form), plus a check value. Returns the connection
 * with its new key; your other devices then need the new secret.
 */
export async function rotateSecret(c: Connection, newSecret: string, fetchImpl: typeof fetch = fetch): Promise<Connection> {
  if (!c.key) throw new ScriptError('needs_secret', 'Enter the current secret on this device first.');
  const next = normalizeSecret(newSecret);
  if (!validSecret(next)) throw new ScriptError('script', 'That new secret isn’t valid.');
  const nonce = nonceHex();
  const stream: number[] = [];
  for (let i = 0; stream.length < next.length; i++) stream.push(...new Uint8Array(await crypto.subtle.sign('HMAC', c.key, enc.encode(`PLrotate\n${nonce}\n${i}`))));
  const plain = enc.encode(next);
  const wrapped = hex(plain.map((b, i) => b ^ (stream[i] as number)));
  const newKey = await keyFromSecret(next);
  const check = await hmacHex(newKey, `PLcheck\n${nonce}`);
  const j = await post(c.url, await sign(c.key, { action: 'rotate', wrapped, len: next.length, check }, nonce), fetchImpl);
  if (!j || j.ok !== true) fail(j);
  return { ...c, key: newKey };
}
