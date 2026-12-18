// Mock Life OS gateway for development and contract tests (contract §2, §17). Synthetic data only.
// Serves the PWA in API mode plus /api/v1 with the gateway's transport rules: X-LifeOS-Client header,
// same-origin checks, JSON bodies, size limit, Idempotency-Key, no-store. Identity is simulated, as if
// Tailscale Serve had set it: anything a client sends in Tailscale-User-Login is ignored.
//
//   npm run mock                         → http://localhost:4174 (API mode, default scenario)
//   node tools/mock-gateway.mjs --scenario=empty|nulls|xss|errors|stale|unverified --identity=owner|none|stranger --latency=300
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveStatic } from './serve.mjs';
import { createFakeBackend } from '../src/fakebackend.js';
import { localToday } from '../src/format.js';

const OWNER = 'owner@example.com';

export function createMockGateway({ scenario = 'default', identity = 'owner', latencyMs = 0, today = localToday() } = {}) {
  let backend = createFakeBackend({ today, scenario });
  const opts = { scenario, identity, latencyMs };
  const log = [];

  const send = (res, status, body, extra = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
    res.end(JSON.stringify(body));
  };
  const err = (res, status, code, message, extra = {}) => send(res, status, { error: { code, message, field: null, current: null, retryable: status === 503, requestId: `mock-${Date.now().toString(36)}`, ...extra } });

  async function readBody(req, limit = 64 * 1024) {
    const chunks = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > limit) return { tooLarge: true }; chunks.push(c); }
    return { text: Buffer.concat(chunks).toString('utf8') };
  }

  async function api(req, res, url) {
    // Transport rules (contract §2)
    const host = req.headers.host;
    const origin = req.headers.origin;
    if (origin && origin !== `http://${host}` && origin !== `https://${host}`) return err(res, 403, 'origin_mismatch', 'Cross-origin requests are refused');
    const site = req.headers['sec-fetch-site'];
    if (site && !['same-origin', 'none'].includes(site)) return err(res, 403, 'origin_mismatch', 'Cross-site requests are refused');
    if (!/^pwa\/\d+\.\d+\.\d+/.test(String(req.headers['x-lifeos-client'] || ''))) return err(res, 403, 'client_header_missing', 'X-LifeOS-Client header is required');
    if (opts.identity === 'none') return err(res, 401, 'not_on_tailnet', 'No Tailscale identity on this request');
    if (opts.identity !== 'owner') return err(res, 403, 'not_owner', "This Tailscale account isn't the owner");
    if (opts.latencyMs) await new Promise(r => setTimeout(r, opts.latencyMs));

    const path = url.pathname.replace(/^\/api\/v1\/?/, '');
    if (req.method === 'GET' && path === 'session') { const s = backend.session(); s.user.login = OWNER; return send(res, 200, s); }
    if (req.method === 'GET' && path.startsWith('views/')) {
      const params = {};
      for (const [k, v] of url.searchParams) params[k] = params[k] === undefined ? v : [].concat(params[k], v);
      const out = backend.read(path, params);
      return send(res, out.status, out.body);
    }
    if (path === 'commands') {
      if (req.method !== 'POST') return err(res, 405, 'method_not_allowed', 'POST only');
      if (!String(req.headers['content-type'] || '').startsWith('application/json')) return err(res, 415, 'unsupported_media_type', 'JSON bodies only');
      const b = await readBody(req);
      if (b.tooLarge) return err(res, 413, 'body_too_large', 'Body over 64 KB');
      let body;
      try { body = JSON.parse(b.text || 'null'); } catch { return err(res, 400, 'bad_json', 'Body is not valid JSON'); }
      const key = String(req.headers['idempotency-key'] || '');
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key)) return err(res, 400, 'invalid_args', 'Idempotency-Key must be a UUIDv4', { field: 'Idempotency-Key' });
      log.push({ at: Date.now(), key, command: body?.command });
      const out = backend.command(body, key);
      return send(res, out.status, out.body);
    }
    return err(res, 404, 'not_available', 'Not available yet');
  }

  async function control(req, res, url) {
    if (url.pathname === '/__mock/state') return send(res, 200, { ...opts, commands: log });
    if (url.pathname === '/__mock/reset') {
      for (const k of ['scenario', 'identity']) if (url.searchParams.get(k)) opts[k] = url.searchParams.get(k);
      if (url.searchParams.get('latency')) opts.latencyMs = Number(url.searchParams.get('latency')) || 0;
      backend = createFakeBackend({ today, scenario: opts.scenario });
      log.length = 0;
      return send(res, 200, { ok: true, ...opts });
    }
    return err(res, 404, 'not_found', 'No such control');
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    try {
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      if (url.pathname.startsWith('/__mock/')) return await control(req, res, url);
      if (url.pathname === '/src/config.js') {
        // The server's copy of the config: API mode. (The repository default stays demo.)
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
        return res.end(`export const APP_CONFIG = Object.freeze({ mode: 'api', apiBase: '/api/v1', clientVersion: '0.2.0', contractMajor: 1, readTimeoutMs: 15000, commandTimeoutMs: 30000, timezone: 'Europe/London', locale: 'en-GB', applicationName: 'Future Self' });\n`);
      }
      if (!(await serveStatic(req, res))) res.writeHead(404).end('Not found');
    } catch (e) {
      if (!res.headersSent) err(res, 500, 'internal', 'Mock gateway error');
    }
  });
  return { server, log, opts };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = n => process.argv.find(a => a.startsWith(`--${n}=`))?.split('=')[1];
  const port = Number(arg('port') || process.env.PORT || 4174);
  const { server } = createMockGateway({ scenario: arg('scenario') || 'default', identity: arg('identity') || 'owner', latencyMs: Number(arg('latency') || 0) });
  server.listen(port, '127.0.0.1', () => console.log(`Future Self against the mock gateway (API mode, synthetic data) → http://localhost:${port}`));
}
