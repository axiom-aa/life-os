// Contract tests against the mock gateway (contract §17). Synthetic data only.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createMockGateway } from '../tools/mock-gateway.mjs';
import { createApiClient, ApiError } from '../src/api.js';
import { IDS } from '../src/fixtures.js';
import { validate } from './lib/schema.js';

let mock, base;
before(async () => {
  mock = createMockGateway();
  await new Promise(r => mock.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${mock.server.address().port}`;
});
after(() => new Promise(r => mock.server.close(r)));

const reset = (q = '') => fetch(`${base}/__mock/reset?${q}`).then(r => r.json());
const H = { 'X-LifeOS-Client': 'pwa/0.2.0' };
const client = () => createApiClient({ base: `${base}/api/v1`, fetchImpl: fetch });
const TASK = 'aaaaaaaa-0000-4000-8000-000000000501';
const RESOURCES = ['views/goals', `views/goals/${IDS.goalApp}`, `views/goals/${IDS.goalRun}`, `views/goals/${IDS.goalBake}`, 'views/tasks', 'views/projects', 'views/decisions', 'views/inbox'];
const SCHEMA_FOR = r => (r.startsWith('views/goals/') ? 'goal-detail.json' : `${r.split('/')[1]}.json`);

test('1. every response validates against schemas/v1 (default and all-null scenarios)', async () => {
  for (const scenario of ['default', 'nulls', 'empty', 'stale']) {
    await reset(`scenario=${scenario}&identity=owner`);
    const s = await client().session();
    assert.deepEqual(validate(s, 'session.json'), [], `session (${scenario})`);
    for (const r of RESOURCES) {
      const res = await fetch(`${base}/api/v1/${r}`, { headers: H });
      const body = await res.json();
      if (scenario === 'empty' && r.startsWith('views/goals/')) { assert.equal(res.status, 404); assert.deepEqual(validate(body, 'error.json'), []); continue; }
      assert.equal(res.status, 200, `${r} (${scenario})`);
      assert.deepEqual(validate(body, 'envelope.json'), [], `${r} envelope (${scenario})`);
      assert.deepEqual(validate(body.data, SCHEMA_FOR(r)), [], `${r} data (${scenario})`);
    }
  }
});

test('5. same Idempotency-Key twice → one write, second replayed; different payload → 409 idempotency_mismatch', async () => {
  await reset('scenario=default&identity=owner');
  const c = client();
  const key = crypto.randomUUID();
  const payload = { command: 'task.complete', args: { taskId: TASK, actualMinutes: 30 }, expected: { status: 'Next', actualMinutes: null }, reason: null };
  assert.deepEqual(validate(payload, 'command-request.json'), []);
  const first = await c.command(payload, key);
  const second = await c.command(payload, key);
  assert.equal(first.status, 'applied'); assert.equal(first.replayed, false);
  assert.equal(second.status, 'applied'); assert.equal(second.replayed, true);
  assert.deepEqual(validate(first, 'command-result.json'), []);
  await assert.rejects(() => c.command({ ...payload, args: { taskId: TASK, actualMinutes: 45 } }, key), e => e instanceof ApiError && e.status === 409 && e.code === 'idempotency_mismatch');
  const tasks = (await c.read('views/tasks')).data.tasks;
  assert.equal(tasks.find(t => t.ref.id === TASK).actualMinutes, 30, 'one write only');
});

test('6. expected mismatch → 409 stale, nothing written', async () => {
  await reset('scenario=default&identity=owner');
  const c = client();
  await assert.rejects(() => c.command({ command: 'task.complete', args: { taskId: TASK, actualMinutes: null }, expected: { status: 'Waiting', actualMinutes: null }, reason: null }, crypto.randomUUID()),
    e => e.status === 409 && e.code === 'stale' && e.current?.status === 'Next');
  const t = (await c.read('views/tasks')).data.tasks.find(x => x.ref.id === TASK);
  assert.equal(t.status, 'Next');
});

test('7. required reason left empty → 422 reason_required (decision Modified, inbox clarify)', async () => {
  await reset('scenario=default&identity=owner');
  const c = client();
  await assert.rejects(() => c.command({ command: 'decision.answer', args: { rowId: IDS.decPlan, decision: 'Modified', reasoning: '   ' }, expected: { status: 'Awaiting You' }, reason: null }, crypto.randomUUID()),
    e => e.status === 422 && e.code === 'reason_required');
  await assert.rejects(() => c.command({ command: 'inbox.clarify', args: { itemId: IDS.inbox1, note: '' }, expected: { status: 'New' }, reason: null }, crypto.randomUUID()),
    e => e.status === 422 && e.code === 'reason_required');
  const ok = await c.command({ command: 'decision.answer', args: { rowId: IDS.decPlan, decision: 'Accepted', reasoning: null }, expected: { status: 'Awaiting You' }, reason: null }, crypto.randomUUID());
  assert.equal(ok.status, 'recorded'); assert.equal(ok.verified, true); assert.match(ok.next, /15 minutes/);
});

test('8. read-back mismatch → result status unverified', async () => {
  await reset('scenario=unverified&identity=owner');
  const r = await client().command({ command: 'task.complete', args: { taskId: TASK, actualMinutes: null }, expected: null, reason: null }, crypto.randomUUID());
  assert.equal(r.status, 'unverified'); assert.equal(r.verified, false);
});

test('10. no X-LifeOS-Client → 403; cross-origin → 403; no identity → 401; stranger → 403 not_owner', async () => {
  await reset('scenario=default&identity=owner');
  let res = await fetch(`${base}/api/v1/views/goals`);
  assert.equal(res.status, 403); assert.equal((await res.json()).error.code, 'client_header_missing');
  res = await fetch(`${base}/api/v1/views/goals`, { headers: { ...H, Origin: 'https://evil.example' } });
  assert.equal(res.status, 403); assert.equal((await res.json()).error.code, 'origin_mismatch');
  res = await fetch(`${base}/api/v1/views/goals`, { headers: { ...H, 'Sec-Fetch-Site': 'cross-site' } });
  assert.equal(res.status, 403);
  await reset('identity=none');
  // A client-sent identity header is ignored: only Serve sets identity.
  res = await fetch(`${base}/api/v1/views/goals`, { headers: { ...H, 'Tailscale-User-Login': 'owner@example.com' } });
  assert.equal(res.status, 401);
  await assert.rejects(() => client().session(), e => e.connection === 'not_on_tailnet');
  await reset('identity=stranger');
  await assert.rejects(() => client().read('views/goals'), e => e.status === 403 && e.connection === 'not_owner');
  await reset('identity=owner');
});

test('13. API responses carry Cache-Control: no-store', async () => {
  await reset('scenario=default&identity=owner');
  for (const r of ['session', ...RESOURCES]) {
    const res = await fetch(`${base}/api/v1/${r}`, { headers: H });
    assert.equal(res.headers.get('cache-control'), 'no-store', r);
  }
});

test('commands: JSON only (415), 64 KB limit (413), bad JSON (400), Idempotency-Key required (400), unknown command (422)', async () => {
  await reset('scenario=default&identity=owner');
  const post = (body, headers = {}) => fetch(`${base}/api/v1/commands`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID(), ...headers }, body });
  assert.equal((await post('x=1', { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await post(JSON.stringify({ command: 'capture.item', args: { title: 'x'.repeat(70000) } }))).status, 413);
  assert.equal((await post('{nope')).status, 400);
  assert.equal((await post('{}', { 'Idempotency-Key': 'abc' })).status, 400);
  const r = await post(JSON.stringify({ command: 'scope.markObsolete', args: {}, expected: null, reason: null }));
  assert.equal(r.status, 422); assert.equal((await r.json()).error.code, 'command_unavailable');
});

test('client: upstream failure is retryable and reported per view; schema major mismatch is refused', async () => {
  await reset('scenario=errors&identity=owner');
  await assert.rejects(() => client().read('views/goals'), e => e.status === 503 && e.retryable === true && typeof e.requestId === 'string');
  await reset('scenario=default&identity=owner');
  const fake = async () => new Response(JSON.stringify({ schemaVersion: '2.0', resource: 'goals', data: {} }), { status: 200 });
  await assert.rejects(() => createApiClient({ base: '/x', fetchImpl: fake }).read('views/goals'), e => e.code === 'schema_unsupported' && e.connection === 'outdated');
});

test('client: an aborted (timed-out) request is reported as a retryable timeout; timeouts are 15 s / 30 s', async () => {
  const { APP_CONFIG } = await import('../src/config.js');
  assert.equal(APP_CONFIG.readTimeoutMs, 15000);
  assert.equal(APP_CONFIG.commandTimeoutMs, 30000);
  const aborted = () => Promise.reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
  await assert.rejects(() => createApiClient({ base: '/x', fetchImpl: aborted }).read('views/goals'), e => e.code === 'timeout' && e.retryable === true);
});

test('the client sends X-LifeOS-Client and an Idempotency-Key, never cookies', async () => {
  const seen = [];
  const spy = async (url, opts) => { seen.push(opts); return new Response(JSON.stringify({ status: 'applied', verified: true, verifiedWhat: 'x', next: null, entity: null, events: [], warnings: [], replayed: false, requestId: 'r' }), { status: 200 }); };
  await createApiClient({ base: '/api/v1', fetchImpl: spy }).command({ command: 'task.reopen', args: { taskId: TASK } }, crypto.randomUUID());
  assert.match(seen[0].headers['X-LifeOS-Client'], /^pwa\/\d+\.\d+\.\d+$/);
  assert.match(seen[0].headers['Idempotency-Key'], /^[0-9a-f-]{36}$/);
  assert.equal(seen[0].credentials, 'omit');
  assert.equal(seen[0].cache, 'no-store');
});
