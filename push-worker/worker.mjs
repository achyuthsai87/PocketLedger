import { buildPushPayload } from '@block65/webcrypto-web-push';

const origin = 'https://achyuthsai87.github.io';
const day = 86400000;
const headers = {
  'Access-Control-Allow-Origin': origin,
  'Access-Control-Allow-Methods': 'PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Cache-Control': 'no-store',
};
const reply = status => new Response(null, { status, headers });

export function validSubscription(sub) {
  return /^https:\/\/web\.push\.apple\.com\/[A-Za-z0-9_=-]{10,2048}$/.test(sub?.endpoint) &&
    /^[A-Za-z0-9_-]{87}$/.test(sub?.keys?.p256dh) && /^[A-Za-z0-9_-]{22}$/.test(sub?.keys?.auth);
}

export async function sync(request, env) {
  if (request.headers.get('Origin') !== origin || new URL(request.url).pathname !== '/schedule') return reply(403);
  if (request.method === 'OPTIONS') return reply(204);
  if (!env.DEVICE_KEY || request.headers.get('Authorization') !== 'Bearer ' + env.DEVICE_KEY) return reply(403);
  const db = env.DB;
  if (request.method === 'DELETE') {
    await db.batch([db.prepare('DELETE FROM alerts'), db.prepare('DELETE FROM device')]);
    return reply(204);
  }
  if (request.method !== 'PUT') return reply(405);
  const raw = await request.text();
  if (raw.length > 8192) return reply(413);
  let data;
  try { data = JSON.parse(raw); } catch { return reply(400); }
  const now = Date.now();
  const { subscription, times, revision } = data ?? {};
  if (!validSubscription(subscription) || !Number.isSafeInteger(revision) || Math.abs(revision - now) > 300000 ||
      !Array.isArray(times) || times.length > 250 ||
      times.some(t => !Number.isSafeInteger(t) || t < now || t > now + 36 * day)) return reply(400);
  const { endpoint, keys } = subscription;
  const sub = JSON.stringify({ endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } });
  const result = await db.batch([
    db.prepare(`INSERT INTO device(id,owner,subscription,revision,expires) VALUES(1,'personal',?,?,?)
      ON CONFLICT(id) DO UPDATE SET subscription=excluded.subscription,revision=excluded.revision,expires=excluded.expires
      WHERE device.revision < excluded.revision`).bind(sub, revision, now + 36 * day),
    db.prepare('DELETE FROM alerts WHERE revision < ?').bind(revision),
    // One statement for every time, so a long schedule stays within D1's per-request query limit.
    db.prepare(`INSERT OR IGNORE INTO alerts(due,revision)
      SELECT j.value, d.revision FROM json_each(?) j JOIN device d ON d.revision=? AND d.last_sent < j.value`)
      .bind(JSON.stringify(times), revision),
  ]);
  return reply(result[0].meta.changes ? 204 : 409);
}

export async function deliver(env, now = Date.now(), send = fetch) {
  const db = env.DB;
  const row = await db.prepare(`SELECT * FROM alerts JOIN device USING(revision)
    WHERE due BETWEEN ? AND ? AND expires > ? AND last_sent < due AND attempts < 3 AND locked_until <= ? ORDER BY due LIMIT 1`)
    .bind(now - 3600000, now, now, now).first();
  if (!row) {
    await db.batch([db.prepare('DELETE FROM device WHERE expires <= ?').bind(now),
      db.prepare('DELETE FROM alerts WHERE due < ?').bind(now - 3600000)]);
    return;
  }
  const sub = JSON.parse(row.subscription);
  if (!validSubscription(sub)) return;
  const payload = await buildPushPayload({ data: 'reminder', options: { ttl: 1800 } }, sub, {
    subject: origin + '/PocketLedger/', publicKey: env.PUBLIC_KEY, privateKey: env.PRIVATE_KEY,
  });
  const claim = await db.prepare('UPDATE alerts SET attempts=attempts+1,locked_until=? WHERE due=? AND revision=? AND attempts=?')
    .bind(now + 120000, row.due, row.revision, row.attempts).run();
  if (!claim.meta.changes) return;
  const response = await send(sub.endpoint, { ...payload, redirect: "error", signal: AbortSignal.timeout(15000) });
  if (response.ok) {
    await db.batch([db.prepare('UPDATE device SET last_sent=max(last_sent,?) WHERE id=1').bind(row.due),
      db.prepare('DELETE FROM alerts WHERE due<=?').bind(row.due)]);
  } else if ([404,410].includes(response.status)) {
    await db.prepare('DELETE FROM device WHERE revision=?').bind(row.revision).run();
  }
}

export default { fetch: sync, scheduled: (_event, env) => deliver(env) };
