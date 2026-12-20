import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createECDH, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { sync, deliver } from './worker.mjs';

function pair() {
  const key = createECDH('prime256v1');
  return { publicKey: key.generateKeys('base64url'), privateKey: key.getPrivateKey('base64url') };
}
test('personal schedule, cancellation, stale updates and overlapping dispatch', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  const DB = {
    prepare(sql) {
      const s = db.prepare(sql);
      const bind = (...args) => ({ run: () => ({ meta: s.run(...args) }), first: () => s.get(...args) });
      return { bind, ...bind() };
    },
    batch: statements => statements.map(s => s.run()),
  };
  const keys = pair();
  const env = { DB, DEVICE_KEY: 'test', PUBLIC_KEY: keys.publicKey, PRIVATE_KEY: keys.privateKey };
  const subscription = { endpoint: 'https://web.push.apple.com/abcdefghijklmnop',
    keys: { auth: randomBytes(16).toString('base64url'), p256dh: pair().publicKey } };
  const now = Date.now();
  const put = async (revision, times, token='test') => (await sync(new Request('https://example.org/schedule', {
    method: 'PUT', headers: {Origin:'https://achyuthsai87.github.io', Authorization:'Bearer '+token},
    body: JSON.stringify({ revision, times, subscription }),
  }),env)).status;
  const due = now + 10000;
  assert.equal(await put(now,[due],'bad'),403);
  assert.equal(await put(now,[due]),204);
  assert.equal(await put(now+1,[]),204);
  assert.equal(await put(now,[due]),409);
  await deliver(env,due,()=>assert.fail());
  assert.equal(await put(now+2,[due]),204);
  let sent = 0;
  const send = async (url, init) => {
    assert.equal(url,subscription.endpoint);
    assert.equal(new Headers(init.headers).get('content-encoding'),'aes128gcm');
    assert.ok(init.body);
    sent++;
    await deliver(env,due,()=>assert.fail());
    return new Response(null,{status:201});
  };
  await Promise.all([deliver(env,due,send),deliver(env,due,send)]);
  await deliver(env,due+300000,send);
  assert.equal(sent,1);
  const month = Array.from({length: 200}, (_, i) => now + 60000 + i * 4 * 3600000); // 200 alerts over 34 days
  assert.equal(await put(now+3,month),204);
  assert.equal(db.prepare('SELECT count(*) AS n FROM alerts').get().n,200);
  assert.equal(await put(now+4,[now + 37*86400000]),400);
  assert.equal(await put(now+5,Array.from({length: 251}, (_, i) => now + 60000 + i)),400);
  await deliver(env,now+37*86400000,send);
  assert.equal(db.prepare('SELECT count(*) AS n FROM device').get().n,0);
  db.close();
});
