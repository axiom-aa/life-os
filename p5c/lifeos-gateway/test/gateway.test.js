'use strict';
// Gateway tests: node --test (from this folder). Fake n8n and a temporary static folder; nothing real.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createGateway } = require('../server.js');

const OWNER = 'owner@example.com';
const SECRET = 'test-gateway-to-n8n';
const INTERNAL = 'test-n8n-to-gateway';
const H = { 'tailscale-user-login': OWNER, 'x-lifeos-client': 'pwa/0.2.0', 'sec-fetch-site': 'same-origin' };

let n8n, n8nMode = 'ok', n8nSeen = [], cmdMode = 'ok', commandCalls = 0, gw, pub, int, base, ibase, staticDir, clock = Date.now();

function listen(handler) { return new Promise(r => { const s = http.createServer(handler); s.listen(0, '127.0.0.1', () => r(s)); }); }
const url = s => `http://127.0.0.1:${s.address().port}`;

test.before(async () => {
  staticDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pwa-'));
  fs.writeFileSync(path.join(staticDir, 'index.html'), '<!doctype html><title>Future Self</title>');
  fs.writeFileSync(path.join(staticDir, 'sw.js'), '// sw');
  fs.writeFileSync(path.join(staticDir, '.env'), 'SECRET=1');
  n8n = await listen((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      n8nSeen.push({ url: req.url, headers: req.headers, body: JSON.parse(body || '{}') });
      if (n8nMode === 'down') { res.writeHead(500); return res.end('boom'); }
      if (n8nMode === 'slow') return;   // never answers
      if (n8nMode === 'unregistered') { res.writeHead(404, { 'content-type': 'application/json' }); return res.end('{"code":404,"message":"The requested webhook \\"POST api-read\\" is not registered."}'); }
      if (n8nMode === 'badsecret') { res.writeHead(403); return res.end('Authorization data is wrong!'); }
      const b = JSON.parse(body);
      if (req.url === '/webhook/api-command') {
        commandCalls += 1;
        if (cmdMode === 'raw') { res.writeHead(404, { 'content-type': 'application/json' }); return res.end('{"code":404,"message":"not registered"}'); }
        if (cmdMode === 'slow') return;
        if (b.command === 'import.preview') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ status: 'preview', verified: false, verifiedWhat: null, next: null, entity: null, events: [], warnings: [], replayed: false, requestId: b.requestId, preview: { format: 'lifeos.import.v1', items: [], size: String(b.args.text || '').length } })); }
        if (b.command === 'task.stale') { res.writeHead(409, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: { code: 'stale', message: 'This task changed since you opened it', field: 'status', current: { status: 'Completed' }, retryable: false, requestId: b.requestId } })); }
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ status: 'applied', verified: true, verifiedWhat: 'Task reads Completed', next: null, entity: null, events: [], warnings: [], replayed: false, requestId: b.requestId, echo: { command: b.command, args: b.args, expected: b.expected, reason: b.reason, key: b.idempotencyKey, user: b.user } }));
      }
      if (b.resource === 'views/goals/aaaaaaaa-0000-4000-8000-000000000999') { res.writeHead(404, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: { code: 'not_found', message: 'Goal not found', retryable: false, requestId: b.requestId } })); }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ schemaVersion: '1.0', resource: b.resource, generatedAt: new Date().toISOString(), sourceSyncedAt: new Date().toISOString(), stale: false, cacheAgeSeconds: 0, data: { echo: b.params }, omitted: { sensitivityUnknown: 0 }, warnings: [] }));
    });
  });
  gw = createGateway({ ownerLogin: OWNER, internalKey: INTERNAL, gatewayToN8nSecret: SECRET, n8nBaseUrl: url(n8n), staticDir, readTimeoutMs: 400, commandTimeoutMs: 400, log: () => {}, now: () => clock });
  pub = await listen(gw.publicHandler); int = await listen(gw.internalHandler);
  base = url(pub); ibase = url(int);
});
test.after(() => { for (const s of [n8n, pub, int]) s.closeAllConnections?.(), s.close();
  if (staticDir && path.dirname(staticDir) === path.resolve(os.tmpdir()) && path.basename(staticDir).startsWith('pwa-')) {
    for (const file of ['index.html','sw.js','.env']) fs.unlinkSync(path.join(staticDir,file));
    fs.rmdirSync(staticDir);
  }
});

const get = (p, headers = H) => fetch(base + p, { headers });

test('healthz is open; everything else needs the owner identity (401 none, 403 other)', async () => {
  assert.equal((await fetch(base + '/healthz')).status, 200);
  assert.equal((await fetch(base + '/')).status, 401);
  assert.equal((await get('/', { 'tailscale-user-login': 'someone@else.com' })).status, 403);
  const a = await fetch(base + '/api/v1/session', { headers: { 'x-lifeos-client': 'pwa/0.2.0' } });
  assert.equal(a.status, 401); assert.equal((await a.json()).error.code, 'not_on_tailnet');
  const b = await get('/api/v1/session', { ...H, 'tailscale-user-login': 'someone@else.com' });
  assert.equal(b.status, 403); assert.equal((await b.json()).error.code, 'not_owner');
  assert.equal((await get('/', { 'tailscale-user-login': 'OWNER@Example.com' })).status, 200, 'login compared case-insensitively');
});

test('static: CSP and no-cache on the shell, ETag revalidation, app-shell fallback, no dotfiles or traversal, no echo', async () => {
  const r = await get('/');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-security-policy'), /script-src 'self'.*frame-ancestors 'none'/);
  assert.equal(r.headers.get('cache-control'), 'no-cache');
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  const again = await get('/', { ...H, 'if-none-match': r.headers.get('etag') });
  assert.equal(again.status, 304);
  assert.equal((await get('/goals')).status, 200, 'path without extension falls back to the shell');
  assert.equal((await get('/nope.js')).status, 404);
  assert.equal((await get('/.env')).status, 404);
  for (const p of ['/%2e%2e/%2e%2e/etc/passwd', '/..%2f..%2fetc%2fpasswd']) {
    const body = await new Promise(r => http.get({ host: '127.0.0.1', port: pub.address().port, path: p, headers: H }, res => { let d = ''; res.on('data', c => { d += c; }); res.on('end', () => r(d)); }));
    assert.ok(!body.includes('root:') && (body.includes('<title>Future Self') || body === ''), `traversal ${p} escaped the static folder`);
  }
  assert.equal((await get('/whoami')).status, 404);
  assert.equal((await get('/internal/ping')).status, 404, 'internal routes are not on the public listener');
  assert.equal((await fetch(base + '/', { method: 'POST', headers: H })).status, 405);
});

test('reads are forwarded to n8n api-read with the secret, the owner and a request id; responses are no-store', async () => {
  n8nMode = 'ok'; n8nSeen = [];
  const r = await get('/api/v1/views/tasks?status=Next&status=Waiting&scheduledFor=2026-11-26');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const seen = n8nSeen[0];
  assert.equal(seen.url, '/webhook/api-read');
  assert.equal(seen.headers['x-lifeos-gateway-secret'], SECRET);
  assert.equal(seen.headers['tailscale-user-login'], undefined, "the browser's headers are never forwarded");
  assert.deepEqual(seen.body.params, { status: ['Next', 'Waiting'], scheduledFor: '2026-11-26' });
  assert.equal(seen.body.user, OWNER);
  assert.equal(seen.body.resource, 'views/tasks');
  assert.equal(seen.body.gatewayVersion, '0.4.1');
  assert.match(seen.body.requestId, /^[0-9a-f-]{36}$/);
  assert.equal(r.headers.get('x-request-id'), seen.body.requestId);
  const nf = await get('/api/v1/views/goals/aaaaaaaa-0000-4000-8000-000000000999');
  assert.equal(nf.status, 404); assert.equal((await nf.json()).error.code, 'not_found', 'n8n error bodies pass through');
});

test('transport rules: client header, outdated client, cross-site, foreign Origin, unknown params and resources', async () => {
  const code = async r => [r.status, (await r.json()).error.code];
  assert.deepEqual(await code(await get('/api/v1/session', { 'tailscale-user-login': OWNER })), [403, 'client_header_missing']);
  assert.deepEqual(await code(await get('/api/v1/session', { ...H, 'x-lifeos-client': 'pwa/0.1.9' })), [403, 'client_outdated']);
  assert.deepEqual(await code(await get('/api/v1/session', { ...H, 'sec-fetch-site': 'cross-site' })), [403, 'origin_mismatch']);
  const noSfs = { 'tailscale-user-login': OWNER, 'x-lifeos-client': 'pwa/0.2.0' };
  assert.deepEqual(await code(await get('/api/v1/session', { ...noSfs, origin: 'https://evil.example' })), [403, 'origin_mismatch']);
  assert.equal((await get('/api/v1/session', { ...noSfs, origin: base })).status, 200, 'own origin accepted');
  assert.deepEqual(await code(await get('/api/v1/views/tasks?debug=1')), [400, 'invalid_args']);
  assert.deepEqual(await code(await get('/api/v1/views/secrets')), [404, 'not_found']);
  assert.deepEqual(await code(await get('/api/v2/session')), [404, 'not_found']);
});

const post = (body, headers = {}) => fetch(base + '/api/v1/commands', { method: 'POST', headers: { ...H, 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID(), ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const CMD = { command: 'task.complete', args: { taskId: 'aaaaaaaa-0000-4000-8000-000000000001', actualMinutes: 10 }, expected: { status: 'Next' }, reason: null };

test('commands: forwarded to n8n api-command with the secret, the owner and the idempotency key', async () => {
  cmdMode = 'ok'; n8nSeen = [];
  const key = crypto.randomUUID();
  const r = await post(CMD, { 'idempotency-key': key });
  assert.equal(r.status, 200);
  const b = await r.json();
  assert.equal(b.status, 'applied'); assert.equal(b.replayed, false);
  assert.deepEqual(b.echo, { ...CMD, key, user: OWNER });
  const seen = n8nSeen.at(-1);
  assert.equal(seen.url, '/webhook/api-command'); assert.equal(seen.headers['x-lifeos-gateway-secret'], SECRET);
  assert.equal(seen.headers['tailscale-user-login'], undefined);
  assert.equal(r.headers.get('cache-control'), 'no-store');
});

test('commands: same key + same payload replays the stored result once; different payload → 409 idempotency_mismatch', async () => {
  cmdMode = 'ok'; commandCalls = 0;
  const key = crypto.randomUUID();
  const a = await (await post(CMD, { 'idempotency-key': key })).json();
  const r2 = await post(CMD, { 'idempotency-key': key });
  const b = await r2.json();
  assert.equal(r2.status, 200); assert.equal(b.replayed, true); assert.equal(b.verifiedWhat, a.verifiedWhat);
  assert.equal(commandCalls, 1, 'n8n ran once');
  const r3 = await post({ ...CMD, args: { ...CMD.args, actualMinutes: 99 } }, { 'idempotency-key': key });
  assert.equal(r3.status, 409); assert.equal((await r3.json()).error.code, 'idempotency_mismatch');
  assert.equal(commandCalls, 1);
});

test('commands: two simultaneous sends with one key run n8n once', async () => {
  cmdMode = 'ok'; commandCalls = 0;
  const key = crypto.randomUUID();
  const [x, y] = await Promise.all([post(CMD, { 'idempotency-key': key }), post(CMD, { 'idempotency-key': key })]);
  const bodies = [await x.json(), await y.json()];
  assert.equal(commandCalls, 1);
  assert.deepEqual(bodies.map(b => b.replayed).sort(), [false, true]);
});

test('commands: a contract error from n8n (409 stale) passes through and is replayed for the same key', async () => {
  cmdMode = 'ok'; commandCalls = 0;
  const key = crypto.randomUUID();
  const r = await post({ ...CMD, command: 'task.stale' }, { 'idempotency-key': key });
  assert.equal(r.status, 409); assert.equal((await r.json()).error.code, 'stale');
  const again = await post({ ...CMD, command: 'task.stale' }, { 'idempotency-key': key });
  assert.equal(again.status, 409); assert.equal(commandCalls, 1);
});

test('commands: no usable answer (raw n8n 404, timeout) → 503, nothing stored, the same key can retry', async () => {
  for (const mode of ['raw', 'slow']) {
    cmdMode = mode; commandCalls = 0;
    const key = crypto.randomUUID();
    const r = await post(CMD, { 'idempotency-key': key });
    const e = await r.json();
    assert.equal(r.status, 503, mode); assert.equal(e.error.retryable, true);
    assert.equal(e.error.code, mode === 'slow' ? 'upstream_timeout' : 'upstream_unavailable');
    cmdMode = 'ok';
    const ok = await post(CMD, { 'idempotency-key': key });
    assert.equal(ok.status, 200, `${mode}: retry with the same key runs`); assert.equal((await ok.json()).replayed, false);
  }
});

test('commands: an import preview (contract 1.4) passes through, and a 50,000-character answer fits the 64 KB limit', async () => {
  cmdMode = 'ok';
  const text = '{"format":"lifeos.import.v1"} '.padEnd(50000, 'x');
  const r = await post({ command: 'import.preview', args: { text, app: 'ChatGPT' }, expected: null, reason: null }, { 'idempotency-key': crypto.randomUUID() });
  assert.equal(r.status, 200);
  const b = await r.json();
  assert.equal(b.status, 'preview'); assert.equal(b.preview.size, 50000);
});

test('commands: request checks (method, media type, size, JSON, key, shape)', async () => {
  cmdMode = 'ok'; commandCalls = 0;
  const code = async r => [r.status, (await r.json()).error.code];
  assert.equal((await fetch(base + '/api/v1/commands', { headers: H })).status, 405);
  assert.deepEqual(await code(await post(CMD, { 'content-type': 'text/plain' })), [415, 'unsupported_media_type']);
  assert.deepEqual(await code(await post('x'.repeat(66000))), [413, 'body_too_large']);
  assert.deepEqual(await code(await post('{nope')), [400, 'bad_json']);
  assert.deepEqual(await code(await post(CMD, { 'idempotency-key': 'not-a-uuid' })), [400, 'invalid_args']);
  assert.deepEqual(await code(await post({ ...CMD, command: 'DROP TABLE' })), [400, 'invalid_args']);
  assert.deepEqual(await code(await post({ ...CMD, args: [] })), [400, 'invalid_args']);
  assert.deepEqual(await code(await post({ ...CMD, reason: 'x'.repeat(501) })), [400, 'invalid_args']);
  assert.deepEqual(await code(await post(CMD, { 'x-lifeos-client': 'pwa/0.1.0' })), [403, 'client_outdated']);
  assert.deepEqual(await code(await post(CMD, { 'sec-fetch-site': 'cross-site' })), [403, 'origin_mismatch']);
  assert.equal(commandCalls, 0, 'nothing reached n8n');
  assert.equal((await fetch(base + '/api/v1/views/goals', { method: 'DELETE', headers: H })).status, 405);
});

test('n8n down: the last good copy is served marked stale; without one, 503 retryable; a hang times out', async () => {
  n8nMode = 'ok';
  assert.equal((await get('/api/v1/views/projects')).status, 200);
  clock += 4 * 60_000;
  n8nMode = 'down';
  const s = await get('/api/v1/views/projects');
  const b = await s.json();
  assert.equal(s.status, 200); assert.equal(b.stale, true); assert.equal(b.cacheAgeSeconds, 240);
  assert.equal(b.warnings.at(-1).code, 'stale_cache');
  const none = await get('/api/v1/views/decisions');
  const e = await none.json();
  assert.equal(none.status, 503); assert.equal(e.error.code, 'upstream_unavailable'); assert.equal(e.error.retryable, true);
  n8nMode = 'slow';
  const t = await get('/api/v1/views/inbox');
  assert.equal(t.status, 503); assert.equal((await t.json()).error.code, 'upstream_timeout');
  n8nMode = 'ok';
});

test("n8n answers that aren't contract-shaped (webhook not registered, wrong secret) are treated as n8n failing", async () => {
  n8nMode = 'ok';
  assert.equal((await get('/api/v1/views/goals')).status, 200);
  for (const mode of ['unregistered', 'badsecret']) {
    n8nMode = mode;
    const s = await get('/api/v1/views/goals');
    const b = await s.json();
    assert.equal(s.status, 200, `${mode}: last good copy served`); assert.equal(b.stale, true);
    const none = await get('/api/v1/views/inbox');
    const e = await none.json();
    assert.equal(none.status, 503, mode); assert.equal(e.error.code, 'upstream_unavailable'); assert.equal(e.error.retryable, true);
  }
  n8nMode = 'ok';
});

test('rate limit: the 121st read in a minute gets 429 with Retry-After', async () => {
  clock += 120_000; n8nMode = 'ok';
  let last;
  for (let i = 0; i < 121; i++) last = await get('/api/v1/session');
  assert.equal(last.status, 429); assert.equal(last.headers.get('retry-after'), '60');
  clock += 60_000;
  assert.equal((await get('/api/v1/session')).status, 200);
});

test('without GATEWAY_TO_N8N_SECRET the API answers 503 and the PWA still loads', async () => {
  const g = createGateway({ ownerLogin: OWNER, internalKey: INTERNAL, gatewayToN8nSecret: '', n8nBaseUrl: url(n8n), staticDir, log: () => {} });
  const s = await listen(g.publicHandler);
  const r = await fetch(url(s) + '/api/v1/session', { headers: H });
  assert.equal(r.status, 503);
  assert.equal((await fetch(url(s) + '/', { headers: H })).status, 200);
  s.close();
});

test('internal listener: key required, identity headers ignored', async () => {
  assert.equal((await fetch(ibase + '/internal/ping')).status, 401);
  assert.equal((await fetch(ibase + '/internal/ping', { headers: { 'tailscale-user-login': OWNER } })).status, 401);
  assert.equal((await fetch(ibase + '/internal/ping', { headers: { 'x-lifeos-internal-key': INTERNAL } })).status, 200);
  assert.equal((await fetch(ibase + '/', { headers: { 'x-lifeos-internal-key': INTERNAL } })).status, 404);
});
