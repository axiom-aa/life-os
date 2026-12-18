// Local tests for api-command's Code nodes (Route → Read record → Plan → Write → Read back → Finish), with a
// fake Notion. Every answer is checked against the PWA's schemas/v1. Run: node --test (from p2/api-command).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validate } from '../../../pwa_src/v05/tests/lib/schema.js';

const code = n => readFileSync(new URL(`../src/${n}.js`, import.meta.url), 'utf8');
const ILIB = code('import_lib'), ICHECK = code('import_lib_check') + code('import_check_body'), IPLAN = code('import_lib_plan') + code('import_plan_body'), ICALL = code('import_call');
const ROUTE = code('route'), PLAN = code('plan'), FINISH = code('finish'), RIN = code('reconcile_input'), AFTER = code('after_reconcile'), PCHECK = code('plan_check');
const DS = { inbox: '0764216a-e243-4b57-9344-4665f6f3433d', tasks: '677c42f7-3830-4a41-ab50-db4cd9d4496f', dq: '8cc5c6da-17b9-4c8c-918c-04963f44a4c1', goals: 'e9cce342-1db9-47e9-9c78-ce683dbee867' };
const U = n => `cccccccc-0000-4000-8000-${String(n).padStart(12, '0')}`;
const S = x => ({ type: 'select', select: x == null ? null : { name: x } });
const N = x => ({ type: 'number', number: x ?? null });
const T = x => ({ type: 'title', title: [{ plain_text: x }] });
const RT = x => ({ type: 'rich_text', rich_text: x ? [{ plain_text: x }] : [] });
const F = x => ({ type: 'formula', formula: { type: 'string', string: x } });

function notion(pages) {
  const db = new Map(pages.map(p => [p.id, structuredClone(p)]));
  return {
    db,
    get(id) { const p = db.get(id); return p ? structuredClone(p) : { object: 'error', status: 404, code: 'object_not_found' }; },
    patch(id, body) {
      const p = db.get(id); if (!p) return { object: 'error', status: 404, code: 'object_not_found' };
      if (body.in_trash) { p.in_trash = true; return structuredClone(p); }
      for (const [k, val] of Object.entries(body.properties)) {
        if (val.select) p.properties[k] = S(val.select.name);
        else if ('number' in val) p.properties[k] = N(val.number);
        else if (val.rich_text) p.properties[k] = RT(val.rich_text.map(c => c.text.content).join(''));
      }
      return structuredClone(p);
    }
  };
}
const task = (n, o = {}) => ({ object: 'page', id: U(n), url: `https://example.invalid/${n}`, parent: { type: 'data_source_id', data_source_id: DS.tasks },
  properties: { Task: T(`Task ${n}`), Status: S(o.status || 'Next'), 'Actual Minutes': N(o.am), 'Effective Sensitivity': F(o.sens || 'Normal — from area') } });
const row = (n, o = {}) => ({ object: 'page', id: U(n), url: `https://example.invalid/${n}`, parent: { type: 'data_source_id', data_source_id: o.ds || DS.dq },
  properties: { Conflict: T(`Row ${n}`), Type: S(o.type || 'Plan Approval'), Status: S(o.status || 'Awaiting You'), 'Your Decision': S(o.decision), 'Your Reasoning': RT(o.reasoning), 'Effective Sensitivity': F(o.sens || 'Normal — from links') } });

// Runs the workflow as n8n would: each node sees $input and $('Node')
const inboxItem = (n, o = {}) => ({ object: 'page', id: U(n), url: `https://example.invalid/${n}`, parent: { type: 'data_source_id', data_source_id: DS.inbox },
  properties: { Item: T(`Item ${n}`), Status: S(o.status || 'New'), Detail: RT(o.detail), 'Effective Sensitivity': F(o.sens || 'Normal — from area') } });
const AREAS = { object: 'list', results: [['Technology', U(901), 'Normal'], ['PhD', U(902), 'Private'], ['Health & Fitness', U(903), 'Normal']]
  .map(([name, id, s]) => ({ object: 'page', id, properties: { Area: T(name), 'Default Sensitivity': S(s) } })) };
const staticData = {};
function run(fake, req, { writeFails = false, readBackFails = false, tamper = null, scope = null, viaTest = false, reconcile = null, followFails = false, planRows = [], startFails = false, sd = staticData, imports = [], createFails = false, review = null } = {}) {
  const nodes = viaTest ? {} : { Webhook: { isExecuted: true } };
  const node = (name, json, all = null) => { nodes[name] = { isExecuted: true, first: () => ({ json }), all: () => (all || [json]).map(j => ({ json: j })) }; return json; };
  const gsd = () => sd;
  const $ = name => { if (!nodes[name]) return { isExecuted: false, first: () => { throw new Error(`unexecuted ${name}`); } }; return nodes[name]; };
  const C = node('Route', new Function('$input', '$', ROUTE)({ first: () => ({ json: { body: req } }) }, $)[0].json);
  if (C.ok && C.route === 'scope') { node('Scope command', scope ? scope(C) : { error: 'unreachable' }); }
  else if (C.ok && C.route === 'reconcile') {
    node('Read areas', AREAS);
    if (C.kind === 'promote') node('Read item', fake.get(C.id));
    const B = node('Build reconcile input', new Function('$input', '$', RIN)({}, $)[0].json);
    if (B.action === 'call') {
      node('Reconcile item', reconcile ? reconcile(B.call, fake) : { error: { message: 'unreachable' } });
      const A = node('After reconcile', new Function('$input', '$', AFTER)({}, $)[0].json);
      if (A.followups.length) {
        const res = A.followups.map(f => (followFails ? { object: 'error', status: 502 } : fake.patch(f.url.split('/').pop(), f.body)));
        node('Follow-up write', res[0], res);
      }
    }
  }
  else if (C.ok && C.route === 'import') {
    const K = node('Import check', new Function('$input', '$', ICHECK)({}, $)[0].json);
    if (K.action === 'continue') {
      node('Read areas (import)', AREAS);
      node('Find import', { object: 'list', results: imports });
      const P = node('Import plan', new Function('$input', '$', IPLAN)({}, $)[0].json);
      if (P.action === 'start') {
        const title = P.create_body.properties.Title.title[0].text.content;
        const page = createFails ? { object: 'error', status: 502, code: 'bad_gateway' } : { object: 'page', id: U(777), url: 'https://example.invalid/777', properties: { Title: T(title) } };
        node('Create import row', page);
        const I = node('Import call', new Function('$input', '$', ICALL)({ first: () => ({ json: page }) }, $)[0].json);
        if (I.ok) node('Start import', startFails ? { error: { message: 'Workflow is not active' } } : I);
      }
    }
  }
  else if (C.ok && C.route === 'review') { node('Review answer', review ? review(C) : { error: 'unreachable' }); }
  else if (C.ok && C.route === 'plan') {
    node('Read goal', fake.get(C.id));
    node('Find plan rows', { object: 'list', results: planRows });
    const P = node('Plan check', new Function('$input', '$', '$getWorkflowStaticData', PCHECK)({}, $, gsd)[0].json);
    if (P.action === 'queue') node('Start planning', startFails ? { error: { message: 'cannot start' } } : P.call);
  }
  else if (C.ok) {
    const id = C.readUrl.split('/').pop();
    const read = node('Read record', fake.get(id));
    const plan = node('Plan', new Function('$input', '$', PLAN)({ first: () => ({ json: read }) }, $)[0].json);
    if (plan.action === 'write') {
      if (tamper) tamper(fake);
      node('Write', writeFails ? { object: 'error', status: 502, code: 'bad_gateway' } : fake.patch(id, plan.patch));
    }
    if (plan.action === 'write' || plan.action === 'skip') node('Read back', readBackFails ? { object: 'error', status: 502 } : fake.get(id));
  }
  return new Function('$input', '$', '$getWorkflowStaticData', FINISH)({}, $, gsd)[0].json;
}
const KEY = 'dddddddd-0000-4000-8000-000000000001';
const cmd = (command, args, expected = null, reason = null) => ({ command, args, expected, reason, requestId: 'r-1', idempotencyKey: KEY, user: 'owner' });
const isResult = (r, status, http = 200) => { assert.equal(r.status, http, JSON.stringify(r.body)); assert.deepEqual(validate(r.body, 'command-result.json'), []); assert.equal(r.body.status, status); return r.body; };
const isError = (r, http, code) => { assert.equal(r.status, http, JSON.stringify(r.body)); assert.deepEqual(validate(r.body, 'error.json'), []); assert.equal(r.body.error.code, code); assert.equal(r.body.error.requestId, 'r-1'); return r.body.error; };

test('task.complete: writes Completed and the minutes, reads them back, applied', () => {
  const fake = notion([task(1)]);
  const b = isResult(run(fake, cmd('task.complete', { taskId: U(1), actualMinutes: 75 }, { status: 'Next', actualMinutes: null })), 'applied');
  assert.equal(b.verified, true); assert.equal(b.verifiedWhat, 'Task reads Completed, 1 h 15 min logged');
  assert.equal(b.entity.title, 'Task 1'); assert.equal(b.requestId, 'r-1');
  assert.equal(fake.db.get(U(1)).properties.Status.select.name, 'Completed');
});

test('task.complete: 0 minutes is real; no minutes leaves Actual Minutes alone', () => {
  const fake = notion([task(1), task(2, { am: 20 })]);
  assert.equal(isResult(run(fake, cmd('task.complete', { taskId: U(1), actualMinutes: 0 })), 'applied').verifiedWhat, 'Task reads Completed, 0 min logged');
  isResult(run(fake, cmd('task.complete', { taskId: U(2) })), 'applied');
  assert.equal(fake.db.get(U(2)).properties['Actual Minutes'].number, 20);
});

test('task.complete: changed since you looked → 409 stale with current values; nothing written', () => {
  const fake = notion([task(1, { status: 'In Progress' })]);
  const e = isError(run(fake, cmd('task.complete', { taskId: U(1) }, { status: 'Next', actualMinutes: null })), 409, 'stale');
  assert.deepEqual(e.current, { status: 'In Progress', actualMinutes: null });
  assert.equal(fake.db.get(U(1)).properties.Status.select.name, 'In Progress');
});

test('task.complete twice (answer lost, retried): second run writes nothing and reports applied', () => {
  const fake = notion([task(1)]);
  isResult(run(fake, cmd('task.complete', { taskId: U(1), actualMinutes: 30 }, { status: 'Next', actualMinutes: null })), 'applied');
  const b = isResult(run(fake, cmd('task.complete', { taskId: U(1), actualMinutes: 30 }, { status: 'Next', actualMinutes: null })), 'applied');
  assert.deepEqual(b.warnings, ['This was already done; nothing was changed']);
});

test('task.reopen: Completed → Next keeps the minutes; reopening an open task is refused', () => {
  const fake = notion([task(1, { status: 'Completed', am: 40 }), task(2, { status: 'In Progress' })]);
  assert.equal(isResult(run(fake, cmd('task.reopen', { taskId: U(1) }, { status: 'Completed', actualMinutes: 40 })), 'applied').verifiedWhat, 'Task reads Next');
  assert.equal(fake.db.get(U(1)).properties['Actual Minutes'].number, 40);
  isError(run(fake, cmd('task.reopen', { taskId: U(2) })), 422, 'validation_failed');
});

test('task.complete: a cancelled task is refused; unknown sensitivity, wrong database or missing → 404', () => {
  const fake = notion([task(1, { status: 'Cancelled' }), task(2, { sens: '🔒 Private — failing closed' }), row(3)]);
  isError(run(fake, cmd('task.complete', { taskId: U(1) })), 422, 'validation_failed');
  isError(run(fake, cmd('task.complete', { taskId: U(2) })), 404, 'not_found');
  isError(run(fake, cmd('task.complete', { taskId: U(3) })), 404, 'not_found');
  isError(run(fake, cmd('task.complete', { taskId: U(9) })), 404, 'not_found');
});

test('task: a private task can be completed and the entity is marked private', () => {
  const fake = notion([task(1, { sens: '🔒 Private — set on record' })]);
  assert.equal(isResult(run(fake, cmd('task.complete', { taskId: U(1) })), 'applied').entity.private, true);
});

test('write failed → 503 retryable; read-back failed or different → unverified, never applied', () => {
  isError(run(notion([task(1)]), cmd('task.complete', { taskId: U(1) }), { writeFails: true }), 503, 'upstream_unavailable');
  const u = isResult(run(notion([task(1)]), cmd('task.complete', { taskId: U(1) }), { readBackFails: true }), 'unverified');
  assert.equal(u.verified, false); assert.equal(u.verifiedWhat, null);
  // Someone reopens it between the write and the read-back
  const fake = notion([task(1)]);
  const orig = fake.patch.bind(fake);
  fake.patch = (id, body) => { const p = orig(id, body); fake.db.get(id).properties.Status = S('Next'); return p; };
  assert.equal(isResult(run(fake, cmd('task.complete', { taskId: U(1) })), 'unverified').warnings[0], 'Notion reads Next');
});

test('decision.answer: Accepted on a Plan Approval → recorded, Decided, with the 04b next step', () => {
  const fake = notion([row(1)]);
  const b = isResult(run(fake, cmd('decision.answer', { rowId: U(1), decision: 'Accepted', reasoning: null }, { status: 'Awaiting You' })), 'recorded');
  assert.equal(b.verifiedWhat, 'Decision reads Decided: Accepted');
  assert.equal(b.next, 'The plan is applied within 15 minutes; this row then reads Applied.');
  const p = fake.db.get(U(1)).properties;
  assert.equal(p.Status.select.name, 'Decided'); assert.equal(p['Your Decision'].select.name, 'Accepted');
});

test('decision.answer: Modified and Rejected all need reasoning (422 reason_required); with it they are recorded', () => {
  const fake = notion([row(1), row(2)]);
  isError(run(fake, cmd('decision.answer', { rowId: U(1), decision: 'Modified', reasoning: '  ' }, { status: 'Awaiting You' })), 422, 'reason_required');
  assert.equal(fake.db.get(U(1)).properties.Status.select.name, 'Awaiting You');
  const b = isResult(run(fake, cmd('decision.answer', { rowId: U(2), decision: 'Rejected all', reasoning: 'Too big for this term' }, { status: 'Awaiting You' })), 'recorded');
  assert.equal(b.verifiedWhat, 'Decision reads Decided: Rejected all, with your reasoning');
  assert.equal(fake.db.get(U(2)).properties['Your Reasoning'].rich_text[0].plain_text, 'Too big for this term');
});

test('decision.answer: "Chose alternative" is not an answer for a Plan Approval; it is for other types', () => {
  const fake = notion([row(1), row(2, { type: 'Capacity' })]);
  isError(run(fake, cmd('decision.answer', { rowId: U(1), decision: 'Chose alternative', reasoning: 'x' }, { status: 'Awaiting You' })), 422, 'validation_failed');
  const b = isResult(run(fake, cmd('decision.answer', { rowId: U(2), decision: 'Chose alternative', reasoning: 'Friday instead' }, { status: 'Awaiting You' })), 'recorded');
  assert.equal(b.next, 'Stored. Acting on this kind of decision arrives with Phase 7.');
});

test('decision.answer: already Decided elsewhere → 409 stale; expected is required; Applied rows cannot be answered', () => {
  const fake = notion([row(1, { status: 'Decided', decision: 'Accepted' }), row(2), row(3, { status: 'Applied', decision: 'Accepted' })]);
  assert.deepEqual(isError(run(fake, cmd('decision.answer', { rowId: U(1), decision: 'Rejected all', reasoning: 'no' }, { status: 'Awaiting You' })), 409, 'stale').current, { status: 'Decided' });
  isError(run(fake, cmd('decision.answer', { rowId: U(2), decision: 'Accepted' })), 400, 'invalid_args');
  isError(run(fake, cmd('decision.answer', { rowId: U(3), decision: 'Accepted' }, { status: 'Applied' })), 422, 'validation_failed');
});

test('decision.answer retried after a lost answer → recorded again, nothing rewritten', () => {
  const fake = notion([row(1)]);
  const c = cmd('decision.answer', { rowId: U(1), decision: 'Modified', reasoning: 'Add a monitoring milestone' }, { status: 'Awaiting You' });
  isResult(run(fake, c), 'recorded');
  assert.deepEqual(isResult(run(fake, c), 'recorded').warnings, ['This was already done; nothing was changed']);
});

test('route: unknown or later-phase commands → 422 command_unavailable; bad args → 400', () => {
  const fake = notion([task(1)]);
  isError(run(fake, cmd('scope.markObsolete', { milestoneId: U(1), hours: 2 }, null, 'x')), 422, 'command_unavailable');
  isError(run(fake, cmd('task.complete', { taskId: 'nope' })), 400, 'invalid_args');
  isError(run(fake, cmd('task.complete', { taskId: U(1), actualMinutes: -5 })), 400, 'invalid_args');
  isError(run(fake, cmd('task.complete', { taskId: U(1), actualMinutes: 2.5 })), 400, 'invalid_args');
});

// ---------------- P2b
test('inbox.discard / defer: status written and read back; the earlier status (and any reason) is noted in Detail', () => {
  const fake = notion([inboxItem(1), inboxItem(2, { detail: 'Original detail', status: 'Reviewed' })]);
  const a = isResult(run(fake, cmd('inbox.discard', { itemId: U(1) }, { status: 'New' })), 'applied');
  assert.equal(a.verifiedWhat, 'Item reads Discarded; its earlier status is noted in its detail');
  assert.match(fake.db.get(U(1)).properties.Detail.rich_text[0].plain_text, /^Discarded from the app \(\d+ \w+\), was New$/);
  const b = isResult(run(fake, cmd('inbox.defer', { itemId: U(2) }, { status: 'Reviewed' }, 'After the thesis chapter')), 'applied');
  assert.equal(b.verifiedWhat, 'Item reads Deferred; its earlier status is noted in its detail, with your reason');
  assert.match(fake.db.get(U(2)).properties.Detail.rich_text[0].plain_text, /^Original detail\n\nDeferred from the app \(\d+ \w+\), was Reviewed: After the thesis chapter$/);
});

test('inbox.defer retried after a lost answer: already done, nothing written twice', () => {
  const fake = notion([inboxItem(1)]);
  const c = cmd('inbox.defer', { itemId: U(1) }, { status: 'New' });
  isResult(run(fake, c), 'applied');
  const before = fake.db.get(U(1)).properties.Detail.rich_text.map(x => x.plain_text).join('');
  assert.deepEqual(isResult(run(fake, c), 'applied').warnings, ['This was already done; nothing was changed']);
  assert.equal(fake.db.get(U(1)).properties.Detail.rich_text.map(x => x.plain_text).join(''), before);
});

test('inbox.restore (Undo): back to the noted status, noted again; retry is already done', () => {
  const fake = notion([inboxItem(1, { status: 'Reviewed', detail: 'x' })]);
  isResult(run(fake, cmd('inbox.defer', { itemId: U(1) }, { status: 'Reviewed' })), 'applied');
  const c = cmd('inbox.restore', { itemId: U(1) }, { status: 'Deferred' });
  assert.equal(isResult(run(fake, c), 'applied').verifiedWhat, 'Item reads Reviewed again');
  assert.equal(fake.db.get(U(1)).properties.Status.select.name, 'Reviewed');
  assert.match(fake.db.get(U(1)).properties.Detail.rich_text.map(x => x.plain_text).join(''), /Restored from the app \(\d+ \w+\) to Reviewed$/);
  assert.deepEqual(isResult(run(fake, c), 'applied').warnings, ['This was already done; nothing was changed']);
});

test('inbox.restore: refused when nothing was noted, when not deferred or discarded, and when changed meanwhile', () => {
  const fake = notion([inboxItem(1, { status: 'Deferred', detail: 'Deferred in Notion by hand' }), inboxItem(2), inboxItem(3, { status: 'Discarded' })]);
  assert.match(isError(run(fake, cmd('inbox.restore', { itemId: U(1) }, { status: 'Deferred' })), 422, 'validation_failed').message, /wasn't noted/);
  isError(run(fake, cmd('inbox.restore', { itemId: U(2) })), 422, 'validation_failed');
  assert.deepEqual(isError(run(fake, cmd('inbox.restore', { itemId: U(3) }, { status: 'Deferred' })), 409, 'stale').current, { status: 'Discarded' });
});

test('inbox: Discard after Defer, then Undo, goes back to Deferred (the latest note for the current status)', () => {
  const fake = notion([inboxItem(1)]);
  isResult(run(fake, cmd('inbox.defer', { itemId: U(1) }, { status: 'New' })), 'applied');
  isResult(run(fake, cmd('inbox.discard', { itemId: U(1) }, { status: 'Deferred' })), 'applied');
  assert.equal(isResult(run(fake, cmd('inbox.restore', { itemId: U(1) }, { status: 'Discarded' })), 'applied').verifiedWhat, 'Item reads Deferred again');
});

test('inbox.clarify: note required; appended to Detail; Reviewed; retry writes nothing', () => {
  const fake = notion([inboxItem(1, { detail: 'Could be either' }), inboxItem(2, { status: 'Discarded' })]);
  isError(run(fake, cmd('inbox.clarify', { itemId: U(1), note: '  ' })), 422, 'reason_required');
  const c = cmd('inbox.clarify', { itemId: U(1), note: 'Two separate streams' }, { status: 'New' });
  const b = isResult(run(fake, c), 'applied');
  assert.equal(b.next, 'Promote it when you are ready; the reconciler will read your note then.');
  assert.equal(fake.db.get(U(1)).properties.Status.select.name, 'Reviewed');
  assert.match(fake.db.get(U(1)).properties.Detail.rich_text[0].plain_text, /Your clarification \(\d+ \w+\): Two separate streams$/);
  assert.deepEqual(isResult(run(fake, c), 'applied').warnings, ['This was already done; nothing was changed']);
  isError(run(fake, cmd('inbox.clarify', { itemId: U(2), note: 'x' })), 422, 'validation_failed');
});

test('inbox: changed since you looked → 409 stale; promoted items cannot be discarded', () => {
  const fake = notion([inboxItem(1, { status: 'Reviewed' }), inboxItem(2, { status: 'Promoted' })]);
  assert.deepEqual(isError(run(fake, cmd('inbox.discard', { itemId: U(1) }, { status: 'New' })), 409, 'stale').current, { status: 'Reviewed' });
  isError(run(fake, cmd('inbox.discard', { itemId: U(2) })), 422, 'validation_failed');
});

test('decision.revise: Decided non-plan row → new answer, earlier answer kept, recorded', () => {
  const fake = notion([row(1, { type: 'Capacity', status: 'Decided', decision: 'Accepted', reasoning: 'Fine' })]);
  const b = isResult(run(fake, cmd('decision.revise', { rowId: U(1), decision: 'Rejected all', reasoning: 'Too much this month' }, { status: 'Decided', decision: 'Accepted' })), 'recorded');
  assert.equal(b.verifiedWhat, 'Decision reads Decided: Rejected all (was Accepted), with your reasoning; the earlier answer is kept in the row');
  const p = fake.db.get(U(1)).properties;
  assert.equal(p['Your Decision'].select.name, 'Rejected all'); assert.equal(p.Status.select.name, 'Decided');
  assert.match(p['Your Reasoning'].rich_text[0].plain_text, /^Too much this month\n\n\(Changed on \d+ \w+ from Accepted: Fine\)$/);
});

test('decision.revise: refused for Plan Approval, for rows not Decided, without reasoning, and when changed meanwhile', () => {
  const fake = notion([row(1, { status: 'Decided', decision: 'Accepted' }), row(2, { type: 'Capacity' }), row(3, { type: 'Capacity', status: 'Decided', decision: 'Modified', reasoning: 'x' })]);
  assert.match(isError(run(fake, cmd('decision.revise', { rowId: U(1), decision: 'Rejected all', reasoning: 'no' }, { status: 'Decided' })), 422, 'validation_failed').message, /plan's answer can't be changed/);
  isError(run(fake, cmd('decision.revise', { rowId: U(2), decision: 'Accepted', reasoning: 'x' }, { status: 'Awaiting You' })), 422, 'validation_failed');
  isError(run(fake, cmd('decision.revise', { rowId: U(3), decision: 'Accepted', reasoning: null }, { status: 'Decided' })), 422, 'reason_required');
  assert.deepEqual(isError(run(fake, cmd('decision.revise', { rowId: U(3), decision: 'Accepted', reasoning: 'y' }, { status: 'Decided', decision: 'Accepted' })), 409, 'stale').current, { status: 'Decided', decision: 'Modified' });
});

// sub_scope_command answers (its result object, Progress Spec §6.3)
const scopeOk = extra => C => ({ status: 'applied', code: null, verified: true, verifiedWhat: 'Milestone reads Completion 50 %', next: null,
  entity: { id: U(7), title: 'M1', url: 'https://example.invalid/m1' }, events: ['eeeeeeee-0000-4000-8000-000000000001'], warnings: [], replayed: false, requestId: C.request_id, ...extra });
test('scope commands: passed to sub_scope_command with the tap key as request_id and user owner', () => {
  let seen;
  const b = isResult(run(notion([]), cmd('milestone.setCompletion', { milestoneId: U(7), percent: 50 }, { status: 'In Progress', completionPercent: 20 }), { scope: C => { seen = C; return scopeOk()(C); } }), 'applied');
  assert.equal(seen.request_id, KEY); assert.equal(seen.user_id, 'owner'); assert.equal(seen.source, 'pwa');
  assert.deepEqual(seen.args, { milestoneId: U(7), percent: 50 }); assert.deepEqual(seen.expected, { status: 'In Progress', completionPercent: 20 });
  assert.equal(b.verifiedWhat, 'Milestone reads Completion 50 %'); assert.equal(b.events.length, 1); assert.equal(b.entity.private, true);
});

test('scope commands: warnings are put into words; replay says already done; history gaps are said plainly', () => {
  const run1 = w => isResult(run(notion([]), cmd('milestone.useTaskDerived', { milestoneId: U(7) }), { scope: scopeOk({ warnings: w }) }), 'applied').warnings;
  assert.deepEqual(run1(['no_change']), ['This was already the case; nothing was changed']);
  assert.deepEqual(run1(['replayed: this request was already applied; nothing written']), ['This was already done; nothing was changed']);
  assert.deepEqual(run1(['history_not_recorded']), ["Saved, but not yet added to the progress history; tonight's check will record it"]);
  assert.deepEqual(run1(['replay_check_unavailable']), []);
  assert.deepEqual(run1(['not_banked_no_estimate']), ['Done, but no hours were banked because the milestone has no estimate']);
});

test('scope commands: conflict → 409 stale; rejected → 4xx with words; failed or unreachable → 503; unverified stays unverified', () => {
  const sc = res => C => ({ verified: false, verifiedWhat: null, next: null, entity: null, events: [], warnings: [], replayed: false, requestId: C.request_id, code: null, ...res });
  const c = cmd('milestone.setCompletion', { milestoneId: U(7), percent: 10 }, { completionPercent: 20 });
  assert.deepEqual(isError(run(notion([]), c, { scope: sc({ status: 'conflict', code: 'stale', current: { completionPercent: 40 } }) }), 409, 'stale').current, { completionPercent: 40 });
  assert.equal(isError(run(notion([]), c, { scope: sc({ status: 'rejected', code: 'reason_required', warnings: ['a reason is required when lowering Completion %'] }) }), 422, 'reason_required').message, 'Say why: a reason is needed for this change');
  assert.equal(isError(run(notion([]), c, { scope: sc({ status: 'rejected', code: 'validation_failed', warnings: ['milestone is Done: reopen it instead'] }) }), 422, 'validation_failed').message, 'Milestone is Done: reopen it instead');
  isError(run(notion([]), c, { scope: sc({ status: 'rejected', code: 'not_found', warnings: ['not a milestone'] }) }), 404, 'not_found');
  assert.equal(isError(run(notion([]), c, { scope: sc({ status: 'failed', code: 'upstream_unavailable' }) }), 503, 'upstream_unavailable').retryable, true);
  isError(run(notion([]), c, {}), 503, 'upstream_unavailable');
  const u = isResult(run(notion([]), c, { scope: sc({ status: 'unverified', verifiedWhat: 'x', warnings: ['read_back_failed'] }) }), 'unverified');
  assert.equal(u.verifiedWhat, null); assert.deepEqual(u.warnings, ['The change could not be read back']);
});

test('scope commands need a UUIDv4 tap key', () => {
  const r = run(notion([]), { ...cmd('milestone.complete', { milestoneId: U(7) }), idempotencyKey: 'k-1' }, { scope: scopeOk() });
  isError(r, 400, 'invalid_args');
});

test('is_test passes only from the test trigger', () => {
  const c = { ...cmd('milestone.useTaskDerived', { milestoneId: U(7) }), is_test: true };
  let seen; run(notion([]), c, { scope: C => { seen = C; return scopeOk()(C); } });
  assert.equal(seen.is_test, undefined);
  run(notion([]), c, { viaTest: true, scope: C => { seen = C; return scopeOk()(C); } });
  assert.equal(seen.is_test, true);
});

test('scope refusals for bad values are put into plain words', () => {
  const c = cmd('outcome.observe', { goalId: U(7), value: 1, observedOn: '2099-01-01', evidence: 'x' });
  const sc = w => C => ({ status: 'rejected', code: 'invalid_args', verified: false, entity: null, events: [], warnings: [w], requestId: C.request_id });
  assert.equal(isError(run(notion([]), c, { scope: sc('args.observedOn must be a date no later than today') }), 400, 'invalid_args').message, "The date can't be later than today");
  assert.equal(isError(run(notion([]), c, { scope: sc('args.percent must be 0-99') }), 400, 'invalid_args').message, 'Completion must be from 0 to 99 %');
  assert.equal(isError(run(notion([]), c, { scope: sc('something odd') }), 400, 'invalid_args').message, 'Check the values and try again');
});

// ---------------- P2c: capture.item, inbox.promote (sub_reconcile_item), goal.plan (queued)
const recon = (outcome, o = {}) => (call, fake) => {
  const page = o.create ? { object: 'page', id: U(o.create), url: `https://example.invalid/${o.create}`, parent: { type: 'data_source_id', data_source_id: o.ds || DS.tasks },
    properties: { Task: T(call.item.title), 'Created By': S('Extractor'), Status: S('Inbox') } } : null;
  if (page) fake.db.set(page.id, page);
  return { user_id: 'owner', temp_id: call.item.temp_id, ladder: call.item.ladder, title: o.title || call.item.title, area: call.item.area, outcome,
    db: o.db ?? 'tasks', target_id: page ? page.id : (o.target ?? null), url: page ? page.url : (o.url ?? (o.target ? 'https://example.invalid/target' : null)), level: 1, similarity: o.sim ?? 0.2, reason: o.reason ?? 'New record',
    proposals: o.proposals || [], noted: null, confirmed: true, _call: call };
};
const promoItem = (n, o = {}) => ({ ...inboxItem(n, o), properties: { ...inboxItem(n, o).properties,
  'Suggested Area': { type: 'relation', relation: o.area ? [{ id: o.area }] : [] }, 'Source Conversation': { type: 'relation', relation: [{ id: U(700) }] },
  Evidence: RT(o.evidence), 'Suggested Action': S(null) } });

test('capture.item: validated; the reconciler gets a full-confidence item with the Area by name; a new task is relabelled Human', () => {
  isError(run(notion([]), cmd('capture.item', { ladder: 'NOTE', title: 'x' })), 400, 'invalid_args');
  isError(run(notion([]), cmd('capture.item', { ladder: 'TASK', title: '  ' })), 400, 'invalid_args');
  isError(run(notion([]), cmd('capture.item', { ladder: 'TASK', title: 'x', area: U(999) }), { reconcile: recon('created') }), 400, 'invalid_args');
  let seen;
  const fake = notion([]);
  const b = isResult(run(fake, cmd('capture.item', { ladder: 'TASK', title: '  Call   the bank ', why: 'Fees', area: U(901) }),
    { reconcile: (c, f) => { seen = c; return recon('created', { create: 50 })(c, f); } }), 'applied');
  assert.equal(seen.item.title, 'Call the bank'); assert.equal(seen.item.area, 'Technology'); assert.equal(seen.item.confidence, 1); assert.equal(seen.item.speaker, 'user');
  assert.equal(seen.item.why, 'Fees'); assert.equal(seen.conversation.pageId, null); assert.equal(seen.context.areaIdByName.PhD, U(902)); assert.deepEqual(seen.context.sameChatPageIds, []);
  assert.equal(b.verifiedWhat, 'Task "Call the bank" created with status Inbox'); assert.equal(b.entity.private, false);
  assert.equal(fake.db.get(U(50)).properties['Created By'].select.name, 'Human');
});

test('capture.item: idea and Area-less captures land in the Inbox and say so; matches say nothing new was created', () => {
  const r1 = isResult(run(notion([]), cmd('capture.item', { ladder: 'IDEA', title: 'Sourdough', area: U(903) }), { reconcile: recon('inbox', { db: 'inbox', target: U(60) }) }), 'applied');
  assert.equal(r1.verifiedWhat, 'Idea "Sourdough" added to your Inbox'); assert.equal(r1.entity.private, false);
  // Without an Area the record's sensitivity would be unknown and the app would hide it: refused before the reconciler runs.
  isError(run(notion([]), cmd('capture.item', { ladder: 'GOAL', title: 'Run 10k' }), { reconcile: recon('inbox') }), 422, 'validation_failed');
  const m = isResult(run(notion([]), cmd('capture.item', { ladder: 'GOAL', title: 'Run 10k', area: U(903) }),
    { reconcile: recon('matched', { db: 'goals', target: U(62), title: 'Run 10 km comfortably', sim: 0.95, proposals: [{ summary: 'Set Target Date on goal "Run 10 km comfortably" to 2027-01-01' }] }) }), 'matched_existing');
  assert.equal(m.verifiedWhat, 'Matched your existing goal "Run 10 km comfortably"; nothing new was created');
  assert.match(m.warnings[0], /^Suggested, not applied: Set Target Date/);
  assert.equal(isResult(run(notion([]), cmd('capture.item', { ladder: 'IDEA', title: 'x', area: U(901) }), { reconcile: recon('inbox_incremented', { db: 'inbox', target: U(63) }) }), 'matched_existing').verifiedWhat,
    'Already in your Inbox as "x"; its mention count went up by one');
  assert.equal(isResult(run(notion([]), cmd('capture.item', { ladder: 'GOAL', title: 'Build an app', area: U(902) }), { reconcile: recon('created', { db: 'goals', create: 64, ds: DS.goals }) }), 'applied').entity.private, true, 'PhD defaults to Private');
});

test('capture.item: the reconciler unreachable → 503 retryable; its own read-back failing → unverified', () => {
  assert.equal(isError(run(notion([]), cmd('capture.item', { ladder: 'TASK', title: 'x', area: U(901) }), { reconcile: () => ({ error: { message: 'timeout' } }) }), 503, 'upstream_unavailable').retryable, true);
  isResult(run(notion([]), cmd('capture.item', { ladder: 'TASK', title: 'x', area: U(901) }), { reconcile: () => ({ error: { message: 'Read-back for "x": title is null' } }) }), 'unverified');
});

test('inbox.promote: needs an Area (the item\'s own or chosen), refuses ideas, promoted or deferred items, and stale views', () => {
  const fake = notion([promoItem(1), promoItem(2, { status: 'Promoted', area: U(901) }), promoItem(3, { status: 'Deferred', area: U(901) }), promoItem(4, { status: 'Reviewed', area: U(901) })]);
  assert.match(isError(run(fake, cmd('inbox.promote', { itemId: U(1), ladder: 'TASK' }), { reconcile: recon('created') }), 422, 'validation_failed').message, /Choose an Area/);
  isError(run(fake, cmd('inbox.promote', { itemId: U(1), ladder: 'IDEA', area: U(901) })), 422, 'validation_failed');
  isError(run(fake, cmd('inbox.promote', { itemId: U(2), ladder: 'TASK' })), 422, 'validation_failed');
  assert.match(isError(run(fake, cmd('inbox.promote', { itemId: U(3), ladder: 'TASK' })), 422, 'validation_failed').message, /Undo that first/);
  assert.deepEqual(isError(run(fake, cmd('inbox.promote', { itemId: U(4), ladder: 'TASK' }, { status: 'New' })), 409, 'stale').current, { status: 'Reviewed' });
});

test('inbox.promote: created → the new record, the item reads Promoted with a link in its Detail; chat link kept', () => {
  const fake = notion([promoItem(1, { area: U(903), detail: 'From a chat', evidence: '"I should run more"' })]);
  let seen;
  const b = isResult(run(fake, cmd('inbox.promote', { itemId: U(1), ladder: 'GOAL' }, { status: 'New' }),
    { reconcile: (c, f) => { seen = c; return recon('created', { db: 'goals', create: 70, ds: DS.goals })(c, f); } }), 'applied');
  assert.equal(seen.item.area, 'Health & Fitness'); assert.equal(seen.item.title, 'Item 1'); assert.equal(seen.item.detail, 'From a chat');
  assert.equal(seen.item.evidence, '"I should run more"'); assert.equal(seen.conversation.pageId, U(700));
  assert.match(b.verifiedWhat, /^Promoted: goal "Item 1" created as Incubating; the Inbox item reads Promoted$/);
  const p = fake.db.get(U(1)).properties;
  assert.equal(p.Status.select.name, 'Promoted');
  assert.match(p.Detail.rich_text.map(x => x.plain_text).join(''), /^From a chat\n\nPromoted from the app \(\d+ \w+\) to a goal: https:\/\/example.invalid\/70$/);
});

test('inbox.promote: unsure → the duplicate Inbox row goes to Trash, the item is marked to clarify, 422; failed follow-ups are said', () => {
  const fake = notion([promoItem(1, { area: U(901) })]);
  fake.db.set(U(80), inboxItem(80));
  const e = isError(run(fake, cmd('inbox.promote', { itemId: U(1), ladder: 'TASK' }), { reconcile: recon('inbox', { db: 'inbox', target: U(80), reason: 'Similarity 0.8: may be "Call bank"' }) }), 422, 'validation_failed');
  assert.match(e.message, /^Not promoted: .*Similarity 0.8.* The item is marked to clarify\.$/);
  assert.equal(fake.db.get(U(80)).in_trash, true);
  assert.equal(fake.db.get(U(1)).properties['Suggested Action'].select.name, 'Clarify');
  assert.equal(fake.db.get(U(1)).properties.Status.select.name, 'New');
  const fake2 = notion([promoItem(1, { area: U(901) })]);
  const b = isResult(run(fake2, cmd('inbox.promote', { itemId: U(1), ladder: 'TASK' }), { reconcile: recon('created', { create: 81 }), followFails: true }), 'applied');
  assert.deepEqual(b.warnings, ['Created, but this Inbox item could not be set to Promoted; set it in Notion', 'Created, but Created By still reads Extractor']);
});

const goalPage = (n, o = {}) => ({ object: 'page', id: U(n), url: `https://example.invalid/${n}`, parent: { type: 'data_source_id', data_source_id: DS.goals },
  properties: { Goal: T(`Goal ${n}`), Status: S(o.status || 'Incubating'), 'Milestone Count': { type: 'rollup', rollup: { type: 'number', number: o.ms ?? 0 } },
    Area: { type: 'relation', relation: (o.areas ?? [U(901)]).map(id => ({ id })) }, 'Effective Sensitivity': F(o.sens || 'Normal — from area') } });
test('goal.plan: queued (202) with the goal; a second tap within 20 minutes is not queued again', () => {
  const sd = {};
  let started = null;
  const fake = notion([goalPage(1)]);
  const r = run(fake, cmd('goal.plan', { goalId: U(1) }), { sd });
  const b = isResult(r, 'queued', 202);
  assert.equal(b.verified, false); assert.equal(b.entity.title, 'Goal 1'); assert.match(b.next, /appears in Decisions for your approval/);
  const again = isResult(run(fake, cmd('goal.plan', { goalId: U(1) }), { sd }), 'queued', 202);
  assert.match(again.next, /already being drafted \(started \d\d:\d\d\)/);
});

test('goal.plan: closed, already planned, no or several Areas, an open plan row, unknown sensitivity; planner not starting', () => {
  const fake = notion([goalPage(1, { status: 'Achieved' }), goalPage(2, { ms: 4 }), goalPage(3, { areas: [] }), goalPage(4, { areas: [U(901), U(902)] }), goalPage(5), goalPage(6, { sens: '🔒 Private — failing closed' }), goalPage(7)]);
  isError(run(fake, cmd('goal.plan', { goalId: U(1) }), { sd: {} }), 422, 'validation_failed');
  assert.match(isError(run(fake, cmd('goal.plan', { goalId: U(2) }), { sd: {} }), 422, 'validation_failed').message, /already has 4 milestones/);
  assert.match(isError(run(fake, cmd('goal.plan', { goalId: U(3) }), { sd: {} }), 422, 'validation_failed').message, /needs the goal to have an Area/);
  assert.match(isError(run(fake, cmd('goal.plan', { goalId: U(4) }), { sd: {} }), 422, 'validation_failed').message, /exactly one Area/);
  const rowRef = { object: 'page', id: U(90), url: 'https://example.invalid/90', properties: { Conflict: T('Plan — Goal 5'), Status: S('Awaiting You') } };
  const m = isResult(run(fake, cmd('goal.plan', { goalId: U(5) }), { sd: {}, planRows: [rowRef] }), 'matched_existing');
  assert.match(m.verifiedWhat, /already in Decisions \(waiting for your answer\)/); assert.equal(m.entity.title, 'Plan — Goal 5');
  isError(run(fake, cmd('goal.plan', { goalId: U(6) }), { sd: {} }), 404, 'not_found');
  const sd = {};
  isError(run(fake, cmd('goal.plan', { goalId: U(7) }), { sd, startFails: true }), 503, 'upstream_unavailable');
  assert.deepEqual(sd.planning, {}, 'a failed start does not block the next try');
});


// ---------- P2d: import from another AI chat
const ANSWER = {
  format: 'lifeos.import.v1', source: { app: 'ChatGPT', chat_title: 'ZZ plan', discussed_from: '2026-09-01', discussed_to: '2026-11-20' },
  summary: 'Earning plan for a side business.',
  goals: [
    { ref: 'G1', title: 'ZZ Make 100k', why: 'Freedom', primary_area: 'technology', secondary_areas: ['Health and Fitness', 'Nope'], status: 'committed', outcome_type: 'Milestone',
      metric: { name: 'Revenue', unit: '£', start_value: 0, current_value: '12,000', current_as_of: '2026-11-01', target: 100000 }, target_date: '2027-12-31', target_date_set_by: 'me',
      plan_detail: 'detailed', milestones: [{ seq: 1, title: 'Offer', done_when: 'Offer page live', est_hours: 10, status: 'done' }, { seq: 2, title: 'First 10 clients', done_when: '10 paid', est_hours: 40 }],
      first_steps: [{ title: 'Write the offer', est_minutes: 60 }], done_so_far: ['Picked a niche'], open_questions: ['Price?'], evidence: 'I will do this', confidence: 'stated' },
    { ref: 'G2', title: 'ZZ Learn piano', primary_area: 'Leisure', status: 'considering', plan_detail: 'none' },
    { ref: 'G3', title: 'ZZ Old goal', primary_area: 'Technology', status: 'done' },
  ],
  projects: [{ ref: 'P1', title: 'ZZ Launch the course', goal_ref: 'G1', status: 'active' }, { ref: 'P2', title: 'ZZ Orphan', goal_ref: 'G9', primary_area: 'PhD' }],
  tasks: [{ title: 'ZZ Draft email', project_ref: 'P1', due: '2026-12-01', est_minutes: 30 }, { title: 'ZZ Loose task' }],
  decisions: [{ decision: 'ZZ Sell to small firms', reason: 'Faster', alternatives: 'Large firms' }],
  commitments: [{ what: 'ZZ Send deck', to_whom: 'a client', due: '2026-12-05' }],
  ideas: [{ title: 'ZZ Podcast', suggested_by: 'assistant' }, { title: 'ZZ Newsletter', suggested_by: 'me', primary_area: 'PhD' }],
};
const paste = obj => 'Here you go:\n```json\n' + JSON.stringify(obj, null, 2) + ',\n```\nGood luck!';

test('import.preview: reads the JSON out of the reply, maps Areas by name, says what would happen; writes nothing', () => {
  const b = isResult(run(notion([]), cmd('import.preview', { text: paste(ANSWER), app: 'ChatGPT' })), 'preview');
  const P = b.preview, by = k => P.items.find(x => x.key === k);
  assert.equal(P.label, 'ChatGPT — ZZ plan');
  assert.deepEqual(P.counts, { goal: 3, project: 2, task: 2, decision: 1, commitment: 1, idea: 2 });
  assert.equal(by('goal:G1').area.primary, U(901)); assert.deepEqual(by('goal:G1').area.secondary, [U(903)]);
  assert.match(by('goal:G1').note, /^New goal, Incubating · plan of 2 checkpoints for your approval/);
  assert.equal(by('goal:G1').details.current, 12000);
  assert.equal(by('goal:G2').needsArea, true); assert.match(by('goal:G2').note, /aspiration/);
  assert.equal(by('goal:G3').locked, true); assert.equal(by('goal:G3').include, false);
  assert.equal(by('project:P1').parentKey, 'goal:G1'); assert.equal(by('project:P1').area.primary, U(901));
  assert.equal(by('project:P2').parentKey, null); assert.equal(by('project:P2').area.primary, U(902));
  assert.equal(by('task:0').parentKey, 'project:P1'); assert.equal(by('task:1').area.primary, U(901), 'loose items take the first goal\'s Area');
  assert.equal(by('idea:0').include, false); assert.equal(by('idea:1').include, true);
  assert.ok(b.warnings.some(w => /goal G9/.test(w)));
  assert.equal(b.preview.duplicate, null);
});

test('import.preview: broken or foreign answers, too long, too many goals → plain 422; an earlier import is flagged', () => {
  isError(run(notion([]), cmd('import.preview', { text: 'no json here' })), 422, 'validation_failed');
  assert.match(isError(run(notion([]), cmd('import.preview', { text: '{"goals": [ {"title": "x" } ' })), 422, 'validation_failed').message, /No JSON|broken/);
  assert.match(isError(run(notion([]), cmd('import.preview', { text: '{"hello": 1}' })), 422, 'validation_failed').message, /not a Life OS import/);
  assert.match(isError(run(notion([]), cmd('import.preview', { text: 'x'.repeat(50001) })), 422, 'validation_failed').message, /too long/);
  const many = { ...ANSWER, goals: Array.from({ length: 9 }, (_, i) => ({ title: `G${i}` })) };
  assert.match(isError(run(notion([]), cmd('import.preview', { text: JSON.stringify(many) })), 422, 'validation_failed').message, /at most 8/);
  isError(run(notion([]), cmd('import.preview', { text: JSON.stringify(ANSWER), app: 'Bard' })), 400, 'invalid_args');
  // curly quotes and trailing commas from a chat app still read
  const curly = JSON.stringify({ format: 'lifeos.import.v1', goals: [{ title: 'ZZ curly' }] }).replace(/"/g, '“') ;
  isResult(run(notion([]), cmd('import.preview', { text: curly })), 'preview');
  const prior = { object: 'page', id: U(50), url: 'https://example.invalid/50', properties: { Title: T('Import — ChatGPT — ZZ plan'), Date: { type: 'date', date: { start: '2026-11-20' } } } };
  const b = isResult(run(notion([]), cmd('import.preview', { text: paste(ANSWER), app: 'ChatGPT' }), { imports: [prior] }), 'preview');
  assert.equal(b.preview.duplicate.on, '2026-11-20'); assert.match(b.warnings[0], /^Already imported on 2026-11-20/);
});

test('import.start: records the import and queues import_chat with the job; children take their parent\'s Area', () => {
  const include = ['goal:G1', 'goal:G2', 'project:P1', 'task:0', 'task:1', 'decision:0', 'commitment:0', 'idea:0', 'idea:1', 'goal:G3'];
  const b = isResult(run(notion([]), { ...cmd('import.start', { text: paste(ANSWER), app: 'ChatGPT', include, areas: { 'goal:G2': { primary: U(903) } } }), is_test: true }, { viaTest: true }), 'queued', 202);
  assert.equal(b.entity.title, 'Import — ChatGPT — ZZ plan'); assert.equal(b.entity.id, U(777));
  assert.match(b.next, /^Importing 9 items: .*then the plan is drafted/);
  return b;
});

test('import.start: the job shape import_chat gets', () => {
  const include = ['goal:G1', 'goal:G2', 'project:P1', 'project:P2', 'task:0', 'task:1', 'decision:0', 'commitment:0', 'idea:1'];
  let call = null;
  const req = { ...cmd('import.start', { text: paste(ANSWER), app: 'ChatGPT', include, areas: { 'goal:G2': { primary: U(903) }, 'project:P2': { primary: U(901) } } }), is_test: true };
  // capture what Start import was given
  const fake = notion([]);
  const r = run(fake, req, { viaTest: true });
  assert.equal(r.status, 202);
  // recompute the job the same way (pure): the Import plan node's output is what Start import receives
  const nodes = {};
  const $ = n => nodes[n];
  nodes.Route = { first: () => ({ json: new Function('$input', '$', ROUTE)({ first: () => ({ json: req }) }, () => ({ isExecuted: false }))[0].json }) };
  nodes['Import check'] = { first: () => ({ json: new Function('$input', '$', ICHECK)({}, $)[0].json }) };
  nodes['Read areas (import)'] = { first: () => ({ json: AREAS }) };
  nodes['Find import'] = { first: () => ({ json: { object: 'list', results: [] } }) };
  const P = new Function('$input', '$', IPLAN)({}, $)[0].json;
  call = P.job;
  assert.equal(P.private, true, 'a private Area (PhD) is used, so the import record is private');
  assert.equal(P.create_body.properties.Sensitivity.select.name, 'Private');
  assert.equal(P.create_body.properties['Content Hash'].rich_text[0].text.content, `import:${P.hash}`);
  const g1 = call.goals.find(g => g.key === 'goal:G1'), g2 = call.goals.find(g => g.key === 'goal:G2');
  const dec = call.others.find(o => o.key === 'decision:0');
  assert.equal(dec.detail, null, 'the reconciler writes detail to Chosen Option, so alternatives never go there');
  assert.equal(dec.alternatives, 'Large firms');
  assert.equal(g1.ladder, 'GOAL'); assert.equal(g1.area, 'Technology'); assert.deepEqual(g1.secondaryAreaIds, [U(903)]);
  assert.deepEqual(g1.writes, { outcomeType: 'Milestone', baseline: 0, target: 100000, targetDate: '2027-12-31' });
  assert.deepEqual(g1.observation, { value: 12000, on: '2026-11-01' });
  assert.equal(g1.plan.label, `ChatGPT — ZZ plan, ${call.today.slice(8, 10).replace(/^0/, '')} ${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][Number(call.today.slice(5, 7)) - 1]}`);
  assert.equal(g1.plan.milestones.length, 2);
  assert.equal(g2.ladder, 'ASPIRATION'); assert.equal(g2.area, 'Health & Fitness'); assert.equal(g2.plan, undefined);
  const p1 = call.others.find(x => x.key === 'project:P1'), p2 = call.others.find(x => x.key === 'project:P2');
  assert.equal(p1.parentKey, 'goal:G1'); assert.equal(p1.area, 'Technology'); assert.equal(p2.area, 'Technology', 'your choice beats the chat\'s');
  assert.equal(call.others.find(x => x.ladder === 'COMMITMENT').people[0], 'a client');
  assert.equal(call.tasks[0].parentKey, 'project:P1'); assert.equal(call.tasks[0].due, '2026-12-01'); assert.equal(call.tasks[1].parentKey, null);
  assert.equal(call.count, 9);
});

test('import.start: needs an Area for each goal, something ticked, a new answer; recording or starting failures say so', () => {
  const t = paste(ANSWER);
  assert.match(isError(run(notion([]), cmd('import.start', { text: t, include: ['goal:G2'] })), 422, 'validation_failed').message, /Choose an Area for "ZZ Learn piano"/);
  assert.match(isError(run(notion([]), cmd('import.start', { text: t, include: ['goal:G3'] })), 422, 'validation_failed').message, /Nothing is ticked/);
  assert.match(isError(run(notion([]), cmd('import.start', { text: t, include: ['goal:G1'], areas: { 'goal:G1': { primary: U(999) } } })), 422, 'validation_failed').message, /Area was not found/);
  isError(run(notion([]), cmd('import.start', { text: t })), 400, 'invalid_args');
  const prior = { object: 'page', id: U(50), url: 'https://example.invalid/50', properties: { Title: T('x') }, created_time: '2026-11-20T10:00:00Z' };
  assert.match(isError(run(notion([]), cmd('import.start', { text: t, include: ['goal:G1'] }), { imports: [prior] }), 422, 'validation_failed').message, /already imported on 2026-11-20/);
  assert.match(isError(run(notion([]), cmd('import.start', { text: t, include: ['goal:G1'] }), { createFails: true }), 503, 'upstream_unavailable').message, /could not be recorded/);
  assert.match(isError(run(notion([]), cmd('import.start', { text: t, include: ['goal:G1'] }), { startFails: true }), 503, 'upstream_unavailable').message, /recorded but could not be started/);
});

test('import: the same answer with different spacing has the same hash; a changed answer does not', () => {
  const h = obj => { const n = new Function(ILIB + 'return x => importHash(importNormalise(x).data);')(); return n(obj); };
  assert.equal(h(ANSWER), h(JSON.parse(JSON.stringify(ANSWER))));
  assert.notEqual(h(ANSWER), h({ ...ANSWER, summary: 'Different' }));
});

// ---- Phase 6A (contract 1.6): review.answer (Postgres) and task.logMinutes (Notion)
// A fake review_items table that runs the same rules as review_answer.sql
function reviewDb(rows) {
  const CLASS = { more_important: 'reprioritisation', bigger: 'bad_planning', avoiding: 'avoidance' };
  return { rows, answer(C) {
    const t = rows.find(r => r.date === C.date && r.task === C.taskId && r.is_test === C.is_test);
    if (!t) return { found: false, closed: false, same: false, updated: null };
    const same = t.answer === C.answer;
    if (t.closed) return { found: true, closed: true, same, updated: null };
    t.answer = C.answer; t.classification = C.answer === 'out_of_time' ? (t.over === false ? 'failure' : 'bad_planning') : CLASS[C.answer];
    return { found: true, closed: false, same, updated: JSON.stringify({ answer: t.answer, classification: t.classification }) };
  } };
}
test('review.answer: saves the answer for that day and task, recorded; changing it is allowed until the day closes', () => {
  const db = reviewDb([{ date: '2026-12-15', task: U(1), is_test: false, over: false, answer: null }]);
  const b = isResult(run(null, cmd('review.answer', { date: '2026-12-15', taskId: U(1), answer: 'out_of_time' }), { review: C => db.answer(C) }), 'recorded');
  assert.equal(b.verifiedWhat, 'Answer saved: Ran out of time'); assert.equal(db.rows[0].classification, 'failure');
  isResult(run(null, cmd('review.answer', { date: '2026-12-15', taskId: U(1), answer: 'avoiding' }), { review: C => db.answer(C) }), 'recorded');
  assert.equal(db.rows[0].classification, 'avoidance');
  const again = isResult(run(null, cmd('review.answer', { date: '2026-12-15', taskId: U(1), answer: 'avoiding' }), { review: C => db.answer(C) }), 'recorded');
  assert.equal(again.replayed, true);
});
test('review.answer: closed day 409 stale; unknown task 404; bad args 400; Postgres failure 503 retryable; webhook never touches test rows', () => {
  const db = reviewDb([{ date: '2026-12-14', task: U(1), is_test: false, closed: true }, { date: '2026-12-15', task: U(2), is_test: true }]);
  const go = (args, o = {}) => run(null, cmd('review.answer', args), { review: C => db.answer(C), ...o });
  isError(go({ date: '2026-12-14', taskId: U(1), answer: 'bigger' }), 409, 'stale');
  isError(go({ date: '2026-12-15', taskId: U(2), answer: 'bigger' }), 404, 'not_found');
  isError(go({ date: '2026-12-15', taskId: U(2), answer: 'done' }), 400, 'invalid_args');
  isError(go({ date: 'today', taskId: U(2), answer: 'bigger' }), 400, 'invalid_args');
  assert.equal(isError(run(null, cmd('review.answer', { date: '2026-12-15', taskId: U(2), answer: 'bigger' }), { review: () => ({ error: 'down' }) }), 503, 'upstream_unavailable').retryable, true);
  const viaTest = run(null, { ...cmd('review.answer', { date: '2026-12-15', taskId: U(2), answer: 'bigger' }), is_test: true }, { review: C => db.answer(C), viaTest: true });
  assert.equal(viaTest.status, 200);
});
test('task.logMinutes: writes Actual Minutes only, reads back, applied; retry writes nothing; cancelled refused; stale on change', () => {
  const fake = notion([task(1, { status: 'Completed' }), task(2, { status: 'Cancelled' }), task(3, { status: 'Completed', am: 10 })]);
  const b = isResult(run(fake, cmd('task.logMinutes', { taskId: U(1), actualMinutes: 50 }, { actualMinutes: null })), 'applied');
  assert.equal(b.verifiedWhat, '50 min logged'); assert.equal(fake.db.get(U(1)).properties.Status.select.name, 'Completed');
  assert.deepEqual(isResult(run(fake, cmd('task.logMinutes', { taskId: U(1), actualMinutes: 50 })), 'applied').warnings, ['This was already done; nothing was changed']);
  isError(run(fake, cmd('task.logMinutes', { taskId: U(2), actualMinutes: 5 })), 422, 'validation_failed');
  isError(run(fake, cmd('task.logMinutes', { taskId: U(3), actualMinutes: 5 }, { actualMinutes: null })), 409, 'stale');
  isError(run(fake, cmd('task.logMinutes', { taskId: U(3), actualMinutes: 2000 })), 400, 'invalid_args');
  isError(run(fake, cmd('task.logMinutes', { taskId: U(3) })), 400, 'invalid_args');
});
