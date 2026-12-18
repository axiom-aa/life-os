/**
 * Demo mode: the same contract as the API client, answered in this browser from synthetic data.
 * Demo state (synthetic only) is kept in localStorage so a reload keeps your demo changes.
 * Real API data is never stored anywhere in the browser (contract §2); this applies to demo data only.
 */
import { createFakeBackend } from './fakebackend.js';
import { ApiError, checkEnvelope } from './api.js';
import { localToday } from './format.js';

const KEY = 'future-self-demo-v2';

export function createDemoClient({ storage = globalThis.localStorage, latencyMs = 250 } = {}) {
  let saved = null;
  try { saved = JSON.parse(storage?.getItem(KEY) || 'null'); } catch { saved = null; }
  if (saved && saved.version !== 2) saved = null;
  let backend = createFakeBackend({ today: localToday(), state: saved, sessionOverrides: { demo: true } });

  const persist = () => { try { storage?.setItem(KEY, JSON.stringify({ version: 2, ...backend.snapshot() })); } catch { /* private mode */ } };
  const wait = () => new Promise(r => setTimeout(r, latencyMs));
  const fail = ({ status, body }) => {
    const e = body?.error || {};
    return new ApiError({ status, code: e.code, message: e.message, field: e.field, current: e.current, retryable: e.retryable, requestId: e.requestId, body });
  };

  return {
    kind: 'demo',
    async session() { await wait(); return backend.session(); },
    async read(resource, params = {}) {
      await wait();
      const out = backend.read(resource, params);
      if (out.status >= 400) throw fail(out);
      return checkEnvelope(out.body, resource);
    },
    async command(payload, key) {
      await wait();
      const out = backend.command(payload, key);
      persist();
      if (out.body?.status) return out.body;
      throw fail(out);
    },
    reset() {
      try { storage?.removeItem(KEY); } catch { /* ignore */ }
      backend = createFakeBackend({ today: localToday(), sessionOverrides: { demo: true } });
    }
  };
}
