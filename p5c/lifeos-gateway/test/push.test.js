'use strict';
// Push tests (0.4.0): RFC test vectors, the Postgres client against a fake server that speaks the wire
// protocol (SCRAM, extended query), and the push routes with a fake database and a fake push service that
// decrypts what it receives and checks the VAPID signature. Nothing real is contacted.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const crypto = require('node:crypto');
const webpush = require('../webpush.js');
const { createPool, scramClientFinal } = require('../pg.js');
const { createGateway } = require('../server.js');

const b64u = b => Buffer.from(b).toString('base64url');

// ---------- RFC vectors ----------
test('RFC 8291 Appendix A: encryption matches the published message byte for byte', () => {
  const out = webpush.encrypt('When I grow up, I want to be a watermelon',
    { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
    { asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', salt: 'DGv6ra1nlYgDCS1FRnbzlw' });
  assert.equal(b64u(out), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('RFC 7677: SCRAM-SHA-256 client proof and server signature', () => {
  const r = scramClientFinal({ password: 'pencil', clientFirstBare: 'n=user,r=rOprNGfwEbeRWgbNEkqO', serverFirst: 'r=rOprNGfwEbeRWgbNEkqO%hvYDpWUa2RaTCAfuxFIlj)hNlF$k0,s=W22ZaJ0SNY7soEsUEjb6gQ==,i=4096' });
  assert.equal(r.clientFinal, 'c=biws,r=rOprNGfwEbeRWgbNEkqO%hvYDpWUa2RaTCAfuxFIlj)hNlF$k0,p=dHzbZapWIk4jUhN+Ute9ytag9zjfMHgsqmmiz7AndVQ=');
  assert.equal(r.serverSignature, '6rriTRBi23WpRR/wtup+mMhUZUn/dB5nLTJRsjl95G4=');
});

// ---------- helpers: a user agent (browser) key pair and decryption, written from RFC 8291 independently ----------
function makeBrowser() {
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  return { ecdh, keys: { p256dh: b64u(ecdh.getPublicKey()), auth: b64u(auth) }, auth };
}
function decrypt(browser, body) {
  const salt = body.subarray(0, 16), idlen = body[20], asPublic = body.subarray(21, 21 + idlen), ct = body.subarray(21 + idlen);
  const h = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
  const secret = browser.ecdh.computeSecret(asPublic);
  const ikm = h(h(browser.auth, secret), Buffer.concat([Buffer.from('WebPush: info\0'), browser.ecdh.getPublicKey(), asPublic, Buffer.from([1])]));
  const prk = h(salt, ikm);
  const cek = h(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const nonce = h(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(ct.subarray(ct.length - 16));
  const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  assert.equal(plain[plain.length - 1], 2, 'last-record delimiter');
  return JSON.parse(plain.subarray(0, plain.length - 1).toString('utf8'));
}
function vapidKeys() {
  const k = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pub = k.publicKey.export({ format: 'jwk' });
  return { publicKey: b64u(Buffer.concat([Buffer.from([4]), Buffer.from(pub.x, 'base64url'), Buffer.from(pub.y, 'base64url')])), privateKey: k.privateKey.export({ format: 'jwk' }).d, subject: 'mailto:owner@example.com', keyObject: k.publicKey };
}

test('VAPID header: ES256 JWT for the push origin, verifiable with the public key; bad settings caught at start-up', () => {
  const v = vapidKeys();
  const h = webpush.vapidHeader('https://fcm.googleapis.com/fcm/send/abc', v, 1_800_000_000);
  const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(h);
  assert.ok(m);
  assert.equal(m[4], v.publicKey);
  assert.deepEqual(JSON.parse(Buffer.from(m[2], 'base64url')), { aud: 'https://fcm.googleapis.com', exp: 1_800_000_000 + 43200, sub: 'mailto:owner@example.com' });
  assert.ok(crypto.verify('sha256', Buffer.from(`${m[1]}.${m[2]}`), { key: v.keyObject, dsaEncoding: 'ieee-p1363' }, Buffer.from(m[3], 'base64url')));
  assert.equal(webpush.checkVapid(v), null);
  assert.equal(webpush.checkVapid({ ...v, subject: 'owner@example.com' }), 'VAPID_SUBJECT must start with mailto: or https:');
  assert.ok(webpush.checkVapid({ ...v, publicKey: 'AAAA' }));
  assert.equal(webpush.checkVapid({}), 'not configured');
});

test('push hosts: only the four push services, https on 443', () => {
  for (const ok of ['https://fcm.googleapis.com/fcm/send/x', 'https://web.push.apple.com/QG', 'https://wns2-db5p.notify.windows.com/w/?token=1', 'https://updates.push.services.mozilla.com/wpush/v2/x'])
    assert.equal(webpush.pushHostAllowed(ok), true, ok);
  for (const bad of ['http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.test/x', 'https://evilpush.apple.com.test/', 'https://n8n:5678/webhook', 'https://user:pw@fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'not a url'])
    assert.equal(webpush.pushHostAllowed(bad), false, bad);
});

// ---------- the Postgres client against a fake server ----------
function fakePostgres({ password, rows }) {
  const salt = crypto.randomBytes(16), iter = 4096;
  const salted = crypto.pbkdf2Sync(password, salt, iter, 32, 'sha256');
  const h = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
  const storedKey = crypto.createHash('sha256').update(h(salted, 'Client Key')).digest();
  const seen = [];
  const out = (type, ...parts) => { const body = Buffer.concat(parts); const hd = Buffer.alloc(5); hd.write(type, 0, 'latin1'); hd.writeInt32BE(body.length + 4, 1); return Buffer.concat([hd, body]); };
  const i32 = n => { const b = Buffer.alloc(4); b.writeInt32BE(n); return b; };
  const i16 = n => { const b = Buffer.alloc(2); b.writeInt16BE(n); return b; };
  const server = net.createServer(sock => {
    let buf = Buffer.alloc(0), started = false, first = null, serverFirst = null, pending = null;
    sock.on('data', chunk => {
      buf = Buffer.concat([buf, chunk]);
      for (;;) {
        if (!started) {
          if (buf.length < 4) return; const len = buf.readInt32BE(0); if (buf.length < len) return;
          const params = buf.subarray(8, len).toString('utf8').split('\0');
          seen.push({ startup: { user: params[1], database: params[3] } });
          buf = buf.subarray(len); started = true;
          sock.write(out('R', i32(10), Buffer.from('SCRAM-SHA-256\0\0')));
          continue;
        }
        if (buf.length < 5) return;
        const type = String.fromCharCode(buf[0]), len = buf.readInt32BE(1); if (buf.length < len + 1) return;
        const body = buf.subarray(5, len + 1); buf = buf.subarray(len + 1);
        if (type === 'p' && !first) {
          const mech = body.toString('utf8', 0, body.indexOf(0));
          assert.equal(mech, 'SCRAM-SHA-256');
          const data = body.subarray(body.indexOf(0) + 5).toString('utf8');
          first = data.slice(3);                                   // drop "n,,"
         const cnonce = /r=([^,]*)/.exec(first)[1];
          serverFirst = `r=${cnonce}srv${crypto.randomBytes(9).toString('base64')},s=${salt.toString('base64')},i=${iter}`;
          sock.write(out('R', i32(11), Buffer.from(serverFirst)));
        } else if (type === 'p') {
          const final = body.toString('utf8');
          const withoutProof = final.replace(/,p=[^,]*$/, '');
          const proof = Buffer.from(/,p=([^,]*)$/.exec(final)[1], 'base64');
          const authMessage = `${first},${serverFirst},${withoutProof}`;
          const sig = h(storedKey, authMessage);
          const clientKey = Buffer.alloc(32); for (let i = 0; i < 32; i++) clientKey[i] = proof[i] ^ sig[i];
          if (!crypto.createHash('sha256').update(clientKey).digest().equals(storedKey)) {
    sock.write(out('E', Buffer.from('SFATAL\0C28P01\0Mpassword authentication failed\0\0'))); return sock.end();
          }
          sock.write(out('R', i32(12), Buffer.from('v=' + h(h(salted, 'Server Key'), authMessage).toString('base64'))));
          sock.write(Buffer.concat([out('R', i32(0)), out('S', Buffer.from('server_version\x0016\0')), out('K', i32(1), i32(2)), out('Z', Buffer.from('I'))]));
        } else if (type === 'P') {
          const q = body.toString('utf8', 1, body.indexOf(0, 1)); pending = { q, params: [] };
       } else if (type === 'B') {
          let i = 2; i += 2; const n = body.readInt16BE(i); i += 2;      // portal "", statement "", 0 formats
      for (let k = 0; k < n; k++) { const l = body.readInt32BE(i); i += 4; pending.params.push(l < 0 ? null : body.toString('utf8', i, i + l)); if (l > 0) i += l; }
        } else if (type === 'S') {
          seen.push(pending);
     if (/boom/.test(pending.q)) { sock.write(Buffer.concat([out('1'), out('E', Buffer.from('SERROR\0C42P01\0Mrelation "boom" does not exist\0\0')), out('Z', Buffer.from('I'))])); continue; }
          const cols = [['id', 2950], ['created', 16], ['n', 23], ['big', 20], ['meta', 3802], ['note', 25]];
   const desc = Buffer.concat([i16(cols.length), ...cols.map(([name, oid]) => Buffer.concat([Buffer.from(name + '\0'), i32(0), i16(0), i32(oid), i16(-1), i32(-1), i16(0)]))]);
          const dataRows = rows.map(r => Buffer.concat([i16(r.length), ...r.map(v => v === null ? i32(-1) : Buffer.concat([i32(Buffer.byteLength(v)), Buffer.from(v)]))]));
          sock.write(Buffer.concat([out('1'), out('2'), out('T', desc), ...dataRows.map(d => out('D', d)), out('C', Buffer.from(`SELECT ${rows.length}\0`)), out('Z', Buffer.from('I'))]));
        }
      }
    });
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ server, seen, port: server.address().port })));
}

test('Postgres client: SCRAM login, $n text parameters (null, JSON, unicode, quotes), typed results, errors, queued queries', async () => {
  const fake = await fakePostgres({ password: 'p@ss wörd', rows: [['8c1d2a33-0000-4000-8000-000000000001', 't', '3', '9007199254740993', '{"a":[1,"x,y"]}', 'it\'s "ok" ✓'], ['8c1d2a33-0000-4000-8000-000000000002', 'f', '0', '5', null, '']] });
  const pool = createPool({ host: '127.0.0.1', port: fake.port, user: 'lifeos_gateway', password: 'p@ss wörd', database: 'lifeos' });
  try {
    const [a, b] = await Promise.all([
      pool.query('SELECT $1, $2, $3, $4', ['x', null, { k: 'a,b $1' }, "O'Brien ✓"]),
      pool.query('SELECT 1', [])
    ]);
    assert.deepEqual(fake.seen[0], { startup: { user: 'lifeos_gateway', database: 'lifeos' } });
    assert.deepEqual(fake.seen[1], { q: 'SELECT $1, $2, $3, $4', params: ['x', null, '{"k":"a,b $1"}', "O'Brien ✓"] });
    assert.equal(fake.seen[2].q, 'SELECT 1');
    assert.equal(a.rowCount, 2);
    assert.deepEqual(a.rows[0], { id: '8c1d2a33-0000-4000-8000-000000000001', created: true, n: 3, big: '9007199254740993', meta: { a: [1, 'x,y'] }, note: 'it\'s "ok" ✓' });
    assert.deepEqual(a.rows[1], { id: '8c1d2a33-0000-4000-8000-000000000002', created: false, n: 0, big: 5, meta: null, note: '' });
    assert.equal(b.rows.length, 2);
    await assert.rejects(pool.query('SELECT * FROM boom', []), e => e.code === '42P01' && /boom/.test(e.message));
    const after = await pool.query('SELECT 2', []);      // the connection survives a query error
    assert.equal(after.rows.length, 2);
  } finally { await pool.end(); fake.server.close(); }
  const fake2 = await fakePostgres({ password: 'right', rows: [] });
  const bad = createPool({ host: '127.0.0.1', port: fake2.port, user: 'u', password: 'wrong', database: 'd' });
  await assert.rejects(bad.query('SELECT 1'), e => e.code === '28P01');
  fake2.server.close();
});

// ---------- the push routes ----------
function fakeDb() {
  const rows = [];
  const calls = [];
  return {
    rows, calls,
    async query(text, p) {
      calls.push(text.replace(/\s+/g, ' ').slice(0, 40));
      if (text.startsWith('INSERT INTO push_subscriptions')) {
        let r = rows.find(x => x.endpoint === p[1]);
        if (r) { Object.assign(r, { user_id: p[0], p256dh: p[2], auth: p[3], device_label: p[4] ?? r.device_label, revoked_at: null, failure_count: 0 }); return { rows: [{ id: r.id, created: false }] }; }
        r = { id: crypto.randomUUID(), user_id: p[0], endpoint: p[1], p256dh: p[2], auth: p[3], device_label: p[4], revoked_at: null, failure_count: 0, last_success_at: null, created_at: rows.length };
        rows.push(r); return { rows: [{ id: r.id, created: true }] };
      }
      if (text.includes('WHERE endpoint = $1')) { for (const r of rows) if (r.endpoint === p[0] && r.user_id === p[1]) r.revoked_at = r.revoked_at || 'now'; return { rows: [] }; }
      if (text.includes('WHERE id = $1::uuid AND user_id = $2')) { const r = rows.find(x => x.id === p[0] && x.user_id === p[1]); if (r) r.revoked_at = r.revoked_at || 'now'; return { rows: r ? [{ id: r.id }] : [] }; }
      if (text.startsWith('SELECT id, endpoint')) return { rows: rows.filter(r => r.user_id === p[0] && !r.revoked_at) };
      if (text.includes('last_success_at = now()')) { rows.find(r => r.id === p[0]).last_success_at = 'now'; return { rows: [] }; }
      if (text.includes('revoked_at = now(), failure_count')) { const r = rows.find(x => x.id === p[0]); r.revoked_at = 'now'; r.failure_count += 1; return { rows: [] }; }
      if (text.includes('least(failure_count')) { rows.find(r => r.id === p[0]).failure_count += 1; return { rows: [] }; }
      throw new Error('unexpected query ' + text);
    }
  };
}

const OWNER = 'owner@example.com', INTERNAL = 'k-internal', SECRET = 's-gw';
const H = { 'tailscale-user-login': OWNER, 'x-lifeos-client': 'pwa/0.6.0', 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1' };
function listen(h) { return new Promise(r => { const s = http.createServer(h); s.listen(0, '127.0.0.1', () => r(s)); }); }
const at = s => `http://127.0.0.1:${s.address().port}`;

test('push routes: subscribe, refresh, replace, revoke; session key; deliver with allowlist, decryption and 410 revocation', async () => {
  const vapid = vapidKeys();
  const db = fakeDb();
  const n8n = await listen((req, res) => { let b = ''; req.on('data', c => { b += c; }); req.on('end', () => { const j = JSON.parse(b); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ schemaVersion: '1.0', resource: j.resource, ...(j.resource === 'session' ? { features: { push: true }, server: { contract: '1.5.0' } } : { data: { x: 1 } }), warnings: [] })); }); });
  const browsers = { a: makeBrowser(), b: makeBrowser(), c: makeBrowser() };
  const received = [];
  let goneEndpoint = null;
  const pushFetch = async (endpoint, init) => {
    const who = Object.entries(endpoints).find(([, e]) => e === endpoint)[0];
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(init.headers.authorization);
    const okSig = crypto.verify('sha256', Buffer.from(`${m[1]}.${m[2]}`), { key: vapid.keyObject, dsaEncoding: 'ieee-p1363' }, Buffer.from(m[3], 'base64url'));
    received.push({ who, okSig, aud: JSON.parse(Buffer.from(m[2], 'base64url')).aud, enc: init.headers['content-encoding'], payload: decrypt(browsers[who], Buffer.from(init.body)) });
    return new Response(null, { status: endpoint === goneEndpoint ? 410 : 201 });
  };
  const endpoints = { a: 'https://web.push.apple.com/QGa', b: 'https://fcm.googleapis.com/fcm/send/b', c: 'https://updates.push.services.mozilla.com/wpush/v2/c' };
  const gw = createGateway({ ownerLogin: OWNER, internalKey: INTERNAL, gatewayToN8nSecret: SECRET, n8nBaseUrl: at(n8n), log: () => {}, db, vapid, pushFetch });
  assert.equal(gw.pushReady, true);
  const pub = await listen(gw.publicHandler), int = await listen(gw.internalHandler);
  const post = (body, headers = H) => fetch(at(pub) + '/api/v1/push/subscriptions', { method: 'POST', headers, body: JSON.stringify(body) });
  try {
    // session carries the public key, never the private one
    const s = await (await fetch(at(pub) + '/api/v1/session', { headers: H })).json();
    assert.deepEqual(s.push, { vapidPublicKey: vapid.publicKey });
    assert.equal(s.server.contract, '1.5.0');
    assert.ok(!JSON.stringify(s).includes(vapid.privateKey));
    const goals = await (await fetch(at(pub) + '/api/v1/views/goals', { headers: H })).json();
    assert.equal(goals.push, undefined);

    // subscribe
    let r = await post({ endpoint: endpoints.a, keys: browsers.a.keys, expirationTime: null });
    assert.equal(r.status, 201);
    const idA = (await r.json()).id;
    assert.equal(db.rows[0].device_label, 'iPhone · Safari');
    assert.equal(db.rows[0].user_id, 'owner');
    r = await post({ endpoint: endpoints.a, keys: browsers.a.keys });
    assert.equal(r.status, 200); assert.equal((await r.json()).id, idA);         // refresh, same row
    assert.equal((await post({ endpoint: endpoints.b, keys: browsers.b.keys })).status, 201);

    // refused input
    for (const [body, field] of [[{ endpoint: 'https://evil.test/x', keys: browsers.a.keys }, 'endpoint'], [{ endpoint: endpoints.c, keys: { ...browsers.c.keys, p256dh: 'AAAA' } }, 'keys.p256dh'], [{ endpoint: endpoints.c, keys: { ...browsers.c.keys, auth: 'AAAA' } }, 'keys.auth']]) {
      const x = await post(body); assert.equal(x.status, 400); assert.equal((await x.json()).error.field, field);
    }
    assert.equal((await post({ endpoint: endpoints.c, keys: browsers.c.keys }, { ...H, 'tailscale-user-login': 'other@example.com' })).status, 403);
    assert.equal((await post({ endpoint: endpoints.c, keys: browsers.c.keys }, { ...H, 'sec-fetch-site': 'cross-site' })).status, 403);
    assert.equal((await post({ endpoint: endpoints.c, keys: browsers.c.keys }, { ...H, 'content-type': 'text/plain' })).status, 415);

    // the browser rotates b → c (pushsubscriptionchange): c stored, b revoked
    assert.equal((await post({ endpoint: endpoints.c, keys: browsers.c.keys, replaces: endpoints.b })).status, 201);
    assert.ok(db.rows.find(x => x.endpoint === endpoints.b).revoked_at);

    // deliver: allowlist, secret, then real sends to a and c
    const deliver = (body, key = INTERNAL) => fetch(at(int) + '/internal/deliver', { method: 'POST', headers: { 'content-type': 'application/json', 'x-lifeos-internal-key': key }, body: JSON.stringify(body) });
    const OB = 'e3b0c442-98fc-4c14-9afb-000000000001';
    assert.equal((await deliver({ outboxId: OB, text: 'Your briefing is ready' }, 'wrong')).status, 401);
    for (const text of ['Finish the reading exercises', 'Your briefing is ready!', '100 decisions waiting', 'x'.repeat(121)]) {
      const x = await deliver({ outboxId: OB, text }); assert.equal(x.status, 422, text); assert.equal((await x.json()).error.code, 'text_not_allowed');
    }
    assert.equal((await deliver({ outboxId: 'nope', text: 'Your briefing is ready' })).status, 400);
    assert.equal(received.length, 0);
    r = await deliver({ outboxId: OB, text: 'Your briefing is ready', route: 'today' });
    assert.equal(r.status, 200);
   assert.deepEqual(await r.json(), { devices: 2, sent: 2, failed: 0, revoked: 0, statuses: [201, 201] });
    assert.deepEqual(received.map(x => x.who).sort(), ['a', 'c']);
    for (const x of received) {
      assert.equal(x.okSig, true); assert.equal(x.enc, 'aes128gcm');
      assert.equal(x.aud, new URL(endpoints[x.who]).origin);
      assert.deepEqual(x.payload, { title: 'Future Self', body: 'Your briefing is ready', route: 'today', tag: 'lifeos-e3b0c442' });
    }
    assert.ok(db.rows.find(x => x.endpoint === endpoints.a).last_success_at);

    // a 410 from the push service revokes that device; an unknown route falls back to today
    goneEndpoint = endpoints.c; received.length = 0;
    r = await (await deliver({ outboxId: OB, text: '2 decisions waiting', route: 'javascript:alert(1)' })).json();
    assert.deepEqual({ ...r, statuses: undefined }, { devices: 2, sent: 1, failed: 0, revoked: 1, statuses: undefined });
    assert.ok(received.every(x => x.payload.route === 'today'));
    assert.ok(db.rows.find(x => x.endpoint === endpoints.c).revoked_at);

    // the owner revokes a from the app; then nothing is left to send to
    assert.equal((await fetch(at(pub) + `/api/v1/push/subscriptions/${idA}`, { method: 'DELETE', headers: H })).status, 200);
    assert.equal((await fetch(at(pub) + '/api/v1/push/subscriptions/aaaaaaaa-0000-4000-8000-000000000000', { method: 'DELETE', headers: H })).status, 404);
    received.length = 0;
    assert.deepEqual(await (await deliver({ outboxId: OB, text: 'Life OS test message' })).json(), { devices: 0, sent: 0, failed: 0, revoked: 0, statuses: [] });
    // 0.4.1: the weekly review phrase is allowed (no devices left, so nothing is sent); a near miss is not
    assert.equal((await deliver({ outboxId: OB, text: 'Your weekly review is ready', route: 'reviews' })).status, 200);
    assert.equal((await deliver({ outboxId: OB, text: 'Your weekly review is ready.' })).status, 422);
    assert.equal(received.length, 0);
    assert.equal((await (await fetch(at(int) + '/internal/ping', { headers: { 'x-lifeos-internal-key': INTERNAL } })).json()).push, 'ready');
  } finally { for (const s of [n8n, pub, int]) { s.closeAllConnections?.(); s.close(); } }
});

test('push not configured: session push is null, routes answer 503, reads still work', async () => {
  const n8n = await listen((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ schemaVersion: '1.0', features: {}, warnings: [] })); });
  const gw = createGateway({ ownerLogin: OWNER, internalKey: INTERNAL, gatewayToN8nSecret: SECRET, n8nBaseUrl: at(n8n), log: () => {} });
  const pub = await listen(gw.publicHandler), int = await listen(gw.internalHandler);
  try {
    assert.equal(gw.pushReady, false);
    const s = await (await fetch(at(pub) + '/api/v1/session', { headers: H })).json();
    assert.equal(s.push, null);
    const r = await fetch(at(pub) + '/api/v1/push/subscriptions', { method: 'POST', headers: H, body: '{}' });
    assert.equal(r.status, 503); assert.equal((await r.json()).error.code, 'push_unavailable');
    const d = await fetch(at(int) + '/internal/deliver', { method: 'POST', headers: { 'x-lifeos-internal-key': INTERNAL }, body: JSON.stringify({ outboxId: 'e3b0c442-98fc-4c14-9afb-000000000001', text: 'Your briefing is ready' }) });
    assert.equal(d.status, 503);
  } finally { for (const s of [n8n, pub, int]) { s.closeAllConnections?.(); s.close(); } }
});

test('invalid subscription keys and mismatched VAPID pairs are refused',async()=>{
 const v=vapidKeys(),keys=makeBrowser().keys;
 assert.ok(webpush.checkVapid({...v,privateKey:vapidKeys().privateKey}));
 const badPoint=b64u(Buffer.concat([Buffer.from([4]),Buffer.alloc(64)]));
 const pub=await listen(createGateway({ownerLogin:OWNER,db:fakeDb(),vapid:v,log:()=>{}}).publicHandler);
 try{
  const post=(k,h=H)=>fetch(at(pub)+'/api/v1/push/subscriptions',{method:'POST',headers:h,body:JSON.stringify({endpoint:'https://web.push.apple.com/mock',keys:k})});
  for(const k of [{...keys,p256dh:badPoint},{...keys,auth:keys.auth+'!'},{...keys,p256dh:[keys.p256dh]}])assert.equal((await post(k)).status,400);
  for (const h of [{...H,origin:'https://different.example'},{...H,'x-lifeos-client':'pwa/0.6.0junk'}])assert.equal((await post(keys,h)).status,403);
 }finally{pub.closeAllConnections();pub.close()}
});
test('stored endpoint is revalidated and broken devices cannot stop valid deliveries',async()=>{
 const keys=makeBrowser().keys,v=vapidKeys(),endpoint='https://web.push.apple.com/mock';
 const send=s=>webpush.send({endpoint,...keys,...s},{body:'Your briefing is ready'},v,{fetchImpl:async()=>new Response(null,{status:201})});
 const r=await Promise.all([send({endpoint:'http://invalid.example/test'}),send({p256dh:'bad'}),send({})]);
 assert.deepEqual(r.map(x=>x.status),['invalid','invalid',201]);
 assert.equal((await webpush.send({endpoint,...keys},{},v,{fetchImpl:async()=>new Response(null,{status:404})})).gone,true);
});
test('database failure hides push in session and ping and redacts errors',async()=>{
 const logs=[],gw=createGateway({ownerLogin:OWNER,internalKey:INTERNAL,gatewayToN8nSecret:SECRET,db:{query:async()=>{throw Error('SENSITIVE')}},vapid:vapidKeys(),log:x=>logs.push(x),fetch:async()=>Response.json({schemaVersion:'1.0',features:{push:true}})});
 const pub=await listen(gw.publicHandler),int=await listen(gw.internalHandler);
 try{
  const s=await (await fetch(at(pub)+'/api/v1/session',{headers:H})).json();
  assert.equal(s.features.push,false);assert.equal(s.push,null);
  const headers={'x-lifeos-internal-key':INTERNAL};
  assert.equal((await (await fetch(at(int)+'/internal/ping',{headers})).json()).push,'database unavailable');
  assert.equal((await fetch(at(int)+'/internal/deliver',{method:'POST',headers,body:JSON.stringify({outboxId:crypto.randomUUID(),text:'Life OS test message'})})).status,503);
  assert.ok(!logs.join('').includes('SENSITIVE'));
 }finally{for(const s of [pub,int]){s.closeAllConnections();s.close()}}
});
test('refreshOnly cannot reactivate revoked devices',async()=>{
 let calls=0;
 const db={async query(sql){calls++;assert.match(sql,/^SELECT id FROM .*revoked_at IS NULL/);return {rows:[]}}};
 const pub=await listen(createGateway({ownerLogin:OWNER,db,vapid:vapidKeys(),log:()=>{}}).publicHandler);
 try{
  const r=await fetch(at(pub)+'/api/v1/push/subscriptions',{method:'POST',headers:H,body:JSON.stringify({refreshOnly:true,endpoint:'https://web.push.apple.com/test',keys:makeBrowser().keys})});
  assert.equal(r.status,404);assert.equal(calls,1);
 }finally{pub.closeAllConnections();pub.close()}
});
test('SCRAM rejects unbounded work and repeated nonce',()=>{
 for(const serverFirst of ['r=abc,s=c2FsdA==,i=4096','r=abcdef,s=c2FsdA==,i=99999999'])assert.throws(()=>scramClientFinal({password:'fake',clientFirstBare:'n=*,r=abc',serverFirst}),/bad server/);
});
