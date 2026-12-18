// Demo mode speaks the same contract from synthetic data, and keeps only synthetic demo state.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoClient } from '../src/demo.js';
import { IDS } from '../src/fixtures.js';
import { validate } from './lib/schema.js';

const store = () => ({ m: new Map(), getItem(k) { return this.m.get(k) ?? null; }, setItem(k, v) { this.m.set(k, v); }, removeItem(k) { this.m.delete(k); } });

test('demo answers the contract, records a decision as recorded (not applied), and resets', async () => {
  const s = store();
  const c = createDemoClient({ storage: s, latencyMs: 0 });
  assert.equal(c.kind, 'demo');
  assert.deepEqual(validate(await c.session(), 'session.json'), []);
  const env = await c.read('views/decisions');
  assert.deepEqual(validate(env.data, 'decisions.json'), []);
  const r = await c.command({ command: 'decision.answer', args: { rowId: IDS.decPlan, decision: 'Accepted', reasoning: null }, expected: { status: 'Awaiting You' }, reason: null }, crypto.randomUUID());
  assert.equal(r.status, 'recorded');
  const again = createDemoClient({ storage: s, latencyMs: 0 });
  const d = (await again.read('views/decisions')).data.decisions.find(x => x.ref.id === IDS.decPlan);
  assert.equal(d.appliedState, 'recorded', 'demo changes survive a reload');
  again.reset();
  const back = (await again.read('views/decisions')).data.decisions.find(x => x.ref.id === IDS.decPlan);
  assert.equal(back.appliedState, 'awaiting_answer');
});

test('demo data is synthetic: every id is the fixture prefix and every URL is example.invalid', async () => {
  const c = createDemoClient({ storage: store(), latencyMs: 0 });
  const all = JSON.stringify(await Promise.all(['views/goals', 'views/tasks', 'views/projects', 'views/decisions', 'views/inbox'].map(r => c.read(r))));
  for (const id of all.match(/"id":"[^"]+"/g)) assert.match(id, /aaaaaaaa-0000-4000-8000-/);
  for (const u of all.match(/"url":"[^"]+"/g)) assert.match(u, /example\.invalid/);
});
