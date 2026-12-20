import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createECDH, randomBytes } from 'node:crypto';
import { sync, deliver, MAX_DEVICES, MAX_NEW_PER_DAY } from './worker.mjs';

const day = 86400000;
function pair() {
  const key = createECDH('prime256v1');
  return { publicKey: key.generateKeys('base64url'), privateKey: key.getPrivateKey('base64url') };
}
function setup() {
  const db = new DatabaseSync(':memory:');
  const DB = {
    prepare(sql) {
      const s = db.prepare(sql);
      const bind = (...args) => ({ run: () => ({ meta: s.run(...args) }), first: () => s.get(...args), all: () => ({ results: s.all(...args) }) });
      return { bind, ...bind() };
    },
    batch: statements => statements.map(s => s.run()),
  };
  const keys = pair();
  return { db, env: { DB, PUBLIC_KEY: keys.publicKey, PRIVATE_KEY: keys.privateKey } };
}
const phone = () => ({
  token: randomBytes(32).toString('base64url'),
  subscription: { endpoint: 'https://web.push.apple.com/' + randomBytes(12).toString('base64url'),
    keys: { auth: randomBytes(16).toString('base64url'), p256dh: pair().publicKey } },
});
const call = async (env, p, method, body, path = '/v2/schedule') => (await sync(new Request('https://example.org' + path, {
  method, headers: { Origin: 'https://achyuthsai87.github.io', Authorization: 'Bearer ' + p.token },
  body: body && JSON.stringify({ ...body, subscription: body.subscription ?? p.subscription }),
}), env)).status;
const count = (db, table, where = '1') => db.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${where}`).get().n;

test('each phone keeps its own schedule; stale updates and overlapping dispatch send once', async () => {
  const { db, env } = setup();
  const a = phone(), b = phone();
  const now = Date.now();
  const due = now + 10000;
  assert.equal(await call(env, { ...a, token: 'short' }, 'PUT', { revision: now, times: [due] }), 401);
  assert.equal(await call(env, a, 'PUT', { revision: now, times: [due] }, '/schedule'), 403);
  assert.equal(await call(env, a, 'PUT', { revision: now, times: [due] }), 204);
  assert.equal(await call(env, b, 'PUT', { revision: now, times: [due, due + 60000] }), 204);
  assert.equal(await call(env, a, 'PUT', { revision: now + 1, times: [] }), 204);
  assert.equal(await call(env, a, 'PUT', { revision: now, times: [due] }), 409);
  assert.equal(count(db, 'device_alerts'), 2); // b's two; a cleared its own
  assert.equal(await call(env, a, 'PUT', { revision: now + 2, times: [due] }), 204);
  const sent = [];
  const send = async (url, init) => {
    assert.equal(new Headers(init.headers).get('content-encoding'), 'aes128gcm');
    sent.push(url);
    await deliver(env, due, () => assert.fail('claimed alerts are not sent twice'));
    return new Response(null, { status: 201 });
  };
  await Promise.all([deliver(env, due, send), deliver(env, due, send)]);
  assert.deepEqual(sent.sort(), [a.subscription.endpoint, b.subscription.endpoint].sort());
  await deliver(env, due + 300000, send);
  assert.equal(sent.length, 3); // b's second alert, a minute later, goes out on the next run
  assert.equal(count(db, 'device_alerts'), 0);
});

test('long schedules, limits, a reinstalled phone, turning off and expiry', async () => {
  const { db, env } = setup();
  const now = Date.now();
  const a = phone();
  const month = Array.from({ length: 200 }, (_, i) => now + 60000 + i * 4 * 3600000);
  assert.equal(await call(env, a, 'PUT', { revision: now, times: month }), 204);
  assert.equal(count(db, 'device_alerts'), 200);
  assert.equal(await call(env, a, 'PUT', { revision: now + 1, times: [now + 37 * day] }), 400);
  assert.equal(await call(env, a, 'PUT', { revision: now + 2, times: Array.from({ length: 251 }, (_, i) => now + 60000 + i) }), 400);
  // Same phone, site data cleared: a new token replaces the old row instead of doubling alerts.
  const again = { ...phone(), subscription: a.subscription };
  assert.equal(await call(env, again, 'PUT', { revision: now + 3, times: [now + 60000] }), 204);
  assert.equal(count(db, 'devices'), 1);
  assert.equal(count(db, 'device_alerts'), 1);
  // New phones a day are limited, then the total.
  for (let i = 1; i < MAX_NEW_PER_DAY; i++) assert.equal(await call(env, phone(), 'PUT', { revision: now, times: [] }), 204);
  assert.equal(await call(env, phone(), 'PUT', { revision: now, times: [] }), 429);
  db.prepare('UPDATE devices SET created = created - ?').run(2 * day);
  while (count(db, 'devices') < MAX_DEVICES) {
    assert.equal(await call(env, phone(), 'PUT', { revision: now, times: [] }), 204);
    db.prepare('UPDATE devices SET created = created - ?').run(2 * day);
  }
  assert.equal(await call(env, phone(), 'PUT', { revision: now, times: [] }), 429);
  assert.equal(await call(env, again, 'PUT', { revision: now + 4, times: [now + 60000] }), 204); // existing phones still update
  assert.equal(await call(env, again, 'DELETE'), 204);
  assert.equal(count(db, 'devices', 'endpoint = ' + JSON.stringify(a.subscription.endpoint).replaceAll('"', "'")), 0);
  await deliver(env, now + 37 * day, () => assert.fail());
  assert.equal(count(db, 'devices'), 0);
  db.close();
});
