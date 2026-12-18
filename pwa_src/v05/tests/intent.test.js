// Idempotent intents (fix B7): a double tap sends once; a retry reuses the key; a new intent gets a new key.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createIntents } from '../src/intent.js';
import { ApiError } from '../src/api.js';

function fakeClient(outcomes) {
  const calls = [];
  return { calls, command: (payload, key) => { calls.push({ payload, key }); const o = outcomes.shift(); return new Promise((res, rej) => setTimeout(() => (o instanceof Error ? rej(o) : res(o)), 20)); } };
}
const ok = { status: 'applied', verified: true, verifiedWhat: 'x' };
const P = { command: 'task.complete', args: { taskId: 't1', actualMinutes: null }, expected: null, reason: null };

test('double tap while in flight sends one request', async () => {
  const c = fakeClient([ok, ok]);
  const i = createIntents(c);
  const [a, b] = await Promise.all([i.run('task.complete:t1', P), i.run('task.complete:t1', P)]);
  assert.equal(c.calls.length, 1);
  assert.equal(a, b);
});

test('a retry after a retryable failure reuses the same Idempotency-Key', async () => {
  const c = fakeClient([new ApiError({ status: 503, code: 'upstream_timeout', retryable: true }), ok]);
  const i = createIntents(c);
  await assert.rejects(() => i.run('task.complete:t1', P));
  await i.run('task.complete:t1', P);
  assert.equal(c.calls.length, 2);
  assert.equal(c.calls[0].key, c.calls[1].key);
  assert.match(c.calls[0].key, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('after success, or after a changed payload, the next action gets a new key', async () => {
  const c = fakeClient([ok, ok, new ApiError({ status: 503, retryable: true }), ok]);
  const i = createIntents(c);
  await i.run('task.complete:t1', P);
  await i.run('task.complete:t1', P);
  assert.notEqual(c.calls[0].key, c.calls[1].key, 'a second, separate action is a new intent');
  await assert.rejects(() => i.run('task.complete:t2', P));
  await i.run('task.complete:t2', { ...P, args: { taskId: 't1', actualMinutes: 15 } });
  assert.notEqual(c.calls[2].key, c.calls[3].key, 'edited payload is a new intent');
});

test('a non-retryable failure releases the key; busy() reflects in-flight state', async () => {
  const c = fakeClient([new ApiError({ status: 422, code: 'reason_required' }), ok]);
  const i = createIntents(c);
  const p = i.run('decision.answer:d1', P);
  assert.equal(i.busy('decision.answer:d1'), true);
  await assert.rejects(() => p);
  assert.equal(i.busy('decision.answer:d1'), false);
  await i.run('decision.answer:d1', P);
  assert.notEqual(c.calls[0].key, c.calls[1].key);
});
