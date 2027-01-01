/**
 * @OnlyCurrentDoc
 *
 * PocketLedger: Google Sheets sync + Google Drive backups (Apps Script web app).
 * Version 3. Setup steps are in apps-script/README.md.
 *
 * Security. There is no secret in this code (the repository may be public).
 * Your secret lives in Project Settings > Script properties as PL_SECRET,
 * which only your Google account can see. Every request must be signed with
 * HMAC-SHA-256 using that secret over a timestamp, a one-time nonce and the
 * SHA-256 of the request; the secret itself is never sent. Requests with a
 * missing or wrong signature, a timestamp more than 5 minutes off, or a
 * nonce already used are refused before any data is read or changed.
 * Used nonces are kept in Script Properties (durable, unlike the cache, which
 * Google may empty at any time), and every request runs inside the script lock,
 * so two devices or two retries can never both get the same nonce accepted.
 *
 * Sheets sync. Each record is one row with a stable ID and a revision.
 * The app sends only records that changed. A row is updated only if the app's
 * change is based on the revision in the sheet, so a newer change made on
 * another device is never overwritten: it comes back as a conflict.
 * Re-sending the same change is recognised (same revision), so retries never
 * duplicate anything. Deleted records stay as rows marked "Removed".
 *
 * Drive backups. Encrypted JSON files go into a "PocketLedger backups"
 * folder that this script creates. Each upload is checked against Drive's
 * own SHA-256 checksum before any older file is replaced, and old files are
 * moved to Drive's trash (not deleted outright).
 *
 * Permissions (see appsscript.json): this spreadsheet only, files this
 * script creates in Drive only, and fetching those files back for a restore.
 * Nothing is written to logs.
 */
const SCRIPT_VERSION = 3;
const MAX_SKEW_MS = 5 * 60 * 1000;   // signed requests must be this fresh
const NONCE_KEEP_MS = 2 * MAX_SKEW_MS + 60 * 1000;  // used nonces are remembered this long (a request can be valid for at most +/-5 minutes, so 11 is enough)
const NONCE_SHARD_MAX = 120;    // nonces kept per property (each is ~55 bytes; a property holds 9 KB)
const MAX_BODY = 30000000;      // characters per request (backups can be a few MB)
const MAX_RECORDS = 2000;       // records per request
const MAX_CELL = 45000;         // characters per cell (Sheets allows 50,000)
const TAB_RE = /^[A-Z][A-Za-z ]{1,30}$/;
const ID_RE = /^[A-Za-z0-9_.:-]{1,80}$/;
const REV_RE = /^r[A-Za-z0-9]{6,63}$/;
const DEV_RE = /^d[A-Za-z0-9]{6,63}$/;
const SYS = ["Removed", "_id", "_rev", "_base", "_device", "_updated", "_seq", "_json"];
const META_TAB = "Sync Metadata";
const FOLDER_NAME = "PocketLedger backups";
const DATED_RE = /^PocketLedger_(\d{4}-\d{2}-\d{2})\.json$/;
const LATEST = "PocketLedger_latest.json";

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
function bad_(msg) { return out_({ ok: false, error: msg || "Bad request" }); }

// Constant-time comparison so response timing can't leak the secret.
function same_(a, b) {
  a = String(a || ""); b = String(b || "");
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

// Plain values only. Text a spreadsheet could read as a formula is stored as text.
function cell_(v) {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return isFinite(v) ? v : "";
  if (typeof v === "boolean") return v;
  if (typeof v !== "string") throw new Error("bad cell");
  if (v.length > MAX_CELL) throw new Error("cell too long");
  return /^[=+\-@]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v) ? "'" + v : v;
}
// IDs and revisions are always stored as text (never turned into numbers or dates).
function text_(v) { return "'" + String(v == null ? "" : v); }

function props_() { return PropertiesService.getScriptProperties(); }

/* ---------------- request signing ---------------- */

function secret_() {
  // Same reading as the app: ignore spaces, dashes and case; O is 0, I and L are 1.
  const s = String(props_().getProperty("PL_SECRET") || "").toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return /^[0-9A-Z]{40,128}$/.test(s) ? s : "";
}
function bytes_(s) { return Utilities.newBlob(String(s)).getBytes(); }
function hex_(bytes) { return bytes.map(function (x) { return ((x + 256) % 256).toString(16).padStart(2, "0"); }).join(""); }
function hmac_(key, msg) { return Utilities.computeHmacSha256Signature(bytes_(msg), bytes_(key)); }

/**
 * Remember a nonce, durably. Nonces live in Script Properties, sharded by their first two
 * characters ("nonce.ab" holds a small JSON map of nonce -> time), and entries older than
 * NONCE_KEEP_MS are dropped on the way: by then the request's own timestamp has expired, so
 * it could not be replayed anyway. Returns null when the nonce is new (now recorded),
 * "replay" when it was already used, or "busy" when a shard is full (refuse rather than
 * forget a nonce that is still valid). The caller holds the script lock, which is what makes
 * this read-then-write safe across devices and overlapping requests.
 */
function useNonce_(nonce) {
  const p = props_(), key = "nonce." + nonce.slice(0, 2), now = Date.now();
  let m = {};
  try { m = JSON.parse(p.getProperty(key) || "{}"); } catch (_) { m = {}; }
  if (!m || typeof m !== "object" || Array.isArray(m)) m = {};
  Object.keys(m).forEach(function (n) { if (typeof m[n] !== "number" || now - m[n] > NONCE_KEEP_MS) delete m[n]; });
  if (Object.prototype.hasOwnProperty.call(m, nonce)) return "replay";
  if (Object.keys(m).length >= NONCE_SHARD_MAX) return "busy";
  m[nonce] = now;
  p.setProperty(key, JSON.stringify(m));
  return null;
}

/**
 * Check a signed request: {v: 1, ts, nonce, sig, payload}. Returns
 * {payload} (the parsed request) or {error}. Nothing else runs first.
 */
function auth_(b) {
  const key = secret_();
  if (!key) return { error: "not_set_up" };
  if (!b || b.v !== 1 || typeof b.payload !== "string" || !/^\d{12,14}$/.test(String(b.ts)) || !/^[0-9a-f]{32}$/.test(String(b.nonce)) || !/^[0-9a-f]{64}$/.test(String(b.sig))) return { error: "unauthorized" };
  if (!same_(b.sig, hex_(hmac_(key, "PL1\n" + b.ts + "\n" + b.nonce + "\n" + sha256Hex_(b.payload))))) return { error: "unauthorized" };
  if (Math.abs(Date.now() - Number(b.ts)) > MAX_SKEW_MS) return { error: "clock", serverTime: Date.now() };
  const used = useNonce_(b.nonce);
  if (used) return { error: used };
  try {
    const p = JSON.parse(b.payload);
    return p && typeof p === "object" && !Array.isArray(p) ? { payload: p } : { error: "Bad request" };
  } catch (_) {
    return { error: "Bad request" };
  }
}

/**
 * Change the secret. The new one arrives masked with a keystream made from
 * the old secret and this request's nonce (never in plain form), plus a
 * check value so a wrong decode is refused.
 */
function rotate_(p, nonce) {
  const len = Number(p.len), wrapped = String(p.wrapped || "");
  if (!(len >= 40 && len <= 128) || !/^[0-9a-f]+$/.test(wrapped) || wrapped.length !== len * 2) return bad_();
  const old = secret_();
  let stream = [];
  for (let i = 0; stream.length < len; i++) stream = stream.concat(hmac_(old, "PLrotate\n" + nonce + "\n" + i));
  let next = "";
  for (let i = 0; i < len; i++) next += String.fromCharCode((parseInt(wrapped.substr(i * 2, 2), 16) ^ ((stream[i] + 256) % 256)) & 255);
  if (!/^[0-9A-Z]{40,128}$/.test(next) || !same_(p.check, hex_(hmac_(next, "PLcheck\n" + nonce)))) return bad_();
  props_().setProperty("PL_SECRET", next);
  return out_({ ok: true });
}
function seq_() { return Number(props_().getProperty("seq") || 0); }
function sheetId_() {
  let id = props_().getProperty("sheetId");
  if (!id) { id = "s" + Utilities.getUuid().replace(/-/g, ""); props_().setProperty("sheetId", id); }
  return id;
}

/* ---------------- sheet helpers ---------------- */

function header_(sh) {
  const n = sh.getLastColumn();
  return n ? sh.getRange(1, 1, 1, n).getValues()[0].map(String) : [];
}

// Get a data tab, creating it (or adding missing columns) as needed.
function tab_(ss, name, readable) {
  let sh = ss.getSheetByName(name);
  const want = (readable || []).concat(SYS);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, want.length).setValues([want.map(cell_)]);
    try {
      sh.getRange(1, 1, 1, want.length).setFontWeight("bold");
      sh.setFrozenRows(1);
      want.forEach(function (h, i) { if (h.indexOf("_") === 0) sh.hideColumns(i + 1); });
    } catch (_) {}
  } else {
    const have = header_(sh);
    const missing = want.filter(function (h) { return have.indexOf(h) < 0; });
    if (missing.length) {
      sh.getRange(1, have.length + 1, 1, missing.length).setValues([missing.map(cell_)]);
      try { missing.forEach(function (h, i) { if (h.indexOf("_") === 0) sh.hideColumns(have.length + i + 1); }); } catch (_) {}
    }
  }
  const head = header_(sh), col = {};
  head.forEach(function (h, i) { if (!(h in col)) col[h] = i; });
  return { sh: sh, head: head, col: col };
}

// id -> { row, rev, base, device, del, updated } for every data row of a tab.
function index_(t) {
  const sh = t.sh, n = sh.getLastRow() - 1, map = {};
  if (n <= 0) return map;
  const need = ["Removed", "_id", "_rev", "_base", "_device", "_updated"].map(function (h) { return t.col[h]; });
  const lo = Math.min.apply(null, need), hi = Math.max.apply(null, need);
  const block = sh.getRange(2, lo + 1, n, hi - lo + 1).getValues();
  const at = function (r, h) { return block[r][t.col[h] - lo]; };
  for (let r = 0; r < n; r++) {
    const id = String(at(r, "_id"));
    if (!id) continue;
    map[id] = { row: r + 2, rev: String(at(r, "_rev")), base: String(at(r, "_base")), device: String(at(r, "_device")), del: String(at(r, "Removed")) === "Yes", updated: String(at(r, "_updated")) };
  }
  return map;
}

function sysCells_(rec, dev, now, seq) {
  return { "Removed": rec.del ? "Yes" : "", "_id": text_(rec.id), "_rev": text_(rec.rev), "_base": text_(rec.base || ""), "_device": text_(dev), "_updated": text_(now), "_seq": seq, "_json": cell_(rec.json || "") };
}

// A full row for this record. Columns the app doesn't send (for example
// ones you added yourself) keep their current value; a removed record keeps
// its last readable values so the sheet still shows what it was.
function rowFor_(t, rec, header, sys, current) {
  const row = current ? current.slice() : t.head.map(function () { return ""; });
  while (row.length < t.head.length) row.push("");
  if (!rec.del) header.forEach(function (h, i) { if (h in t.col && h.indexOf("_") !== 0 && h !== "Removed") row[t.col[h]] = cell_(rec.cells[i]); });
  Object.keys(sys).forEach(function (h) { row[t.col[h]] = sys[h]; });
  return row;
}

function info_() {
  try { return JSON.parse(props_().getProperty("metaInfo") || "{}") || {}; } catch (_) { return {}; }
}
function setInfo_(patch) {
  const i = info_();
  Object.keys(patch).forEach(function (k) { i[k] = patch[k]; });
  props_().setProperty("metaInfo", JSON.stringify(i));
  return i;
}

function writeMeta_(ss) {
  const i = info_();
  let sh = ss.getSheetByName(META_TAB);
  if (!sh) sh = ss.insertSheet(META_TAB);
  const counts = i.counts ? Object.keys(i.counts).sort().map(function (k) { return k + ": " + i.counts[k]; }).join(", ") : "";
  const rows = [
    ["Key", "Value"],
    ["Database ID", String(props_().getProperty("datasetId") || "")],
    ["Sheet ID", sheetId_()],
    ["Schema version", String(i.schema || "")],
    ["Cloud revision", String(seq_())],
    ["Last change", String(i.lastChange || "")],
    ["Last device", String(i.lastDevice || "")],
    ["Record counts", counts],
    ["Last verified", String(i.verifiedAt || "")],
    ["Verified checksum", String(i.checksum || "")],
    ["Script version", String(SCRIPT_VERSION)],
    ["Note", "Managed by PocketLedger. Edit records in the app, not here."],
  ];
  sh.clear();
  sh.getRange(1, 1, rows.length, 2).setNumberFormat("@").setValues(rows);
  try { sh.getRange(1, 1, 1, 2).setFontWeight("bold"); sh.setFrozenRows(1); } catch (_) {}
}

function dataTabs_(ss) {
  return ss.getSheets().filter(function (s) { const n = s.getName(); return n !== META_TAB && TAB_RE.test(n); })
    .map(function (s) { return s.getName(); }).sort();
}

/* ---------------- actions: sync ---------------- */

function tabInfo_(ss, name) {
  const t = { sh: ss.getSheetByName(name) };
  t.head = header_(t.sh); t.col = {};
  t.head.forEach(function (h, i) { if (!(h in t.col)) t.col[h] = i; });
  return ["_id", "Removed", "_rev", "_base", "_device", "_updated"].every(function (h) { return h in t.col; }) ? t : null;
}

function liveCounts_(ss) {
  const counts = {};
  dataTabs_(ss).forEach(function (name) {
    const t = tabInfo_(ss, name);
    if (!t) return;
    const idx = index_(t);
    counts[name] = Object.keys(idx).filter(function (k) { return !idx[k].del; }).length;
  });
  return counts;
}

function devices_() {
  const all = props_().getProperties(), out = [];
  Object.keys(all).forEach(function (k) {
    if (k.indexOf("seen.") !== 0) return;
    try { const d = JSON.parse(all[k]); out.push({ id: k.slice(5), label: String(d.label || ""), at: String(d.at || "") }); } catch (_) {}
  });
  return out;
}

function account_() {
  try { return String(Session.getEffectiveUser().getEmail() || ""); } catch (_) { return ""; }
}

function ping_(ss) {
  const counts = liveCounts_(ss);
  setInfo_({ counts: counts });
  return out_({ ok: true, version: SCRIPT_VERSION, sheet: String(SpreadsheetApp.getActiveSpreadsheet().getName() || "").slice(0, 80), sheetId: sheetId_(), seq: seq_(), counts: counts, drive: typeof Drive !== "undefined", account: account_(), datasetId: props_().getProperty("datasetId") || null, devices: devices_(), info: info_() });
}

// Check the sheet: live records per tab and a checksum of every live record's id and revision.
function verifySheet_(ss) {
  const counts = {}, lines = [];
  dataTabs_(ss).forEach(function (name) {
    const t = tabInfo_(ss, name);
    if (!t) return;
    const idx = index_(t);
    Object.keys(idx).forEach(function (id) { if (!idx[id].del) lines.push(name + "|" + id + "|" + idx[id].rev); });
    counts[name] = Object.keys(idx).filter(function (k) { return !idx[k].del; }).length;
  });
  lines.sort();
  const checksum = sha256Hex_(lines.join("\n"));
  const at = new Date().toISOString();
  setInfo_({ counts: counts, checksum: checksum, verifiedAt: at });
  writeMeta_(ss);
  return out_({ ok: true, seq: seq_(), counts: counts, checksum: checksum, records: lines.length, verifiedAt: at, datasetId: props_().getProperty("datasetId") || null });
}

function push_(ss, b) {
  const recs = b.records, heads = b.headers, dev = String(b.device || ""), label = String(b.label || "").slice(0, 40);
  if (!DEV_RE.test(dev) || !Array.isArray(recs) || !recs.length || recs.length > MAX_RECORDS || !heads || typeof heads !== "object") return bad_();
  const seen = {};
  for (let i = 0; i < recs.length; i++) {
    const r = recs[i];
    if (!r || !TAB_RE.test(String(r.tab)) || r.tab === META_TAB || !ID_RE.test(String(r.id)) || !REV_RE.test(String(r.rev))) return bad_();
    if (!(r.base === null || REV_RE.test(String(r.base))) || typeof r.del !== "boolean") return bad_();
    if (seen[r.tab + "|" + r.id]) return bad_();
    seen[r.tab + "|" + r.id] = true;
    const h = heads[r.tab];
    if (!Array.isArray(h) || h.length > 40 || h.some(function (x) { return typeof x !== "string" || x.length > 40 || x.indexOf("_") === 0 || x === "Removed"; })) return bad_();
    if (!r.del && (typeof r.json !== "string" || r.json.length > MAX_CELL || !Array.isArray(r.cells) || r.cells.length !== h.length)) return bad_();
  }
  const force = b.force === true, prevSeq = seq_(), seq = prevSeq + 1, now = new Date().toISOString();
  // The dataset this sheet belongs to: set once (or when you replace the sheet with a device's data).
  const ds = props_().getProperty("datasetId");
  if (typeof b.dataset === "string" && /^ds[0-9a-z]{8,64}$/.test(b.dataset)) {
    if (!ds) props_().setProperty("datasetId", b.dataset);
    else if (ds !== b.dataset && !force) return out_({ ok: false, error: "other_dataset", datasetId: ds });
    else if (force) props_().setProperty("datasetId", b.dataset);
  }
  const results = new Array(recs.length);
  let wrote = 0;
  const tabs = {};
  recs.forEach(function (r, i) { (tabs[r.tab] = tabs[r.tab] || []).push(i); });
  Object.keys(tabs).forEach(function (name) {
    const t = tab_(ss, name, heads[name]), idx = index_(t), appends = [], updates = [];
    tabs[name].forEach(function (i) {
      const r = recs[i], cur = idx[r.id];
      if (!cur) {
        // A record removed before it ever reached the sheet: nothing to write.
        if (!r.del) appends.push(i);
        results[i] = { s: "ok" };
        return;
      }
      if (cur.rev === r.rev) { results[i] = { s: "same" }; return; }
      // Our own earlier write from the same starting point (its reply was lost) may be superseded.
      const ours = cur.device === dev && cur.base === String(r.base || "");
      if (force || cur.rev === r.base || ours) { updates.push({ i: i, row: cur.row }); results[i] = { s: "ok" }; return; }
      results[i] = { s: "conflict", rev: cur.rev, del: cur.del, device: cur.device, updated: cur.updated, json: String(t.sh.getRange(cur.row, t.col["_json"] + 1).getValue()) };
    });
    if (appends.length) {
      const rows = appends.map(function (i) { return rowFor_(t, recs[i], heads[name], sysCells_(recs[i], dev, now, seq), null); });
      t.sh.getRange(t.sh.getLastRow() + 1, 1, rows.length, t.head.length).setValues(rows);
      wrote += rows.length;
    }
    if (updates.length > 10) {
      // Many scattered rows: one read and one write of the whole table.
      const n = t.sh.getLastRow() - 1, data = t.sh.getRange(2, 1, n, t.head.length).getValues();
      updates.forEach(function (u) { data[u.row - 2] = rowFor_(t, recs[u.i], heads[name], sysCells_(recs[u.i], dev, now, seq), data[u.row - 2]); });
      t.sh.getRange(2, 1, n, t.head.length).setValues(data);
    } else {
      updates.forEach(function (u) {
        const range = t.sh.getRange(u.row, 1, 1, t.head.length);
        range.setValues([rowFor_(t, recs[u.i], heads[name], sysCells_(recs[u.i], dev, now, seq), range.getValues()[0])]);
      });
    }
    wrote += updates.length;
  });
  if (wrote) {
    props_().setProperty("seq", String(seq));
    setInfo_({ lastChange: now, lastDevice: label + " (" + dev.slice(0, 7) + ")", schema: Number(b.schema) || info_().schema || "" });
    writeMeta_(ss);
  }
  const seenKey = "seen." + dev, prev = props_().getProperty(seenKey);
  let prevSeen = null;
  try { prevSeen = prev ? JSON.parse(prev) : null; } catch (_) {}
  if (!prevSeen || prevSeen.label !== label || Date.now() - Date.parse(prevSeen.at) > 3600000) props_().setProperty(seenKey, JSON.stringify({ label: label, at: now }));
  return out_({ ok: true, prevSeq: prevSeq, seq: wrote ? seq : prevSeq, sheetId: sheetId_(), datasetId: props_().getProperty("datasetId") || null, results: results });
}

// Rows changed after change number `since`, oldest tab first, in pages.
function int_(v) { return typeof v === "number" && isFinite(v) && Math.floor(v) === v && v >= 0; }

function changes_(ss, b) {
  // Only well-formed requests: whole numbers, and a cursor exactly as this script hands it out.
  if (!int_(b.since) || (b.limit !== undefined && !int_(b.limit))) return bad_();
  if (b.cursor !== undefined && b.cursor !== null && !(typeof b.cursor === "object" && TAB_RE.test(String(b.cursor.tab)) && int_(b.cursor.row))) return bad_();
  const since = b.since;
  const limit = Math.min(MAX_RECORDS, Math.max(1, b.limit || 1000));
  const cur = b.cursor || null;
  const names = dataTabs_(ss);
  const out = [];
  let chars = 0, next = null, ti = cur ? names.indexOf(String(cur.tab)) : 0;
  if (ti < 0) ti = 0;
  for (; ti < names.length && !next; ti++) {
    const sh = ss.getSheetByName(names[ti]), head = header_(sh), col = {};
    head.forEach(function (h, i) { if (!(h in col)) col[h] = i; });
    if (!SYS.every(function (h) { return h in col; })) continue;
    const n = sh.getLastRow() - 1;
    if (n <= 0) continue;
    const start = cur && names[ti] === String(cur.tab) ? cur.row : 0;
    const seqs = sh.getRange(2, col["_seq"] + 1, n, 1).getValues();
    const hit = [];
    for (let r = start; r < n; r++) if (Number(seqs[r][0]) > since) hit.push(r);
    if (!hit.length) continue;
    const lo = Math.min.apply(null, SYS.map(function (h) { return col[h]; })), hi = Math.max.apply(null, SYS.map(function (h) { return col[h]; }));
    const block = hit.length > 50 ? sh.getRange(2, lo + 1, n, hi - lo + 1).getValues() : null;
    for (let k = 0; k < hit.length; k++) {
      const r = hit[k];
      if (out.length >= limit || chars > 5000000) { next = { tab: names[ti], row: r }; break; }
      const row = block ? block[r] : sh.getRange(r + 2, lo + 1, 1, hi - lo + 1).getValues()[0];
      const v = function (h) { return row[col[h] - lo]; };
      const json = String(v("_json"));
      chars += json.length + 200;
      out.push({ tab: names[ti], id: String(v("_id")), rev: String(v("_rev")), base: String(v("_base")) || null, device: String(v("_device")), del: String(v("Removed")) === "Yes", updated: String(v("_updated")), seq: Number(v("_seq")), json: json });
    }
  }
  return out_({ ok: true, seq: seq_(), sheetId: sheetId_(), datasetId: props_().getProperty("datasetId") || null, records: out, cursor: next });
}

/* ---------------- actions: Drive backups ---------------- */

function needDrive_() {
  if (typeof Drive === "undefined") throw new Error("drive_missing");
}

function folder_() {
  const p = props_(), id = p.getProperty("backupFolder");
  if (id) {
    try {
      const f = Drive.Files.get(id, { fields: "id,trashed" });
      if (f && !f.trashed) return f.id;
    } catch (_) {}
  }
  const f = Drive.Files.create({ name: FOLDER_NAME, mimeType: "application/vnd.google-apps.folder" }, null, { fields: "id" });
  p.setProperty("backupFolder", f.id);
  return f.id;
}

function files_(folder) {
  const all = [];
  let token = null;
  do {
    const opt = { q: "'" + folder + "' in parents and trashed = false", fields: "nextPageToken, files(id,name,size,createdTime,sha256Checksum,appProperties)", pageSize: 200 };
    if (token) opt.pageToken = token;
    const res = Drive.Files.list(opt);
    (res.files || []).forEach(function (f) { all.push(f); });
    token = res.nextPageToken || null;
  } while (token);
  return all;
}

function describe_(f) {
  const a = f.appProperties || {}, m = DATED_RE.exec(f.name);
  return { id: f.id, name: f.name, date: m ? m[1] : null, size: Number(f.size || 0), sha256: f.sha256Checksum || null, createdTime: f.createdTime || null,
    device: a.device || "", appVersion: a.appVersion || "", schema: Number(a.schema || 0), keyId: a.keyId || "", encrypted: a.enc === "1", transactions: Number(a.tx || 0), accounts: Number(a.acc || 0) };
}

function sha256Hex_(text) {
  const d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8);
  return d.map(function (x) { return ((x + 256) % 256).toString(16).padStart(2, "0"); }).join("");
}

// Create a file and confirm Drive stored exactly what was sent; otherwise remove it.
function createVerified_(folder, name, content, sha, appProperties) {
  const blob = Utilities.newBlob(content, "application/json", name);
  const f = Drive.Files.create({ name: name, parents: [folder], mimeType: "application/json", appProperties: appProperties }, blob, { fields: "id" });
  try {
    const got = Drive.Files.get(f.id, { fields: "id,name,size,createdTime,sha256Checksum,appProperties" });
    const digest = got.sha256Checksum || sha256Hex_(driveContent_(f.id));
    if (digest !== sha) throw new Error("verify_failed");
    return got;
  } catch (error) {
    trash_(f.id);
    throw error;
  }
}

function trash_(id) { Drive.Files.update({ trashed: true }, id, null, { fields: "id" }); }

/* Receipt files are independent of daily backup retention. No delete action. */
function findReceipt_(folder, sha) {
  const name = "receipt-" + sha + ".enc.json";
  const files = Drive.Files.list({q:"'" + folder + "' in parents and trashed = false and name = '" + name + "'",
    fields:"files(id,name,size,sha256Checksum,appProperties)"}).files || [];
  return files.find(function(f) { return f.name === name && f.appProperties && f.appProperties.receipt === "1" &&
    (!f.sha256Checksum || f.sha256Checksum === sha); });
}

function saveReceipt_(b) {
  needDrive_();
  if (b.sheetId !== sheetId_() || !b.dataset || b.dataset !== props_().getProperty("datasetId")) {
    return out_({ok:false, error:"other_dataset"});
  }
  const content = b.content;
  if (typeof content !== "string" || content.length > 5000000 || sha256Hex_(content) !== b.sha256) return bad_();
  const envelope = JSON.parse(content);
  if (envelope.version !== 1 || !envelope.iv || !envelope.salt || !envelope.data) return bad_();
  let folder = props_().getProperty("receiptFolder");
  if (!folder) {
    const created = Drive.Files.create({name:"PocketLedger receipts", mimeType:"application/vnd.google-apps.folder"}, null, {fields:"id"});
    folder = created.id;
    props_().setProperty("receiptFolder", folder);
  }
  const file = findReceipt_(folder, b.sha256) || createVerified_(folder, "receipt-" + b.sha256 + ".enc.json", content, b.sha256, {receipt:"1"});
  if (file.sha256Checksum !== b.sha256) {
    const copy = driveContent_(file.id);
    if (sha256Hex_(copy) !== b.sha256) throw new Error("verify_failed");
  }
  return out_({ok:true, id:file.id, sha256:b.sha256});
}

function driveContent_(id) {
  const res = UrlFetchApp.fetch("https://www.googleapis.com/drive/v3/files/" + encodeURIComponent(id) + "?alt=media",
    {headers:{Authorization:"Bearer " + ScriptApp.getOAuthToken()}, muteHttpExceptions:true});
  if (res.getResponseCode() !== 200) throw new Error("receipt_unavailable");
  return res.getContentText("UTF-8");
}

function fetchReceipt_(b) {
  needDrive_();
  const folder = props_().getProperty("receiptFolder");
  if (!folder || !/^[a-f0-9]{64}$/.test(b.sha256)) return bad_();
  const file = findReceipt_(folder, b.sha256);
  if (!file || Number(file.size) > 5000000) {
    return out_({ok:false, error:"Receipt unavailable in this Drive folder."});
  }
  const content = driveContent_(file.id);
  if (sha256Hex_(content) !== b.sha256) return out_({ok:false,error:"The stored receipt failed verification."});
  return out_({ok:true, content:content});
}

function backup_(b) {
  needDrive_();
  const date = String(b.date), content = b.content, sha = String(b.sha256 || "").toLowerCase(), m = b.meta || {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || typeof content !== "string" || !content.length || !/^[0-9a-f]{64}$/.test(sha)) return bad_();
  if (sha256Hex_(content) !== sha) return out_({ ok: false, error: "The backup was damaged on its way to Google. Nothing was replaced; try again." });
  const short = function (v, n) { return String(v == null ? "" : v).slice(0, n); };
  const appProps = { kind: "pocketledger", date: date, device: short(m.device, 40), appVersion: short(m.appVersion, 20), schema: short(m.schemaVersion, 4), keyId: short(m.keyId, 24), enc: m.encrypted ? "1" : "0", tx: short(m.transactions, 9), acc: short(m.accounts, 6) };
  const folder = folder_(), name = "PocketLedger_" + date + ".json";
  let list = files_(folder);
  const sameDay = list.filter(function (f) { return f.name === name; });
  let file = sameDay.filter(function (f) { return f.sha256Checksum === sha; })[0] || null;
  const unchanged = !!file;
  if (!file) file = createVerified_(folder, name, content, sha, appProps);
  const latest = list.filter(function (f) { return f.name === LATEST; });
  if (!latest.some(function (f) { return f.sha256Checksum === sha; })) {
    try {
      createVerified_(folder, LATEST, content, sha, appProps);
    } catch (error) {
      if (!unchanged) trash_(file.id);
      throw error;
    }
    latest.forEach(function (f) { trash_(f.id); });
  }
  // Both replacements are verified before either previous copy is retired.
  if (!unchanged) sameDay.forEach(function (f) { trash_(f.id); });
  list = files_(folder);
  return out_({ ok: true, unchanged: unchanged, file: describe_(file), files: list.filter(function (f) { return DATED_RE.test(f.name); }).map(describe_) });
}

function backups_() {
  needDrive_();
  const list = files_(folder_());
  return out_({ ok: true, files: list.filter(function (f) { return DATED_RE.test(f.name); }).map(describe_), latest: (list.filter(function (f) { return f.name === LATEST; }).map(describe_)[0]) || null });
}

function fetchBackup_(b) {
  needDrive_();
  const id = String(b.id || ""), folder = folder_();
  const f = files_(folder).filter(function (x) { return x.id === id; })[0];
  if (!f) return out_({ ok: false, error: "That backup isn’t in the PocketLedger backups folder." });
  const res = UrlFetchApp.fetch("https://www.googleapis.com/drive/v3/files/" + encodeURIComponent(id) + "?alt=media", { headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) return out_({ ok: false, error: "Google Drive didn’t return the file. Try again." });
  const content = res.getContentText("UTF-8");
  return out_({ ok: true, file: describe_(f), content: content, sha256: sha256Hex_(content) });
}

function prune_(b) {
  needDrive_();
  const names = b.names;
  if (!Array.isArray(names) || names.length > 500 || names.some(function (n) { return !DATED_RE.test(String(n)); })) return bad_();
  const list = files_(folder_()).filter(function (f) { return DATED_RE.test(f.name); });
  const dates = list.map(function (f) { return DATED_RE.exec(f.name)[1]; }).sort();
  const newest = dates[dates.length - 1];
  const kill = list.filter(function (f) { return names.indexOf(f.name) >= 0 && DATED_RE.exec(f.name)[1] !== newest; });
  // Never leave the folder without a dated backup.
  if (kill.length >= list.length) return bad_("Refusing to remove every backup.");
  kill.forEach(function (f) { trash_(f.id); });
  return out_({ ok: true, trashed: kill.map(function (f) { return f.name; }) });
}

/* ---------------- entry points ---------------- */

// Unsigned visitors learn only that this is a PocketLedger script and whether it has a secret yet.
function doGet() { return out_({ ok: true, app: "PocketLedger", version: SCRIPT_VERSION, setup: secret_() ? "ready" : "needed" }); }

function doPost(e) {
  let b;
  try {
    if (!e || !e.postData || e.postData.contents.length > MAX_BODY) return bad_();
    b = JSON.parse(e.postData.contents);
  } catch (_) { return bad_(); }
  if (b && typeof b === "object" && "secret" in b && !("sig" in b)) {
    return out_({ ok: false, error: "This script needs the updated PocketLedger app. In the app: Settings › App updates." });
  }
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return out_({ ok: false, error: "busy" });
  try {
    const a = auth_(b);
    if (a.error) {
      if (a.error === "unauthorized") Utilities.sleep(500);   // slows down guessing
      return out_({ ok: false, error: a.error, serverTime: a.serverTime });
    }
    const p = a.payload, ss = SpreadsheetApp.getActiveSpreadsheet();
    switch (p.action) {
      case "ping": return ping_(ss);
      case "push": return push_(ss, p);
      case "changes": return changes_(ss, p);
      case "verify": return verifySheet_(ss);
      case "rotate": return rotate_(p, b.nonce);
      case "receiptInventory": {
        needDrive_();
        if (p.sheetId !== sheetId_() || !p.dataset || p.dataset !== props_().getProperty("datasetId")) {
          return out_({ok:false, error:"other_dataset"});
        }
        const folder = props_().getProperty("receiptFolder");
        const hashes = [];
        if (folder) files_(folder).forEach(function(file) {
          const match = /^receipt-([a-f0-9]{64})\.enc\.json$/.exec(file.name);
          if (match && file.appProperties && file.appProperties.receipt === "1" &&
              (!file.sha256Checksum || match[1] === file.sha256Checksum)) hashes.push(match[1]);
        });
        return out_({ok:true, hashes:hashes});
      }
      case "saveReceipt": return saveReceipt_(p);
      case "fetchReceipt": return fetchReceipt_(p);
      case "backup": return backup_(p);
      case "backups": return backups_();
      case "fetchBackup": return fetchBackup_(p);
      case "prune": return prune_(p);
      default: return out_({ ok: false, error: "Unknown action" });
    }
  } catch (err) {
    const msg = String(err && err.message || "");
    if (/storageQuotaExceeded|storage quota|drive storage is full/i.test(msg)) return out_({ok:false,error:"Drive storage is full. Free space in Google Drive and retry."});
    if (msg === "drive_missing") return out_({ ok: false, error: "drive_missing" });
    if (msg === "verify_failed") return out_({ ok: false, error: "Google Drive didn’t store the backup correctly. Nothing was replaced; try again." });
    return out_({ ok: false, error: "Server error" });   // no internal details or data in replies or logs
  } finally {
    lock.releaseLock();
  }
}
