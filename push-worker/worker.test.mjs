import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createECDH, randomBytes } from 'node:crypto';
import { reminderPayload, sync, deliver, inviteAccepted, MAX_DEVICES, MAX_NEW_PER_DAY, MAX_BAD_INVITES_PER_DAY } from './worker.mjs';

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
  return { db, env: { DB, PUBLIC_KEY: keys.publicKey, PRIVATE_KEY: keys.privateKey, INVITE_CODES: 'family-7Q2K-9XMB, short, friend-H8CW-1NPV' } };
}
const phone = () => ({
  token: randomBytes(32).toString('base64url'),
  subscription: { endpoint: 'https://web.push.apple.com/' + randomBytes(12).toString('base64url'),
    keys: { auth: randomBytes(16).toString('base64url'), p256dh: pair().publicKey } },
});
const call = async (env, p, method, body, path = '/v2/schedule') => (await sync(new Request('https://example.org' + path, {
  method, headers: { Origin: 'https://achyuthsai87.github.io', Authorization: 'Bearer ' + p.token },
  body: body && JSON.stringify({ invite: 'FAMILY 7q2k 9xmb', ...body, subscription: body.subscription ?? p.subscription }),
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
    assert.equal(init.redirect, 'manual');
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

test('a new phone needs an invite code; phones already in keep working without one', async () => {
  const { db, env } = setup();
  const now = Date.now();
  const a = phone(), b = phone();
  const res = await sync(new Request('https://example.org/v2/schedule', { method: 'PUT',
    headers: { Origin: 'https://achyuthsai87.github.io', Authorization: 'Bearer ' + a.token },
    body: JSON.stringify({ subscription: a.subscription, revision: now, times: [] }) }), env);
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { error: 'invite' });
  assert.equal(await call(env, a, 'PUT', { revision: now, times: [], invite: 'not-a-code-at-all' }), 403);
  assert.equal(await call(env, a, 'PUT', { revision: now, times: [], invite: 'short' }), 403, 'codes under 12 characters are never accepted');
  assert.equal(count(db, 'devices'), 0);
  assert.equal(await call(env, a, 'PUT', { revision: now, times: [], invite: 'friend-h8cw-1npv' }), 204);
  // Already in: later refreshes need no code, even after the codes change.
  env.INVITE_CODES = 'new-code-AAAA-BBBB';
  assert.equal(await call(env, a, 'PUT', { revision: now + 1, times: [], invite: undefined }), 204);
  assert.equal(await call(env, b, 'PUT', { revision: now, times: [] }), 403, 'an old code stops working for new phones');
  // With no codes set, nobody new can join.
  delete env.INVITE_CODES;
  assert.equal(await call(env, b, 'PUT', { revision: now, times: [], invite: 'new-code-AAAA-BBBB' }), 403);
});

test('too many wrong codes in a day stop new phones until the next day', async () => {
  const { env } = setup();
  const now = Date.now();
  for (let i = 0; i < MAX_BAD_INVITES_PER_DAY; i++) assert.equal(await call(env, phone(), 'PUT', { revision: now, times: [], invite: 'guess-number-' + i }), 403);
  assert.equal(await call(env, phone(), 'PUT', { revision: now, times: [] }), 429, 'even the right code waits for tomorrow');
});

test('invite codes ignore case, spaces and dashes', async () => {
  assert.equal(await inviteAccepted('family 7q2k 9xmb', 'FAMILY-7Q2K-9XMB'), true);
  assert.equal(await inviteAccepted('FAMILY-7Q2K-9XM', 'FAMILY-7Q2K-9XMB'), false);
  assert.equal(await inviteAccepted('', ''), false);
});

test('test push uses only the registered phone and preserves its schedule', async () => {
  const { db, env } = setup();
  const a = phone();
  const now = Date.now();
  const sent = [];
  const check = () => sync(new Request('https://example.org/v2/schedule', {
    method: 'POST', headers: { Origin: 'https://achyuthsai87.github.io', Authorization: 'Bearer ' + a.token },
  }), env, async (url, init) => {
    sent.push(url);
    assert.equal(init.redirect, 'manual');
    assert.equal(new Headers(init.headers).get('ttl'), '60');
    return new Response(null, { status: 201 });
  });
  assert.equal((await check()).status, 410);
  assert.equal(await call(env, a, 'PUT', { revision: now, times: [now + 3600000] }), 204);
  assert.equal((await check()).status, 204);
  assert.equal((await check()).status, 429);
  assert.deepEqual(sent, [a.subscription.endpoint]);
  assert.equal(count(db, 'device_alerts'), 1);
});

test('an expired push in flight cannot remove a replacement subscription’s alerts', async () => {
  const { db, env } = setup();
  const a = phone();
  const replacement = { ...phone(), token: a.token };
  const now = Date.now();
  const due = now + 60000;
  assert.equal(await call(env, a, 'PUT', { revision: now, times: [due] }), 204);
  await deliver(env, due, async () => {
    await call(env, replacement, 'PUT', { revision: now + 1, times: [due + 300000] });
    return new Response(null, { status: 410 });
  });
  assert.equal(count(db, 'device_alerts'), 1);
  const sent = [];
  await deliver(env, due + 300000, async url => {
    sent.push(url);
    return new Response(null, { status: 201 });
  });
  assert.deepEqual(sent, [replacement.subscription.endpoint]);
});

test('health reports scheduler freshness without exposing phone data', async () => {
  const { env } = setup();
  const health = async () => (await sync(new Request('https://example.org/v2/health', {
    headers: { Origin: 'https://achyuthsai87.github.io' },
  }), env)).json();
  assert.equal((await health()).scheduler, false);
  await deliver(env);
  const result = await health();
  assert.equal(result.scheduler, true);
  assert.equal(result.configured, true);
  assert.deepEqual(Object.keys(result).sort(), ['configured', 'publicKeyHash', 'scheduler']);
});

test('mixed phone delivery isolates expired subscriptions and temporary provider failures', async () => {
  const { env, db } = setup();
  const now = Date.now();
  const due = now + 60000;
  const phones = ['https://web.push.apple.com/', 'https://fcm.googleapis.com/fcm/send/abc:',
    'https://updates.push.services.mozilla.com/wpush/v2/', 'https://fcm.googleapis.com/wp/'].map(prefix => {
    const p = phone();
    p.subscription.endpoint = prefix + randomBytes(32).toString('base64url');
    return p;
  });
  const bad = phone();
  bad.subscription.endpoint = 'https://fcm.googleapis.com.example.org/fcm/send/not-a-push-address';
  assert.equal(await call(env, bad, 'PUT', { revision: now, times: [due] }), 400);
  for (const p of phones) assert.equal(await call(env, p, 'PUT', { revision: now, times: [due] }), 204);
  const seen = [];
  const send = async url => {
    seen.push(url);
    const index = phones.findIndex(p => p.subscription.endpoint === url);
    if (index === 1 && seen.filter(x => x === url).length === 1) throw new Error('temporary outage');
    return new Response(null, { status: index === 0 ? 410 : 201 });
  };
  await deliver(env, due, send);
  assert.deepEqual([...seen].sort(), phones.map(p => p.subscription.endpoint).sort());
  assert.equal(count(db, 'devices'), 3);
  assert.equal(count(db, 'device_alerts'), 1);
  await deliver(env, due + 300000, send);
  assert.deepEqual(seen.slice(4), [phones[1].subscription.endpoint]);
  assert.equal(count(db, 'device_alerts'), 0);
});

test('a full group can share one alert time without duplicates or connection bursts', async () => {
  const { env, db } = setup();
  const now = Date.now();
  const due = now + 60000;
  for (let i = 0; i < MAX_DEVICES; i++) {
    if (i > 0 && i % MAX_NEW_PER_DAY === 0) db.prepare('UPDATE devices SET created = created - ?').run(2 * day);
    assert.equal(await call(env, phone(), 'PUT', { revision: now, times: [due] }), 204);
  }
  let active = 0, peak = 0;
  const sent = [];
  const send = async url => {
    peak = Math.max(peak, ++active);
    sent.push(url);
    await new Promise(resolve => setTimeout(resolve, 10));
    active--;
    return new Response(null, { status: 201 });
  };
  await deliver(env, due, send);
  await deliver(env, due + 300000, send);
  assert.equal(sent.length, MAX_DEVICES);
  assert.equal(new Set(sent).size, MAX_DEVICES);
  assert.ok(peak <= 5);
  assert.equal(count(db, 'device_alerts'), 0);
});

test('typed schedules are validated, revision bound and reversible to legacy', async () => {
  const { db, env } = setup();
  const p = phone(), revision = Date.now(), due = revision + 60000;
  const plan = { times: [due], revision, version: 1, kinds: ['SAFE_TO_SPEND'] };
  for (const invalid of [{ version: 2 }, { kinds: [] }, { kinds: ['BAD'] }, { kinds: null }]) {
    assert.equal(await call(env, p, 'PUT', { ...plan, ...invalid }), 400);
  }
  assert.equal(await call(env, p, 'PUT', plan), 204);
  const payload = () => reminderPayload(due, JSON.parse(db.prepare('SELECT subscription FROM devices').get().subscription).types);
  assert.deepEqual(JSON.parse(payload()), { version: 1, type: 'SAFE_TO_SPEND', scheduledAt: due });
  assert.equal(await call(env, p, 'PUT', { revision: revision + 1, times: [due] }), 204);
  assert.equal(payload(), 'reminder:' + due);
});
