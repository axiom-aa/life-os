'use strict';
// lifeos-gateway 0.4.1 (0.4.1: "Your weekly review is ready" allowed; SCRAM-SHA-256 only in pg.js) — Life OS PWA gateway: reads, commands and (0.4.0) Web Push. Replaces the Home Server placeholder.
// Node standard library only (the code is mounted read-only at /app; no npm install). pg.js and webpush.js sit beside it.
// Contract: claude/Life_OS_PWA_API_Contract_v1.md (1.5.0) §2. Change requests: claude/Home_Server_Change_Request_lifeos_gateway.md,
// claude/Home_Server_Change_Request_phase5.md §3 (push).
//
// Public listener  PUBLIC_ADDR:8787, reached only through Tailscale Serve (:10443 → host 127.0.0.1:8787)
//   GET /healthz          open (Docker healthcheck)
//   everything else       identity from Tailscale-User-Login: absent → 401, not the owner → 403
//   GET /api/v1/session, GET /api/v1/views/...   forwarded to n8n /webhook/api-read
//   POST /api/v1/commands forwarded to n8n /webhook/api-command, with Idempotency-Key replay (in memory, 24 h)
//   POST /api/v1/push/subscriptions, DELETE /api/v1/push/subscriptions/{id}   this device's push subscription (Postgres)
//   GET /api/v1/session   n8n's answer plus push.vapidPublicKey when push is configured
//   other GET/HEAD        the PWA from STATIC_DIR (read-only mount)
// Internal listener INTERNAL_ADDR:8788, reached only from lifeos_internal (n8n). Never reads identity headers.
//   every request needs X-Lifeos-Internal-Key == N8N_TO_GATEWAY_SECRET;  GET /internal/ping
//   POST /internal/deliver { outboxId, text, route }: sends text (allowlist only) to every active subscription
//
// Logs: method, resource, status, duration and request id only. Never titles, bodies or reasons (contract §13).

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const webpush = require('./webpush.js');

const VERSION = '0.4.1';
const CONTRACT = '1.5.0';
const MIN_CLIENT = [0, 2, 0];            // older PWA builds get 403 client_outdated
const READ_TIMEOUT_MS = 20_000;          // contract §2
const COMMAND_TIMEOUT_MS = 25_000;       // the PWA waits 30 s
const BODY_MAX = 64 * 1024;            // contract §2; an import (1.4) carries a chat's answer of up to 50,000 characters
const IDEM_KEEP_MS = 24 * 3600_000;      // contract §11
const IDEM_MAX = 2000;
const UUID4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const RESULT_STATUS = new Set(['applied', 'recorded', 'queued', 'matched_existing', 'rejected', 'unverified', 'conflict', 'preview']);   // preview: contract 1.4, import.preview
const RATE = { read: 120, command: 30 }; // per minute
const STALE_KEEP_MS = 24 * 3600_000;     // last good copy kept for serving when n8n is down
const CACHE_MAX = 200;

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2'
};
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const BASE_HEADERS = {
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
  'cross-origin-opener-policy': 'same-origin', 'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()'
};
const PARAMS = new Set(['status', 'area', 'project', 'milestone', 'scheduledFor', 'limit', 'cursor', 'from', 'to']);
// Push text: fixed phrases and counts only, never record text (contract §13). Same list as n8n's sub_send_message.
const PUSH_ALLOWED = [/^Your briefing is ready$/, /^\d{1,2} decisions? waiting$/, /^Your evening review is ready$/, /^Your weekly review is ready$/, /^Life OS test message$/];   // 0.4.1: weekly review (Phase 6B)
const PUSH_ROUTES = new Set(['today', 'notifications', 'decisions', 'inbox', 'reviews']);
const SUB_PATH = /^push\/subscriptions(?:\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}))?$/i;
const RESOURCE_RE = /^(session|views\/(goals|tasks|projects|decisions|inbox|today|notifications|reviews|rewards)(\/[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}(\/history)?)?)$/i;

function sameSecret(given, expected) {
  const a = crypto.createHash('sha256').update(String(given)).digest();
  const b = crypto.createHash('sha256').update(String(expected)).digest();
  return crypto.timingSafeEqual(a, b);
}

function parseVersion(s) {
  const m = /^pwa\/(\d{1,5})\.(\d{1,5})\.(\d{1,5})$/.exec(String(s || ''));
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
const olderThan = (v, min) => { for (let i = 0; i < 3; i++) { if (v[i] !== min[i]) return v[i] < min[i]; } return false; };

function createGateway(cfg) {
  const owner = String(cfg.ownerLogin || '').trim().toLowerCase();
  const staticRoot = path.resolve(cfg.staticDir || '/srv/pwa');
  const n8nBase = String(cfg.n8nBaseUrl || 'http://n8n:5678').replace(/\/+$/, '');
  const fetchImpl = cfg.fetch || globalThis.fetch;
  const log = cfg.log || ((...a) => console.log(...a));
  const now = cfg.now || (() => Date.now());
  const db = cfg.db || null;                     // { query(text, params) } — push only
  const userId = cfg.userId || 'owner';         // push_subscriptions.user_id, as n8n's outbox rows
  const vapidProblem = webpush.checkVapid(cfg.vapid);
  const pushReady = !vapidProblem && !!db;
  const pushFetch = cfg.pushFetch || fetchImpl;
  const cache = new Map();      // key -> { at, body }
  const idem = new Map();       // Idempotency-Key -> { at, hash, status, body } or { at, hash, pending: Promise }
  const buckets = new Map();    // "kind:minute" -> count

  function send(res, status, body, extra = {}) {
    const text = JSON.stringify(body);
    res.writeHead(status, { ...BASE_HEADERS, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(text), ...extra });
    res.end(text);
  }
  const fail = (res, status, code, message, requestId, extra = {}, headers = {}) =>
    send(res, status, { error: { code, message, field: null, current: null, retryable: status === 503 || status === 429, requestId, ...extra } }, { 'x-request-id': requestId, ...headers });

  function limited(kind) {
    const key = `${kind}:${Math.floor(now() / 60_000)}`;
    const n = (buckets.get(key) || 0) + 1;
    buckets.set(key, n);
    if (buckets.size > 8) for (const k of buckets.keys()) if (k !== key) buckets.delete(k);
    return n > RATE[kind];
  }

  function cacheKey(resource, params) {
    return resource + '?' + Object.keys(params).sort().map(k => `${k}=${[].concat(params[k]).join(',')}`).join('&');
  }
  function remember(key, body) {
    cache.set(key, { at: now(), body });
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  }

  async function forward(hook, payload, timeoutMs) {
    const started = now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await fetchImpl(`${n8nBase}/webhook/${hook}`, {
        method: 'POST', signal: ctrl.signal, redirect: 'error',
        headers: { 'content-type': 'application/json', 'x-lifeos-gateway-secret': cfg.gatewayToN8nSecret },
        body: JSON.stringify({ ...payload, user: owner, gatewayVersion: VERSION })
      });
      const text = await r.text();
      let body = null;
      try { body = JSON.parse(text); } catch { body = null; }
      return { ok: true, status: r.status, body, ms: now() - started };
    } catch (e) {
      return { ok: false, timeout: e && e.name === 'AbortError', ms: now() - started };
    } finally {
      clearTimeout(timer);
    }
  }

  function readBody(req, max = BODY_MAX) {
    return new Promise(resolve => {
      const chunks = []; let size = 0, over = false;
      req.on('data', c => { size += c.length; if (size > max) over = true; else chunks.push(c); });
      req.on('end', () => resolve(over ? { tooLarge: true } : { text: Buffer.concat(chunks).toString('utf8') }));
      req.on('error', () => resolve({ error: true }));
    });
  }

  // A command result (contract §12) or a contract error is the only answer n8n may give.
  function commandAnswerOk(status, b) {
    if (!b || typeof b !== 'object') return false;
    if (typeof b.status === 'string' && RESULT_STATUS.has(b.status) && [200, 202, 409, 422].includes(status)) return true;
    return status >= 400 && status < 500 && b.error && typeof b.error.code === 'string';
  }

  function pruneIdem() {
    const cutoff = now() - IDEM_KEEP_MS;
    for (const [k, v] of idem) if (v.at < cutoff && !v.pending) idem.delete(k);
    while (idem.size > IDEM_MAX) idem.delete(idem.keys().next().value);
  }

  async function command(req, res, requestId, clientVersion) {
    if (req.method !== 'POST') return fail(res, 405, 'method_not_allowed', 'POST only', requestId, {}, { allow: 'POST' });
    if (limited('command')) return fail(res, 429, 'rate_limited', 'Too many requests', requestId, {}, { 'retry-after': '60' });
    if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) return fail(res, 415, 'unsupported_media_type', 'JSON bodies only', requestId);
    const raw = await readBody(req);
    if (raw.tooLarge) return fail(res, 413, 'body_too_large', 'Body over 64 KB', requestId);
    if (raw.error) return fail(res, 400, 'bad_json', 'The body could not be read', requestId);
    let body;
    try { body = JSON.parse(raw.text); } catch { return fail(res, 400, 'bad_json', 'Body is not valid JSON', requestId); }
    const key = String(req.headers['idempotency-key'] || '');
    if (!UUID4.test(key)) return fail(res, 400, 'invalid_args', 'Idempotency-Key must be a UUIDv4', requestId, { field: 'Idempotency-Key' });
    // Shape (schemas/v1/command-request.json)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(res, 400, 'invalid_args', 'Body must be a JSON object', requestId);
    const { command: name, args, expected, reason } = body;
    if (typeof name !== 'string' || !/^[a-z]+\.[A-Za-z]+$/.test(name)) return fail(res, 400, 'invalid_args', 'command is not valid', requestId, { field: 'command' });
    if (!args || typeof args !== 'object' || Array.isArray(args)) return fail(res, 400, 'invalid_args', 'args must be an object', requestId, { field: 'args' });
    if (expected !== null && expected !== undefined && (typeof expected !== 'object' || Array.isArray(expected))) return fail(res, 400, 'invalid_args', 'expected must be an object or null', requestId, { field: 'expected' });
    if (reason !== null && reason !== undefined && (typeof reason !== 'string' || reason.length > 500)) return fail(res, 400, 'invalid_args', 'reason must be text of 500 characters or fewer', requestId, { field: 'reason' });
    const payload = { command: name, args, expected: expected ?? null, reason: reason ?? null };
    const hash = crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');

    // Idempotency (contract §11): same key + same payload → stored result, replayed; different payload → 409.
    pruneIdem();
    const prior = idem.get(key);
    if (prior) {
      if (prior.hash !== hash) return fail(res, 409, 'idempotency_mismatch', 'This request key was already used for a different action', requestId);
      const done = prior.pending ? await prior.pending : prior;
      if (done && done.body) {
        log(`command ${name} replayed ${done.status} ${requestId}`);
        const replay = done.body.error ? done.body : { ...done.body, replayed: true, requestId };
        return send(res, done.status, replay, { 'x-request-id': requestId });
      }
      // The earlier attempt never got a usable answer: fall through and try again under the same key.
    }
    if (!cfg.gatewayToN8nSecret) return fail(res, 503, 'upstream_unavailable', 'The gateway is not configured to reach n8n yet', requestId);

    let settle;
    const entry = { at: now(), hash, pending: new Promise(r => { settle = r; }) };
    idem.set(key, entry);
    const out = await forward('api-command', { ...payload, idempotencyKey: key, requestId, clientVersion }, cfg.commandTimeoutMs || COMMAND_TIMEOUT_MS);
    const b = out.ok && out.body && typeof out.body === 'object' ? out.body : null;
    if (b && commandAnswerOk(out.status, b)) {
      const stored = { at: now(), hash, status: out.status, body: b };
      idem.set(key, stored); settle(stored);
      if (out.status === 200) cache.clear();
      log(`command ${name} ${out.status} ${b.status || b.error.code} ${out.ms}ms ${requestId}`);
      return send(res, out.status, b, { 'x-request-id': requestId });
    }
    // No usable answer: nothing is stored, so a retry with the same key runs again. n8n's commands are
    // idempotent (a record already in the asked-for state reads back as applied), so a retry is safe.
    idem.delete(key); settle(null);
    log(`command ${name} upstream ${out.ok ? out.status : out.timeout ? 'timeout' : 'error'} ${out.ms}ms ${requestId}`);
    if (out.ok === false && out.timeout) return fail(res, 503, 'upstream_timeout', 'The Life OS server took too long. Your change may or may not have been saved; refresh to check.', requestId);
    return fail(res, 503, 'upstream_unavailable', "The Life OS server couldn't answer", requestId);
  }

  // Session (contract 1.5): the gateway, not n8n, knows the VAPID public key.
  async function withPush(resource, status, body) {
    if (resource !== 'session' || status !== 200 || !body || typeof body !== 'object') return body;
    let enabled = pushReady && body.features?.push === true && !body.stale;
    if (enabled) {
      try { await db.query('SELECT id, endpoint FROM push_subscriptions WHERE user_id = $1 LIMIT 0', [userId]); }
      catch { enabled = false; log('push database unavailable'); }
    }
    return { ...body, features: { ...body.features, push: enabled }, push: enabled ? { vapidPublicKey: cfg.vapid.publicKey } : null };
  }

  function deviceLabel(ua) {
    ua = String(ua || '');
    const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : null;
    const br = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : null;
    return [os, br].filter(Boolean).join(' · ') || null;
  }

  // POST /api/v1/push/subscriptions (store or refresh this device's subscription), DELETE …/{id} (revoke).
  async function subscription(req, res, requestId, id) {
    if (limited('command')) return fail(res, 429, 'rate_limited', 'Too many requests', requestId, {}, { 'retry-after': '60' });
    if (!pushReady) return fail(res, 503, 'push_unavailable', 'Notifications are not set up on the server yet', requestId);
    if (id) {
      if (req.method !== 'DELETE') return fail(res, 405, 'method_not_allowed', 'DELETE only', requestId, {}, { allow: 'DELETE' });
      const r = await db.query('UPDATE push_subscriptions SET revoked_at = coalesce(revoked_at, now()) WHERE id = $1::uuid AND user_id = $2 RETURNING id', [id, userId]);
      if (!r.rows.length) return fail(res, 404, 'not_found', 'No such subscription', requestId);
      log(`push revoke 200 ${requestId}`);
      return send(res, 200, { status: 'revoked', id, requestId }, { 'x-request-id': requestId });
    }
    if (req.method !== 'POST') return fail(res, 405, 'method_not_allowed', 'POST only', requestId, {}, { allow: 'POST' });
    if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) return fail(res, 415, 'unsupported_media_type', 'JSON bodies only', requestId);
    const raw = await readBody(req, 4096);
    if (raw.tooLarge) return fail(res, 413, 'body_too_large', 'Body over 4 KB', requestId);
    let b;
    try { b = JSON.parse(raw.text); } catch { return fail(res, 400, 'bad_json', 'Body is not valid JSON', requestId); }
    const bad = field => fail(res, 400, 'invalid_args', `${field} is not valid`, requestId, { field });
    if (!b || typeof b !== 'object') return bad('body');
    const endpoint = typeof b.endpoint === 'string' ? b.endpoint : '';
    if (endpoint.length > 1000 || !webpush.pushHostAllowed(endpoint)) return bad('endpoint');
    const keys = b.keys && typeof b.keys === 'object' ? b.keys : {};
    if (b.refreshOnly !== undefined && typeof b.refreshOnly !== 'boolean') return bad('refreshOnly');
    if (!webpush.validKey(keys.p256dh)) return bad('keys.p256dh');
    if (!webpush.validAuth(keys.auth)) return bad('keys.auth');
    if (b.replaces !== undefined && b.replaces !== null && (typeof b.replaces !== 'string' || b.replaces.length > 1000)) return bad('replaces');
    
    if (b.refreshOnly === true) {
      const current = await db.query('SELECT id FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2 AND revoked_at IS NULL AND p256dh = $3 AND auth = $4', [endpoint, userId, keys.p256dh, keys.auth]);
      if (!current.rows.length) return fail(res, 404, 'not_found', 'Turn notifications on again', requestId);
      return send(res, 200, { status: 'refreshed', id: current.rows[0].id, requestId });
    }
    const r = await db.query(
      `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, device_label) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (endpoint) DO UPDATE SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth,
         device_label = coalesce(EXCLUDED.device_label, push_subscriptions.device_label), revoked_at = NULL, failure_count = 0
       WHERE push_subscriptions.user_id = EXCLUDED.user_id
       RETURNING id, (xmax = 0) AS created`,
      [userId, endpoint, keys.p256dh, keys.auth, deviceLabel(req.headers['user-agent'])]);
    const row = r.rows[0];
    if (!row) return bad('endpoint');
    if (b.replaces && b.replaces !== endpoint) await db.query('UPDATE push_subscriptions SET revoked_at = coalesce(revoked_at, now()) WHERE endpoint = $1 AND user_id = $2', [b.replaces, userId]);
    log(`push subscribe ${row.created ? 201 : 200} ${requestId}`);
    return send(res, row.created ? 201 : 200, { status: row.created ? 'created' : 'refreshed', id: row.id, requestId }, { 'x-request-id': requestId });
  }

  // POST /internal/deliver (n8n's push adapter). n8n decides whether to send; this only sends and reports.
  async function deliver(req, res) {
    if (req.method !== 'POST') return send(res, 405, { error: { code: 'method_not_allowed', message: 'POST only' } });
    const raw = await readBody(req, 4096);
    let b = null;
    try { b = raw.tooLarge ? null : JSON.parse(raw.text); } catch { b = null; }
    if (!b || typeof b !== 'object') return send(res, 400, { error: { code: 'bad_json', message: 'Body is not valid JSON' } });
    const text = typeof b.text === 'string' ? b.text : '';
    if (text.length > 120 || !PUSH_ALLOWED.some(re => re.test(text))) { log('internal deliver 422 text_not_allowed'); return send(res, 422, { error: { code: 'text_not_allowed', message: 'Push text must be one of the fixed phrases' } }); }
    const outboxId = typeof b.outboxId === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(b.outboxId) ? b.outboxId : null;
    if (!outboxId) return send(res, 400, { error: { code: 'invalid_args', message: 'outboxId must be a uuid', field: 'outboxId' } });
    const route = PUSH_ROUTES.has(b.route) ? b.route : 'today';
    if (!pushReady) return send(res, 503, { error: { code: 'push_unavailable', message: `Push is not set up: ${vapidProblem || 'no database'}` } });
    const startedAt = Date.now();
    const subs = (await db.query('SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at', [userId])).rows;
    const results = [];
    const deadline = startedAt + 18000;
    for (let offset = 0; offset < subs.length; offset += 4) {
      const remaining = deadline - Date.now();
      results.push(...await Promise.all(subs.slice(offset, offset + 4).map(s =>
        remaining < 1 ? { ok: false, gone: false, status: 'timeout' } : webpush.send(s, { title: 'Future Self', body: text, route, tag: `lifeos-${outboxId.slice(0, 8)}` }, cfg.vapid, { fetchImpl: pushFetch, timeoutMs: Math.min(remaining, 10000) }))));
    }
    const sent = results.filter(r => r.ok).length;
    const revoked = results.filter(r => r.gone).length;
    const failed = results.length - sent - revoked;
    for (let i = 0; i < subs.length; i++) {
      const r = results[i];
      if (Date.now() - startedAt >= 18000) { r.trackingFailed = true; continue; }
      try {
        if (r.ok) { await db.query('UPDATE push_subscriptions SET last_success_at = now(), failure_count = 0 WHERE id = $1::uuid', [subs[i].id]); }
        else if (r.gone) { await db.query('UPDATE push_subscriptions SET revoked_at = now(), failure_count = least(32000, failure_count + 1) WHERE id = $1::uuid', [subs[i].id]); }
        else { await db.query('UPDATE push_subscriptions SET failure_count = least(failure_count + 1, 32000) WHERE id = $1::uuid', [subs[i].id]); }
      } catch { log('push outcome persistence failed'); results[i].trackingFailed = true; }
    }
    log(`internal deliver 200 devices=${subs.length} sent=${sent} failed=${failed} revoked=${revoked}`);
    return send(res, 200, { devices: subs.length, sent, failed, revoked, ...(results.some(x => x.trackingFailed) ? { trackingFailed: true } : {}), statuses: results.map(r => r.status) });
  }

  async function api(req, res, url, requestId) {
    const sub = url.pathname.slice('/api/v1/'.length);
    // Same-origin checks (contract §2)
    // Browsers state the relationship in Sec-Fetch-Site; that is the primary check. Where it is absent (old
    // browsers, scripts), an Origin header must name this host (Host, or X-Forwarded-Host if Serve sets it).
    const site = req.headers['sec-fetch-site'];
    if (site && site !== 'same-origin' && site !== 'none') return fail(res, 403, 'origin_mismatch', 'Cross-site requests are refused', requestId);
    const origin = req.headers.origin;
    if (origin) {
      let oh = null;
      try {
        const source = new URL(origin);
        if (source.origin === origin && (source.protocol === 'https:' ||
            (source.protocol === 'http:' && /^(127\.0\.0\.1|localhost)$/.test(source.hostname)))) oh = source.host;
      } catch { oh = null; }
      const hosts = [req.headers['x-forwarded-host'], req.headers.host].filter(Boolean).map(h => String(h).toLowerCase());
      if (!oh || !hosts.includes(oh)) return fail(res, 403, 'origin_mismatch', 'Cross-origin requests are refused', requestId);
    }
    const clientHeader = req.headers['x-lifeos-client'];
    const v = parseVersion(clientHeader);
    if (!v) return fail(res, 403, 'client_header_missing', 'X-LifeOS-Client header is required', requestId);
    if (olderThan(v, MIN_CLIENT)) return fail(res, 403, 'client_outdated', 'This version of the app is too old. Reload to update.', requestId);

    if (sub === 'commands') return command(req, res, requestId, String(clientHeader).slice(0, 40));
    const sm = SUB_PATH.exec(sub);
    if (sm) return subscription(req, res, requestId, sm[1] || null);
    if (req.method !== 'GET') return fail(res, 405, 'method_not_allowed', 'GET only', requestId, {}, { allow: 'GET' });
    if (!RESOURCE_RE.test(sub)) return fail(res, 404, 'not_found', 'No such resource', requestId);
    if (limited('read')) return fail(res, 429, 'rate_limited', 'Too many requests', requestId, {}, { 'retry-after': '60' });

    const params = {};
    for (const [k, val] of url.searchParams) {
      if (!PARAMS.has(k) || val.length > 200) return fail(res, 400, 'invalid_args', `Query parameter ${k} is not allowed`, requestId, { field: k });
      params[k] = params[k] === undefined ? val : [].concat(params[k], val);
    }
    if (!cfg.gatewayToN8nSecret) return fail(res, 503, 'upstream_unavailable', 'The gateway is not configured to reach n8n yet', requestId);

    const key = cacheKey(sub, params);
    const out = await forward('api-read', { resource: sub, params, requestId, clientVersion: String(clientHeader).slice(0, 40) }, cfg.readTimeoutMs || READ_TIMEOUT_MS);
    // Only contract-shaped answers pass through: an envelope (200, schemaVersion) or a contract error (4xx, error.code).
    // Anything else, such as n8n's own "webhook not registered" 404 or "Authorization data is wrong!" 403, counts as n8n failing.
    const b = out.ok && out.body && typeof out.body === 'object' ? out.body : null;
    const good = b && ((out.status === 200 && typeof b.schemaVersion === 'string')
      || (out.status >= 400 && out.status < 500 && b.error && typeof b.error.code === 'string'));
    if (good) {
      if (out.status === 200 && out.body.schemaVersion) remember(key, out.body);
      return send(res, out.status, await withPush(sub, out.status, out.body), { 'x-request-id': requestId });
    }
    // n8n failed or timed out: serve the last good copy, marked stale (contract §4), else 503.
    const hit = cache.get(key);
    if (hit && now() - hit.at < STALE_KEEP_MS) {
      const age = Math.round((now() - hit.at) / 1000);
      const warnings = [...(Array.isArray(hit.body.warnings) ? hit.body.warnings.filter(w => w && w.code !== 'stale_cache') : []),
        { code: 'stale_cache', message: 'The server could not refresh this; showing the last good copy' }];
      return send(res, 200, await withPush(sub, 200, { ...hit.body, stale: true, cacheAgeSeconds: age, warnings }), { 'x-request-id': requestId });
    }
    if (out.ok === false && out.timeout) return fail(res, 503, 'upstream_timeout', 'The Life OS server took too long', requestId);
    return fail(res, 503, 'upstream_unavailable', "The Life OS server couldn't answer", requestId);
  }

  function serveStatic(req, res, pathname) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { ...BASE_HEADERS, allow: 'GET, HEAD' }); return res.end();
    }
    let rel;
    try { rel = decodeURIComponent(pathname); } catch { res.writeHead(400, BASE_HEADERS); return res.end(); }
    if (rel.includes('\0') || rel.split('/').some(seg => seg.startsWith('.') && seg !== '')) { res.writeHead(404, BASE_HEADERS); return res.end(); }
    let file = path.resolve(staticRoot, '.' + path.posix.normalize('/' + rel));
    if (file !== staticRoot && !file.startsWith(staticRoot + path.sep)) { res.writeHead(404, BASE_HEADERS); return res.end(); }
    try { if (fs.statSync(file).isDirectory()) file = path.join(file, 'index.html'); } catch { /* not found yet */ }
    if (!fs.existsSync(file) && !path.extname(file)) file = path.join(staticRoot, 'index.html');   // app-shell fallback
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) { res.writeHead(404, { ...BASE_HEADERS, 'content-type': 'text/plain; charset=utf-8' }); return res.end('Not found'); }
      const etag = `"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
      const type = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
      // no-cache everywhere: the browser revalidates (cheap 304s), so a new release is never hidden behind
      // an HTTP cache when the service worker installs it.
      const headers = { ...BASE_HEADERS, 'content-type': type, 'cache-control': 'no-cache', etag };
      if (type.startsWith('text/html')) headers['content-security-policy'] = CSP;
      if (path.basename(file) === 'sw.js') headers['service-worker-allowed'] = '/';
      if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
      res.writeHead(200, { ...headers, 'content-length': st.size });
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    });
  }

  const publicHandler = async (req, res) => {
    const started = now();
    const requestId = crypto.randomUUID();
    let url;
    try { url = new URL(req.url, 'http://gateway'); } catch { res.writeHead(400, BASE_HEADERS); return res.end(); }
    const pathname = url.pathname;
    if (pathname === '/healthz') return send(res, 200, { status: 'ok', version: VERSION });
    // Identity: set by Tailscale Serve, which strips any copy a client sends. Nothing else reaches this listener.
    const login = String(req.headers['tailscale-user-login'] || '').trim().toLowerCase();
    const isApi = pathname.startsWith('/api/');
    if (!login || login !== owner) {
      log(`public ${login ? 403 : 401} ${req.method} ${isApi ? '(api)' : '(static)'} login=${login ? 'other' : 'none'}`);
      if (isApi) return login ? fail(res, 403, 'not_owner', "This Tailscale account isn't the owner", requestId) : fail(res, 401, 'not_on_tailnet', 'No Tailscale identity on this request', requestId);
      res.writeHead(login ? 403 : 401, { ...BASE_HEADERS, 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(login ? "This Tailscale account isn't the owner of Future Self.\n" : 'Connect Tailscale to open Future Self.\n');
    }
    if (pathname.startsWith('/internal') || pathname === '/whoami') { res.writeHead(404, BASE_HEADERS); return res.end(); }   // no identity echo (gate 6b)
    if (pathname === '/api/v1' || pathname.startsWith('/api/v1/')) {
      try { await api(req, res, url, requestId); }
      catch (e) { if (!res.headersSent) fail(res, 503, 'upstream_unavailable', 'Gateway error', requestId); log(`api error ${requestId}`); }
      log(`api ${res.statusCode} ${req.method} ${now() - started}ms ${requestId}`);
      return;
    }
    if (isApi) return fail(res, 404, 'not_found', 'No such API version', requestId);
    return serveStatic(req, res, pathname);
  };

  const internalHandler = async (req, res) => {
    let pathname;
    try { pathname = new URL(req.url, 'http://gateway').pathname; } catch { res.writeHead(400); return res.end(); }
    if (!pathname.startsWith('/internal/')) return send(res, 404, { error: { code: 'not_found', message: 'Not found' } });
    if (!cfg.internalKey || !sameSecret(req.headers['x-lifeos-internal-key'] || '', cfg.internalKey)) {
      log(`internal 401 ${req.method}`);
      return send(res, 401, { error: { code: 'unauthorized', message: 'Unauthorized' } });
    }
     if (pathname === '/internal/ping') {
      let push = vapidProblem || 'no database';
      if (pushReady) {
        try { await db.query('SELECT id, endpoint FROM push_subscriptions WHERE user_id = $1 LIMIT 0', [userId]); push = 'ready'; }
        catch { push = 'database unavailable'; }
      }
      return send(res, 200, { status: 'ok', version: VERSION, push });
    }
    if (pathname === '/internal/deliver') {
      try { return await deliver(req, res); }
      catch (e) { log(`internal deliver error`); if (!res.headersSent) return send(res, 503, { error: { code: 'push_error', message: 'Delivery failed on the gateway' } }); return; }
    }
    return send(res, 404, { error: { code: 'not_found', message: 'Not found' } });
  };

  return { publicHandler, internalHandler, cache, pushReady, vapidProblem };
}

module.exports = { createGateway, VERSION, CONTRACT };

if (require.main === module) {
  const must = name => { const v = process.env[name]; if (!v) { console.error(`lifeos-gateway: missing ${name}`); process.exit(1); } return v; };
  const cfg = {
    ownerLogin: must('LIFEOS_OWNER_LOGIN'),
    internalKey: must('N8N_TO_GATEWAY_SECRET'),
    gatewayToN8nSecret: process.env.GATEWAY_TO_N8N_SECRET || '',
    n8nBaseUrl: process.env.N8N_BASE_URL || 'http://n8n:5678',
    staticDir: process.env.STATIC_DIR || '/srv/pwa',
    userId: process.env.LIFEOS_USER_ID || 'owner',
    vapid: { publicKey: process.env.VAPID_PUBLIC_KEY || '', privateKey: process.env.VAPID_PRIVATE_KEY || '', subject: process.env.VAPID_SUBJECT || '' }
  };
  const dbPassword = process.env.PGPASSWORD || process.env.LIFEOS_GATEWAY_DB_PASSWORD || '';
  if (dbPassword) {
    cfg.db = require('./pg.js').createPool({ host: process.env.PGHOST || 'postgres', port: process.env.PGPORT || 5432,
      user: process.env.PGUSER || 'lifeos_gateway', password: dbPassword, database: process.env.PGDATABASE || 'lifeos' });
  }
  const PUBLIC_ADDR = must('PUBLIC_ADDR'), INTERNAL_ADDR = must('INTERNAL_ADDR');
  const PUBLIC_PORT = Number(process.env.PUBLIC_PORT || 8787), INTERNAL_PORT = Number(process.env.INTERNAL_PORT || 8788);
  const gw = createGateway(cfg);
  if (!gw.pushReady) console.warn(`push not ready: ${gw.vapidProblem || 'no database password (PGPASSWORD or LIFEOS_GATEWAY_DB_PASSWORD)'}; reads and commands work, notifications answer 503`);
  else cfg.db.query('SELECT count(*)::int AS n FROM push_subscriptions WHERE revoked_at IS NULL').then(r => console.log(`push ready: ${r.rows[0].n} active subscription(s)`), e => console.error('push database check failed'));
  const publicServer = http.createServer(gw.publicHandler);
  const internalServer = http.createServer(gw.internalHandler);
  for (const s of [publicServer, internalServer]) {
    s.headersTimeout = 10_000;
    s.requestTimeout = 30_000;
    s.on('error', e => { console.error('listener error:', e.message); process.exit(1); });
  }
  publicServer.listen(PUBLIC_PORT, PUBLIC_ADDR, () => console.log(`lifeos-gateway ${VERSION} public listener ${PUBLIC_ADDR}:${PUBLIC_PORT}`));
  internalServer.listen(INTERNAL_PORT, INTERNAL_ADDR, () => console.log(`internal listener ${INTERNAL_ADDR}:${INTERNAL_PORT}`));
  if (!cfg.gatewayToN8nSecret) console.warn('GATEWAY_TO_N8N_SECRET not set: /api answers 503 until it is');

  // Self-ping to the gateway's own healthchecks.io check, every 5 minutes (as the placeholder did).
  const HC_URL = process.env.GATEWAY_HC_PING_URL || '';
  if (HC_URL) {
    const ping = () => fetch(HC_URL, { signal: AbortSignal.timeout(10_000) })
      .then(r => { if (!r.ok) console.error(`healthchecks ping: HTTP ${r.status}`); })
      .catch(() => console.error('healthchecks ping failed'));
    ping();
    setInterval(ping, 5 * 60 * 1000);
  } else {
    console.warn('GATEWAY_HC_PING_URL not set: no healthchecks ping');
  }

  const shutdown = () => { publicServer.close(); internalServer.close(); if (cfg.db) cfg.db.end(); setTimeout(() => process.exit(0), 2000).unref(); };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
