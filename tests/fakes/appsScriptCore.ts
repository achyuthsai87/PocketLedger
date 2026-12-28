/**
 * Runs the real apps-script/Code.gs (passed in as text) against an in-memory spreadsheet and
 * Drive folder, with just enough of the Apps Script API for the calls it
 * makes. Like Google Sheets, a plain string that looks like a number is
 * stored as a number unless it starts with an apostrophe, and a string
 * starting with "=" would run as a formula (recorded so tests can prove none
 * ever is).
 */

type Val = string | number | boolean;

export class FakeSheet {
  rows: Val[][] = [];
  hiddenCols = new Set<number>();
  formulas: string[] = [];
  constructor(public name: string) {}
  getName() { return this.name; }
  setName(n: string) { this.name = n; return this; }
  getLastRow() { return this.rows.length; }
  getLastColumn() { return this.rows.reduce((m, r) => Math.max(m, r.length), 0); }
  clear() { this.rows = []; return this; }
  setFrozenRows() { return this; }
  hideColumns(c: number) { this.hiddenCols.add(c); return this; }
  getRange(row: number, col: number, nr = 1, nc = 1) { return new FakeRange(this, row, col, nr, nc); }
  /** Header + rows as objects, for assertions. */
  records(): Record<string, Val>[] {
    const [head, ...rest] = this.rows;
    return rest.map((r) => Object.fromEntries((head ?? []).map((h, i) => [String(h), r[i] ?? ''])));
  }
}

class FakeRange {
  constructor(private s: FakeSheet, private r: number, private c: number, private nr: number, private nc: number) {}
  getValues(): Val[][] {
    const out: Val[][] = [];
    for (let i = 0; i < this.nr; i++) {
      const row: Val[] = [];
      for (let j = 0; j < this.nc; j++) row.push(this.s.rows[this.r - 1 + i]?.[this.c - 1 + j] ?? '');
      out.push(row);
    }
    return out;
  }
  getValue(): Val { return this.getValues()[0]?.[0] ?? ''; }
  setValues(values: Val[][]) {
    if (values.length !== this.nr || values.some((v) => v.length !== this.nc)) throw new Error('Range size mismatch');
    values.forEach((v, i) => {
      const rowIdx = this.r - 1 + i;
      while (this.s.rows.length <= rowIdx) this.s.rows.push([]);
      const row = this.s.rows[rowIdx] as Val[];
      v.forEach((cell, j) => {
        let stored: Val = cell;
        if (typeof cell === 'string' && cell.startsWith("'")) stored = cell.slice(1);
        else if (typeof cell === 'string' && cell.startsWith('=')) this.s.formulas.push(cell);
        else if (typeof cell === 'string' && /^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(cell)) stored = Number(cell);
        while (row.length < this.c - 1 + j) row.push('');
        row[this.c - 1 + j] = stored;
      });
    });
    return this;
  }
  setNumberFormat() { return this; }
  setFontWeight() { return this; }
}

export class FakeSpreadsheet {
  sheets: FakeSheet[] = [new FakeSheet('Sheet1')];
  getName() { return 'My PocketLedger'; }
  getSheets() { return [...this.sheets]; }
  getSheetByName(n: string) { return this.sheets.find((s) => s.name === n) ?? null; }
  insertSheet(n: string) {
    if (this.getSheetByName(n)) throw new Error(`A sheet named ${n} already exists`);
    const s = new FakeSheet(n);
    this.sheets.push(s);
    return s;
  }
  deleteSheet(s: FakeSheet) { this.sheets = this.sheets.filter((x) => x !== s); }
  tab(n: string) { return this.getSheetByName(n); }
}

export interface DriveFile {
  id: string; name: string; mimeType: string; parents: string[]; appProperties?: Record<string, string>;
  content: string; trashed: boolean; createdTime: string; size: string; sha256Checksum?: string;
}

export class FakeDrive {
  files = new Map<string, DriveFile>();
  private n = 0;
  /** Simulate Drive storing something other than what was sent. */
  corruptNextUpload = false;
  Files = {
    create: (res: Partial<DriveFile>, blob: { content: string } | null) => {
      const id = `file${++this.n}`;
      let content = blob?.content ?? '';
      if (blob && this.corruptNextUpload) { this.corruptNextUpload = false; content = content.slice(0, -2) + 'xx'; }
      const isFolder = res.mimeType === 'application/vnd.google-apps.folder';
      this.files.set(id, {
        id, name: String(res.name), mimeType: String(res.mimeType), parents: res.parents ?? [], appProperties: res.appProperties,
        content, trashed: false, createdTime: new Date(Date.UTC(2026, 0, 1, 0, 0, this.n)).toISOString(),
        size: String(new TextEncoder().encode(content).length), sha256Checksum: isFolder ? undefined : sha256Hex(content),
      });
      return { id };
    },
    get: (id: string) => {
      const f = this.files.get(id);
      if (!f) throw new Error('File not found');
      return { ...f };
    },
    list: (opt: { q: string }) => {
      const m = /^'([^']+)' in parents and trashed = false(?: and name = '([^']+)')?$/.exec(opt.q);
      if (!m) throw new Error('unsupported query');
      return { files: [...this.files.values()].filter((f) => f.parents.includes(m[1] as string) && !f.trashed && (!m[2] || f.name === m[2])).map((f) => ({ ...f })) };
    },
    update: (res: { trashed?: boolean }, id: string) => {
      const f = this.files.get(id);
      if (!f) throw new Error('File not found');
      if (res.trashed != null) f.trashed = res.trashed;
      return { id };
    },
  };
  live(namePattern = /./) {
    return [...this.files.values()].filter((f) => !f.trashed && f.mimeType !== 'application/vnd.google-apps.folder' && namePattern.test(f.name));
  }
}

export interface FakeScript {
  ss: FakeSpreadsheet;
  drive: FakeDrive;
  fetch: typeof fetch;
  /** Every request body the app sent. */
  calls: Record<string, unknown>[];
  /** Fail the next matching request before it reaches the script (network down). */
  failWhen: (pred: (body: Record<string, unknown>) => boolean) => void;
  /** Let the next matching request run on the script, then lose the reply. */
  loseReplyWhen: (pred: (body: Record<string, unknown>) => boolean) => void;
  props: Map<string, string>;
}

/**
 * `secret` goes where you put it in real life: Script properties (PL_SECRET).
 * Pass null for a script that hasn't been given a secret yet.
 */
export function loadAppsScriptFrom(codeGs: string, secret: string | null, opts: { ss?: FakeSpreadsheet; drive?: FakeDrive | null; props?: Map<string, string>; now?: () => number } = {}): FakeScript {
  const ss = opts.ss ?? new FakeSpreadsheet();
  const drive = opts.drive === undefined ? new FakeDrive() : opts.drive;
  const props = opts.props ?? new Map<string, string>();
  if (secret !== null && !props.has('PL_SECRET')) props.set('PL_SECRET', secret);
  const source = codeGs;
  const cache = new Map<string, { v: string; until: number }>();
  const clock = opts.now ?? (() => Date.now());
  let uuid = 0;
  const env: Record<string, unknown> = {
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text: string) => ({ setMimeType() { return this; }, text }),
    },
    SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k: string) => props.get(k) ?? null,
        getProperties: () => Object.fromEntries(props),
        setProperty: (k: string, v: string) => { props.set(k, v); },
        deleteProperty: (k: string) => { props.delete(k); },
      }),
    },
    Utilities: {
      sleep() {},
      getUuid: () => `0000-${(++uuid).toString(16).padStart(8, '0')}-aaaa`,
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' },
      computeDigest: (_alg: string, text: string) => toSigned(sha256Bytes(new TextEncoder().encode(text))),
      // Like Apps Script: bytes are signed (-128..127).
      computeHmacSha256Signature: (value: number[], key: number[]) => toSigned(hmacSha256(toUnsigned(key), toUnsigned(value))),
      newBlob: (content: string) => ({ content, getBytes: () => toSigned(new TextEncoder().encode(content)) }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k: string) => { const e = cache.get(k); return e && e.until > clock() ? e.v : null; },
        put: (k: string, v: string, s: number) => { cache.set(k, { v, until: clock() + s * 1000 }); },
      }),
    },
    Session: { getEffectiveUser: () => ({ getEmail: () => 'me@example.com' }) },
    Date: class extends Date {
      constructor(...a: ConstructorParameters<typeof Date>) {
        if (a.length) super(...a);
        else super(clock());
      }
      static now() { return clock(); }
    },
    ScriptApp: { getOAuthToken: () => 'token' },
    UrlFetchApp: {
      fetch: (url: string) => {
        const id = /files\/([^?]+)\?alt=media$/.exec(url)?.[1];
        const f = id ? drive?.files.get(decodeURIComponent(id)) : undefined;
        return { getResponseCode: () => (f ? 200 : 404), getContentText: () => f?.content ?? '' };
      },
    },
  };
  if (drive) env.Drive = drive;
  const names = Object.keys(env);
  const make = new Function(...names, `${source}\nreturn { doPost: doPost, doGet: doGet };`) as (...a: unknown[]) => { doPost: (e: unknown) => { text: string }; doGet: () => { text: string } };
  const { doPost, doGet } = make(...names.map((n) => env[n]));
  const calls: Record<string, unknown>[] = [];
  let fail: ((b: Record<string, unknown>) => boolean) | null = null;
  let lose: ((b: Record<string, unknown>) => boolean) | null = null;
  const fakeFetch = (async (_url: string, init?: RequestInit) => {
    if ((init?.method ?? 'GET') === 'GET') {
      const out = doGet();
      return { json: async () => JSON.parse(out.text) } as Response;
    }
    const raw = String(init?.body);
    const outer = JSON.parse(raw) as Record<string, unknown>;
    // Signed requests carry the real request as a string; tests look at that.
    let body = outer;
    if (typeof outer.payload === 'string') {
      try { body = { ...(JSON.parse(outer.payload) as Record<string, unknown>), _signed: outer }; } catch { /* left as sent */ }
    }
    calls.push(body);
    if (fail?.(body)) {
      fail = null;
      throw new TypeError('Failed to fetch');
    }
    const out = doPost({ postData: { contents: raw } });
    if (lose?.(body)) {
      lose = null;
      throw new TypeError('Failed to fetch');
    }
    return { json: async () => JSON.parse(out.text) } as Response;
  }) as typeof fetch;
  return { ss, drive: drive as FakeDrive, fetch: fakeFetch, calls, props, failWhen: (p) => { fail = p; }, loseReplyWhen: (p) => { lose = p; } };
}

/* A small synchronous SHA-256 (the fake needs Apps Script's synchronous computeDigest). */
const K = Uint32Array.from([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
function sha256Bytes(msg: Uint8Array): Uint8Array {
  const len = msg.length, padded = new Uint8Array(((len + 9 + 63) >> 6) << 6);
  padded.set(msg);
  padded[len] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 4, len * 8);
  view.setUint32(padded.length - 8, Math.floor((len * 8) / 2 ** 32));
  const h = Uint32Array.from([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  const rot = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15] as number, b = w[i - 2] as number;
      w[i] = ((w[i - 16] as number) + (rot(a, 7) ^ rot(a, 18) ^ (a >>> 3)) + (w[i - 7] as number) + (rot(b, 17) ^ rot(b, 19) ^ (b >>> 10))) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h as unknown as number[];
    for (let i = 0; i < 64; i++) {
      const t1 = ((hh as number) + (rot(e as number, 6) ^ rot(e as number, 11) ^ rot(e as number, 25)) + (((e as number) & (f as number)) ^ (~(e as number) & (g as number))) + (K[i] as number) + (w[i] as number)) >>> 0;
      const t2 = ((rot(a as number, 2) ^ rot(a as number, 13) ^ rot(a as number, 22)) + (((a as number) & (b as number)) ^ ((a as number) & (c as number)) ^ ((b as number) & (c as number)))) >>> 0;
      hh = g; g = f; f = e; e = ((d as number) + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    [a, b, c, d, e, f, g, hh].forEach((v, i) => { h[i] = ((h[i] as number) + (v as number)) >>> 0; });
  }
  const out = new Uint8Array(32);
  const ov = new DataView(out.buffer);
  h.forEach((v, i) => ov.setUint32(i * 4, v));
  return out;
}
const sha256Hex = (text: string) => [...sha256Bytes(new TextEncoder().encode(text))].map((b) => b.toString(16).padStart(2, '0')).join('');

const toSigned = (u: Uint8Array | number[]) => [...u].map((b) => (b > 127 ? b - 256 : b));
const toUnsigned = (s: number[]) => Uint8Array.from(s.map((b) => (b + 256) % 256));

/** HMAC-SHA-256 (RFC 2104) on top of the small SHA-256 above. */
function hmacSha256(key: Uint8Array, msg: Uint8Array): Uint8Array {
  let k = key.length > 64 ? sha256Bytes(key) : key;
  const block = new Uint8Array(64);
  block.set(k);
  k = block;
  const inner = new Uint8Array(64 + msg.length), outer = new Uint8Array(64 + 32);
  for (let i = 0; i < 64; i++) {
    inner[i] = (k[i] as number) ^ 0x36;
    outer[i] = (k[i] as number) ^ 0x5c;
  }
  inner.set(msg, 64);
  outer.set(sha256Bytes(inner), 64);
  return sha256Bytes(outer);
}
