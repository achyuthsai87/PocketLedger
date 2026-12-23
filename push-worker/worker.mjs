import { buildPushPayload } from '@block65/webcrypto-web-push';

const origin = 'https://achyuthsai87.github.io';
const day = 86400000;
/**
 * A small private group. A new phone must bring one of the invite codes in the INVITE_CODES secret
 * (set from the GitHub secret PUSH_INVITE_CODES); with none set, no new phone can join. Phones already
 * in the group keep working without one. On top of that: at most this many phones, this many new ones a
 * day, and this many wrong codes a day before new phones are refused until the next day (UTC).
 */
export const MAX_DEVICES = 20;
export const MAX_NEW_PER_DAY = 5;
export const MAX_BAD_INVITES_PER_DAY = 30;
/** Codes are read ignoring case, spaces and dashes; shorter ones are ignored, so a guessable code can't be set. */
export const MIN_INVITE_LENGTH = 12;
const MAX_TIMES = 250;
const delivery = {
  ttlSeconds: 1800, urgency: 'high', maxAgeMs: 3600000, lockMs: 120000, maxAttempts: 3,
};
const kindsV1 = new Set(['SAFE_TO_SPEND', 'EVENING_REVIEW', 'SAVINGS_CONTRIBUTION', 'PAYMENT_UPCOMING', 'PAYMENT_DUE']);

export function reminderPayload(due, types) {
  const type = types?.[due];
  return kindsV1.has(type) ? JSON.stringify({ version: 1, type, scheduledAt: due }) : `reminder:${due}`;
}
const HORIZON = 36 * day;
const headers = {
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Allow-Methods': 'PUT, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Cache-Control': 'no-store',
};
const reply = status => new Response(null, { status, headers });
// The app shows an invite code field when it gets this.
const needInvite = () => new Response(JSON.stringify({ error: 'invite' }), { status: 403, headers: { ...headers, 'Content-Type': 'application/json' } });

const normalInvite = code => String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
async function sha256(text) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('');
}
/** True when `code` is one of the configured invite codes. Compares hashes, every one, so timing says nothing. */
export async function inviteAccepted(code, configured) {
  const given = normalInvite(code);
  if (given.length < MIN_INVITE_LENGTH || given.length > 128) return false;
  const want = await sha256(given);
  let ok = false;
  for (const c of String(configured ?? '').split(/[,\n]/).map(normalInvite)) {
    if (c.length < MIN_INVITE_LENGTH) continue;
    const have = await sha256(c);
    let diff = 0;
    for (let i = 0; i < have.length; i++) diff |= have.charCodeAt(i) ^ want.charCodeAt(i);
    if (!diff) ok = true;
  }
  return ok;
}

export function validSubscription(sub) {
  // Accept only known HTTPS push services and their Web Push resource paths.
  const endpoint = sub?.endpoint;
  return typeof endpoint === 'string' && (
    /^https:\/\/web\.push\.apple\.com\/[A-Za-z0-9_=-]{10,2048}$/.test(endpoint) ||
    /^https:\/\/fcm\.googleapis\.com\/(?:fcm\/send|wp)\/[A-Za-z0-9_:=-]{10,2048}$/.test(endpoint) ||
    /^https:\/\/updates\.push\.services\.mozilla\.com\/wpush\/v[12]\/[A-Za-z0-9_=-]{10,2048}$/.test(endpoint)
  ) &&
    /^[A-Za-z0-9_-]{87}$/.test(sub?.keys?.p256dh) && /^[A-Za-z0-9_-]{22}$/.test(sub?.keys?.auth);
}

// The tables are created by the worker itself, so deploying needs no database step. The single-phone
// tables of 0.54.18 and earlier are dropped.
const schema = [
  `CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, endpoint TEXT NOT NULL, subscription TEXT NOT NULL,
    revision INTEGER NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL, last_sent INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS device_alerts (device TEXT NOT NULL, due INTEGER NOT NULL, revision INTEGER NOT NULL,
    locked_until INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (device, due))`,
  'CREATE TABLE IF NOT EXISTS invite_failures (day INTEGER PRIMARY KEY, n INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS scheduler_status (id INTEGER PRIMARY KEY, completed INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS test_limits (device TEXT PRIMARY KEY, sent INTEGER NOT NULL)',
  'DROP TABLE IF EXISTS alerts',
  'DROP TABLE IF EXISTS device',
];
const ready = new WeakMap();
function init(db) {
  if (!ready.has(db)) ready.set(db, Promise.resolve(db.batch(schema.map(sql => db.prepare(sql)))).catch(e => { ready.delete(db); throw e; }));
  return ready.get(db);
}

// Each phone makes its own random token; only its hash is stored.
async function deviceId(request) {
  const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.get('Authorization') ?? '')?.[1];
  if (!token) return null;
  return sha256(token);
}

async function sendPush(env, sub, data, send) {
  const payload = await buildPushPayload({ data, options: { ttl: data === 'test' ? 60 : delivery.ttlSeconds, urgency: delivery.urgency } }, sub, {
    subject: origin + '/PocketLedger/', publicKey: env.PUBLIC_KEY, privateKey: env.PRIVATE_KEY,
  });
  // Workers rejects redirect: 'error'. Manual mode prevents forwarding the signed request.
  return send(sub.endpoint, { ...payload, redirect: 'manual', signal: AbortSignal.timeout(15000) });
}

export async function sync(request, env, send = fetch) {
  if (request.headers.get('Origin') !== origin) return reply(403);
  const path = new URL(request.url).pathname;
  if (request.method === 'GET' && path === '/v2/health') {
    // Only service-wide readiness. No device, schedule or delivery data.
    await init(env.DB);
    const tick = await env.DB.prepare('SELECT completed FROM scheduler_status WHERE id=1').first();
    return Response.json({
      scheduler: !!tick && Date.now() - tick.completed < 12 * 60000,
      configured: /^[A-Za-z0-9_-]{43}$/.test(env.PRIVATE_KEY) && /^[A-Za-z0-9_-]{87}$/.test(env.PUBLIC_KEY),
      publicKeyHash: await sha256(env.PUBLIC_KEY || ''),
    }, { headers });
  }
  if (path !== '/v2/schedule') return reply(403);
  if (request.method === 'OPTIONS') return reply(204);
  const id = await deviceId(request);
  if (!id) return reply(401);
  const db = env.DB;
  await init(db);
  if (request.method === 'POST') {
    // Only the registered phone can test its own saved subscription. Never change the queue.
    const now = Date.now();
    const row = await db.prepare('SELECT subscription FROM devices WHERE id=? AND expires>?').bind(id, now).first();
    if (!row) return reply(410);
    const { endpoint, keys } = JSON.parse(row.subscription);
    const sub = { endpoint, keys };
    if (!validSubscription(sub)) return reply(410);
    const claim = await db.prepare(`INSERT INTO test_limits(device,sent) VALUES(?,?)
      ON CONFLICT(device) DO UPDATE SET sent=excluded.sent WHERE test_limits.sent <= ?`)
      .bind(id, now, now - 60000).run();
    if (!claim.meta.changes) return reply(429);
    try {
      const response = await sendPush(env, sub, 'test', send);
      if (response.ok) return reply(204);
      return reply([404, 410].includes(response.status) ? 410 : 502);
    } catch { return reply(503); }
  }
  if (request.method === 'DELETE') {
    await db.batch([db.prepare('DELETE FROM device_alerts WHERE device=?').bind(id), db.prepare('DELETE FROM devices WHERE id=?').bind(id)]);
    return reply(204);
  }
  if (request.method !== 'PUT') return reply(405);
  const raw = await request.text();
  if (raw.length > 16384) return reply(413);
  let data;
  try { data = JSON.parse(raw); } catch { return reply(400); }
  const now = Date.now();
  const { subscription, times, revision, invite, version, kinds } = data ?? {};
  if (!validSubscription(subscription) || !Number.isSafeInteger(revision) || Math.abs(revision - now) > 300000 ||
      !Array.isArray(times) || times.length > MAX_TIMES ||
      times.some(t => !Number.isSafeInteger(t) || t < now || t > now + HORIZON)) return reply(400);
  // Bind the type map to the same revision as the subscription, including on stale writes.
  let types;
  if (version !== undefined || kinds !== undefined) {
    if (version !== 1 || !Array.isArray(kinds) || kinds.length !== times.length ||
        kinds.some(kind => !kindsV1.has(kind)) || new Set(times).size !== times.length) return reply(400);
    types = Object.fromEntries(times.map((due, i) => [due, kinds[i]]));
  }
  if (!await db.prepare('SELECT 1 AS x FROM devices WHERE id=? AND expires > ?').bind(id, now).first()) {
    // A new phone (or one away for more than 36 days) needs an invite code.
    const today = Math.floor(now / day);
    const bad = await db.prepare('SELECT n FROM invite_failures WHERE day=?').bind(today).first();
    if ((bad?.n ?? 0) >= MAX_BAD_INVITES_PER_DAY) return reply(429);
    if (!await inviteAccepted(invite, env.INVITE_CODES)) {
      if (invite !== undefined && invite !== null && invite !== '') {
        await db.batch([db.prepare('DELETE FROM invite_failures WHERE day < ?').bind(today),
          db.prepare('INSERT INTO invite_failures(day,n) VALUES(?,1) ON CONFLICT(day) DO UPDATE SET n=n+1').bind(today)]);
      }
      return needInvite();
    }
    const count = await db.prepare('SELECT count(*) AS n, coalesce(sum(created > ?), 0) AS recent FROM devices WHERE expires > ?').bind(now - day, now).first();
    if (count.n >= MAX_DEVICES || count.recent >= MAX_NEW_PER_DAY) return reply(429);
  }
  const { endpoint, keys } = subscription;
  const sub = JSON.stringify({ endpoint, types, keys: { p256dh: keys.p256dh, auth: keys.auth } });
  const result = await db.batch([
    // The same phone under an older token (site data cleared): keep only this one, so alerts aren't doubled.
    db.prepare('DELETE FROM device_alerts WHERE device IN (SELECT id FROM devices WHERE endpoint=? AND id<>?)').bind(endpoint, id),
    db.prepare('DELETE FROM devices WHERE expires <= ? OR (endpoint=? AND id<>?)').bind(now, endpoint, id),
    db.prepare(`INSERT INTO devices(id,endpoint,subscription,revision,created,expires) VALUES(?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET endpoint=excluded.endpoint,subscription=excluded.subscription,revision=excluded.revision,expires=excluded.expires
      WHERE devices.revision < excluded.revision`).bind(id, endpoint, sub, revision, now, now + HORIZON),
    db.prepare('DELETE FROM device_alerts WHERE device=? AND revision < ?').bind(id, revision),
    // One statement for every time, so a long schedule stays within D1's per-request query limit.
    db.prepare(`INSERT OR IGNORE INTO device_alerts(device,due,revision)
      SELECT d.id, j.value, d.revision FROM json_each(?) j JOIN devices d ON d.id=? AND d.revision=? AND d.last_sent < j.value`)
      .bind(JSON.stringify(times), id, revision),
  ]);
  return reply(result[2].meta.changes ? 204 : 409);
}

// Claim the batch before starting any network requests. A concurrent cron run
// can send only rows for which its own conditional update succeeded.
async function sendBatch(db, env, rows, now, send) {
  if (!rows.length) return;
  const claims = await db.batch(rows.map(row => db.prepare(
    'UPDATE device_alerts SET attempts=attempts+1,locked_until=? WHERE device=? AND due=? AND revision=? AND attempts=?'
  ).bind(now + delivery.lockMs, row.device, row.due, row.revision, row.attempts)));
  const completed = [];
  const expired = [];
  const pending = rows.filter((_, i) => claims[i].meta.changes);
  // Bound simultaneous connections and release each response before the next group.
  for (let i = 0; i < pending.length; i += 5) {
    await Promise.allSettled(pending.slice(i, i + 5).map(async row => {
      const { types, ...sub } = JSON.parse(row.subscription);
      if (!validSubscription(sub)) return;
      const response = await sendPush(env, sub, reminderPayload(row.due, types), send);
      if (response.ok) completed.push([row.device, row.revision, row.due]);
      else if ([404, 410].includes(response.status)) expired.push([row.device, row.revision]);
      await response.body?.cancel();
    }));
  }
  // Three statements for the entire group, even when every phone is due.
  const sent = JSON.stringify(completed);
  const gone = JSON.stringify(expired);
  await db.batch([
    db.prepare(`UPDATE devices AS d SET last_sent=max(d.last_sent, json_extract(j.value,'$[2]'))
      FROM json_each(?) AS j WHERE d.id=json_extract(j.value,'$[0]') AND d.revision=json_extract(j.value,'$[1]')`).bind(sent),
    db.prepare(`DELETE FROM device_alerts WHERE EXISTS (
      SELECT 1 FROM devices d WHERE d.id=device_alerts.device AND d.revision=device_alerts.revision AND d.last_sent>=device_alerts.due
    ) OR (device,revision) IN (SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?))`).bind(gone),
    db.prepare(`DELETE FROM devices WHERE (id,revision) IN
      (SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?))`).bind(gone),
  ]);
}

// Runs every five minutes: the earliest due alert of each phone goes out.
export async function deliver(env, now = Date.now(), send = fetch) {
  const db = env.DB;
  await init(db);
  const { results } = await db.prepare(`SELECT a.device, a.due, a.revision, a.attempts, d.subscription FROM device_alerts a
    JOIN devices d ON d.id=a.device AND d.revision=a.revision
    WHERE a.due BETWEEN ? AND ? AND d.expires > ? AND d.last_sent < a.due AND a.attempts < ? AND a.locked_until <= ?
    ORDER BY a.due`).bind(now - delivery.maxAgeMs, now, now, delivery.maxAttempts, now).all();
  const first = new Map();
  for (const row of results) if (!first.has(row.device)) first.set(row.device, row);
  await sendBatch(db, env, [...first.values()], now, send);
  await db.batch([
    db.prepare('INSERT OR REPLACE INTO scheduler_status(id,completed) VALUES(1,?)').bind(now),
    db.prepare('DELETE FROM test_limits WHERE sent < ?').bind(now - 60000),
    db.prepare('DELETE FROM device_alerts WHERE due < ? OR device IN (SELECT id FROM devices WHERE expires <= ?)').bind(now - delivery.maxAgeMs, now),
    db.prepare('DELETE FROM devices WHERE expires <= ?').bind(now),
  ]);
}

export default { fetch: (request, env) => sync(request, env), scheduled: (_event, env) => deliver(env) };
