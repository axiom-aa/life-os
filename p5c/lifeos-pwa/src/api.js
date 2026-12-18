/**
 * API client for the Life OS gateway (contract v1, claude/Life_OS_PWA_API_Contract_v1.md).
 * Same origin only. No cookies, tokens or secrets: identity comes from Tailscale Serve at the gateway.
 * Nothing returned here is ever written to localStorage, IndexedDB or the Cache API (contract §2).
 */
import { APP_CONFIG } from './config.js';

export class ApiError extends Error {
  constructor({ status = 0, code = 'unknown', message = 'Request failed', field = null, current = null, retryable = false, requestId = null, body = null } = {}) {
    super(message);
    Object.assign(this, { name: 'ApiError', status, code, field, current, retryable, requestId, body });
  }
  /** The states that replace the whole app rather than one view (contract §2, §18). */
  get connection() {
    if (this.status === 401) return 'not_on_tailnet';
    if (this.status === 403 && this.code === 'not_owner') return 'not_owner';
    if (this.code === 'client_outdated' || this.code === 'schema_unsupported') return 'outdated';
    return null;
  }
}

const MESSAGES = {
  not_on_tailnet: 'Connect Tailscale on this device, then try again.',
  not_owner: "This device's Tailscale account isn't the owner's.",
  client_outdated: 'This version of the app is too old. Reload to update.',
  rate_limited: 'Too many requests. Wait a moment and try again.',
  upstream_unavailable: "The Life OS server couldn't reach its data. Try again.",
  upstream_timeout: 'The server took too long. Try again: a repeated action is safe.',
  network: "Couldn't reach the Life OS server. Check Tailscale and try again.",
  timeout: 'The request timed out. Try again: a repeated action is safe.'
};

function majorOf(v) {
  const m = /^(\d+)(?:\.|$)/.exec(String(v ?? ''));
  return m ? Number(m[1]) : null;
}

/** Checks the read envelope (contract §4). Throws for an unusable response; unknown fields are ignored (§18). */
export function checkEnvelope(body, resource) {
  if (!body || typeof body !== 'object') throw new ApiError({ code: 'bad_response', message: 'The server sent an unreadable response.' });
  if (majorOf(body.schemaVersion) !== APP_CONFIG.contractMajor) {
    throw new ApiError({ code: 'schema_unsupported', message: `This app understands data version ${APP_CONFIG.contractMajor}.x; the server sent ${String(body.schemaVersion)}. Reload to update.` });
  }
  // Contract 1.5: before the day's first briefing, a successful Today envelope explicitly carries null.
  if (resource === 'views/today' && body.resource === 'today' && body.data === null && Array.isArray(body.warnings) && body.warnings.some(w => w?.code === 'no_briefing')) return body;
  if (!body.data || typeof body.data !== 'object' || Array.isArray(body.data)) {
    throw new ApiError({ code: 'bad_response', message: `The server's ${resource} response had no data.` });
  }
  return body;
}

export function uuid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const b = globalThis.crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function createApiClient({ base = APP_CONFIG.apiBase, fetchImpl = globalThis.fetch?.bind(globalThis), clientVersion = APP_CONFIG.clientVersion } = {}) {
  const headers = extra => ({ 'X-LifeOS-Client': `pwa/${clientVersion}`, Accept: 'application/json', ...extra });

  async function send(path, { method = 'GET', body, timeoutMs, extraHeaders = {} }) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let res;
    try {
      res = await fetchImpl(base + path, {
        method, credentials: 'omit', cache: 'no-store', redirect: 'error', signal: ctrl.signal,
        headers: headers(body !== undefined ? { 'Content-Type': 'application/json', ...extraHeaders } : extraHeaders),
        body: body !== undefined ? JSON.stringify(body) : undefined
      });
    } catch (err) {
      const timedOut = err?.name === 'AbortError';
      throw new ApiError({ code: timedOut ? 'timeout' : 'network', message: MESSAGES[timedOut ? 'timeout' : 'network'], retryable: true });
    } finally {
      clearTimeout(timer);
    }
    let json = null;
    const text = await res.text().catch(() => '');
    if (text) { try { json = JSON.parse(text); } catch { json = null; } }
    return { res, json };
  }

  function errorFrom(res, json) {
    const e = json && typeof json.error === 'object' ? json.error : {};
    const code = typeof e.code === 'string' ? e.code : (res.status === 401 ? 'not_on_tailnet' : `http_${res.status}`);
    return new ApiError({
      status: res.status, code,
      message: typeof e.message === 'string' && e.message ? e.message : (MESSAGES[code] || `The server answered ${res.status}.`),
      field: e.field ?? null, current: e.current ?? null,
      retryable: e.retryable === true || res.status === 503 || res.status === 429,
      requestId: typeof e.requestId === 'string' ? e.requestId : res.headers?.get?.('X-Request-Id') ?? null,
      body: json
    });
  }

  return {
    kind: 'api',

    async session() {
      const { res, json } = await send('/session', { timeoutMs: APP_CONFIG.readTimeoutMs });
      if (!res.ok) throw errorFrom(res, json);
      if (!json || majorOf(json.schemaVersion) !== APP_CONFIG.contractMajor) {
        throw new ApiError({ code: 'schema_unsupported', message: 'The server speaks a newer version of the Life OS API. Reload to update.' });
      }
      return json;
    },

    /** GET a view resource, e.g. read('views/goals'), read('views/tasks', { status: ['Next'] }). */
    async read(resource, params = {}) {
      const q = new URLSearchParams();
      for (const [k, v] of Object.entries(params)) {
        for (const one of Array.isArray(v) ? v : [v]) if (one !== undefined && one !== null && one !== '') q.append(k, String(one));
      }
      const path = `/${resource.split('/').map(encodeURIComponent).join('/')}${q.toString() ? `?${q}` : ''}`;
      const { res, json } = await send(path, { timeoutMs: APP_CONFIG.readTimeoutMs });
      if (!res.ok) throw errorFrom(res, json);
      return checkEnvelope(json, resource);
    },

    /**
     * POST a command (contract §11). `key` is the intent's Idempotency-Key: the same key is reused on every retry.
     * Resolves with the result object (§12) for 200/202 and for result-shaped 409/422 answers; throws ApiError otherwise.
     */
    async command({ command, args = {}, expected = null, reason = null }, key) {
      if (!key) throw new ApiError({ code: 'no_idempotency_key', message: 'Internal error: command without an idempotency key.' });
      const { res, json } = await send('/commands', {
        method: 'POST', timeoutMs: APP_CONFIG.commandTimeoutMs,
        body: { command, args, expected, reason }, extraHeaders: { 'Idempotency-Key': key }
      });
      if (json && typeof json.status === 'string' && !json.error) return json;
      throw errorFrom(res, json);
    }
  };
}
