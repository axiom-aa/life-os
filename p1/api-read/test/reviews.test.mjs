// Phase 6A: /views/reviews. Route → "Read review items" (synthetic Postgres row) → Review reads → "Notion query (reviews)"
// (synthetic pages) → Shape reviews. Validated against the 1.6 schema set (p5c/schemas/v1/reviews.json).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const SRC = new URL('../src/', import.meta.url);
const code = f => readFileSync(new URL(f, SRC), 'utf8');
const routeCode = code('route.js'), readsCode = code('review_reads.js'), shapeCode = code('shape_reviews.js');
const SCHEMA_DIR = new URL('../../../p5c/schemas/v1/', import.meta.url);
const schemas = new Map();
const load = n => { if (!schemas.has(n)) schemas.set(n, JSON.parse(readFileSync(new URL(n, SCHEMA_DIR), 'utf8'))); return schemas.get(n); };
const { check } = await import('../../../pwa_src/v05/tests/lib/schema.js');
// The shared checker loads $refs from pwa_src; validate the 1.6 reviews data block directly against its own schema
const validateReviews = body => check(body.data, load('reviews.json').allOf[1].properties.data, load('reviews.json'));

const TASKS = '677c42f7-3830-4a41-ab50-db4cd9d4496f';
const U = n => `cccccccc-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T = (n, o = {}) => ({ object: 'page', id: U(n), url: 'https://www.notion.so/' + n, parent: { type: 'data_source_id', data_source_id: TASKS }, properties: {
  Task: { type: 'title', title: [{ plain_text: o.title || `Task ${n}` }] },
  Status: { type: 'select', select: { name: o.status || 'Next' } },
  'Scheduled For': { type: 'date', date: o.sched ? { start: o.sched } : null },
  'Due Date': { type: 'date', date: o.due ? { start: o.due } : null },
  'Est. Minutes': { type: 'number', number: o.est === undefined ? 45 : o.est },
  'Actual Minutes': { type: 'number', number: o.act === undefined ? null : o.act },
  'Defer Count': { type: 'number', number: o.defer ?? 0 },
  'Effective Sensitivity': { type: 'formula', formula: { type: 'string', string: o.sens || 'Normal — from area' } },
} });
const row = (n, o = {}) => ({ task_id: U(n), planned_reason: o.reason || 'scheduled', completed: !!o.completed, answer: o.answer || null, answered_at: null,
  day_over_capacity: o.over ?? false, closed: !!o.closed });

function run({ date, rows, pages, fault, weekly = null }) {
  const nodes = { Webhook: { isExecuted: true } };
  const $ = n => { if (!nodes[n]) throw new Error('no node ' + n); return nodes[n]; };
  const C = new Function('$input', '$', routeCode)({ first: () => ({ json: { body: { resource: 'views/reviews', params: {}, requestId: 'r' } } }) }, $)[0].json;
  nodes.Route = { first: () => ({ json: C }) };
  const pgRow = fault === 'pg' ? { error: 'boom' } : { review_date: date, items: JSON.stringify(rows), weekly };
  nodes['Read review items'] = { first: () => ({ json: pgRow }) };
  const q = new Function('$input', '$', readsCode)({ first: () => ({ json: pgRow }) }, $)[0].json;
  const notion = fault === 'notion' ? [{ json: { object: 'error', status: 502 } }] : [{ json: { object: 'list', results: pages, has_more: false } }];
  nodes['Notion query (reviews)'] = { all: () => notion };
  const out = new Function('$input', '$', shapeCode)({ all: () => notion }, $)[0].json;
  return { C, q, ...out };
}
const D = '2026-12-15';

test('route: views/reviews is on, reads Postgres first (no Notion reads listed), 1.6 commands offered', () => {
  const { C, q } = run({ date: D, rows: [], pages: [] });
  assert.equal(C.kind, 'reviews'); assert.deepEqual(C.reads, []); assert.deepEqual(Object.keys(C.pg), ['user_id', 'today']);
  assert.ok(C.features.commands.includes('review.answer') && C.features.commands.includes('task.logMinutes'));
  assert.equal(q.body.filter.or[0].date.equals, D); assert.equal(q.body.filter.or[2].last_edited_time.on_or_after, D);
});
test('open review: stored rows with answers, completed tasks needing minutes, a task added after 20:30; validates', () => {
  const pages = [T(1, { sched: D, defer: 2 }), T(2, { sched: D, status: 'Completed' }), T(3, { due: D }), T(4, { sched: D, status: 'Completed', act: 40 }),
    T(5, { sched: D }), T(6, { sched: '2026-12-16' }), T(7, { sched: D, status: 'Cancelled' })];
  const rows = [row(1, { reason: 'briefing_top', answer: 'avoiding' }), row(2, { completed: false }), row(3, { reason: 'due' }), row(4, { completed: true }), row(6)];
  const r = run({ date: D, rows, pages });
  assert.equal(r.status, 200); assert.deepEqual(validateReviews(r.body), []);
  const d = r.body.data;
  assert.equal(d.state, 'open'); assert.equal(d.date, D);
  const by = Object.fromEntries(d.tasks.map(t => [t.ref.title, t]));
  assert.equal(by['Task 1'].answerLabel, 'Avoiding it'); assert.equal(by['Task 1'].canAnswer, true); assert.equal(by['Task 1'].deferCount, 2);
  assert.equal(by['Task 2'].completed, true); assert.equal(by['Task 2'].needsMinutes, true); assert.equal(by['Task 2'].canAnswer, false);
  assert.equal(by['Task 4'].needsMinutes, false);
  assert.equal(by['Task 5'].inReview, false); assert.equal(by['Task 5'].canAnswer, false, 'added after 20:30: no question until tomorrow’s run');
  assert.ok(by['Task 6'], 'a stored task moved to another day after 20:30 stays in the review');
  assert.ok(!by['Task 7'], 'cancelled and not stored: left out');
  assert.deepEqual(d.counts, { planned: 6, completed: 2, open: 4, answered: 1, toAnswer: 2, missingMinutes: 1 });
  assert.equal(d.tasks[0].plannedReason, 'briefing_top', 'open first, top 3 first');
  assert.equal(d.answers.length, 4);
});
test('not ready before 20:30: planned tasks without questions; closed day: no questions', () => {
  let r = run({ date: D, rows: [], pages: [T(1, { sched: D }), T(2, { sched: D, status: 'Completed' })] });
  assert.equal(r.body.data.state, 'not_ready'); assert.ok(r.body.data.tasks.every(t => !t.canAnswer)); assert.equal(r.body.data.counts.missingMinutes, 1);
  assert.deepEqual(validateReviews(r.body), []);
  r = run({ date: D, rows: [row(1, { closed: true, answer: 'bigger' })], pages: [T(1, { sched: D })] });
  assert.equal(r.body.data.state, 'closed'); assert.equal(r.body.data.tasks[0].canAnswer, false); assert.equal(r.body.data.tasks[0].answerLabel, 'Turned out bigger');
});
test('privacy and failures: unknown sensitivity omitted and counted, private marked; Postgres or Notion failure 503', () => {
  const r = run({ date: D, rows: [row(1), row(2)], pages: [T(1, { sched: D, sens: '🔒 Private — failing closed' }), T(2, { sched: D, sens: '🔒 Private — set on record' })] });
  assert.equal(r.body.omitted.sensitivityUnknown, 1); assert.equal(r.body.data.tasks.length, 1); assert.equal(r.body.data.tasks[0].ref.private, true);
  assert.equal(run({ date: D, rows: [], pages: [], fault: 'pg' }).status, 503);
  assert.equal(run({ date: D, rows: [], pages: [], fault: 'notion' }).status, 503);
  const gone = run({ date: D, rows: [row(1), row(9)], pages: [T(1, { sched: D })] });
  assert.equal(gone.body.data.tasks.length, 1); assert.equal(gone.body.warnings[0].code, 'partial_rollup');
});

test('weekly (1.7): the stored weekly review rides along; none → null; unreadable → warning, not an error', () => {
  const review = { lead: 'One task was avoided twice.', sections: [{ n: 1, key: 'happened', question: 'What happened?', answer: '3 tasks completed.', items: [] }],
    recommendations: [{ text: 'Cut the task to a first step.', refs: [] }], numbers: { tasksCompleted: 3 } };
  const r = run({ date: D, rows: [], pages: [], weekly: { week_start: '2026-12-14', week_end: '2026-12-20', generated_at: '2026-12-20T19:00:40Z', source: 'model', review: JSON.stringify(review) } });
  assert.equal(r.body.data.weekly.lead, 'One task was avoided twice.'); assert.equal(r.body.data.weekly.weekEnd, '2026-12-20');
  assert.deepEqual(validateReviews(r.body), []);
  assert.equal(run({ date: D, rows: [], pages: [] }).body.data.weekly, null);
  const bad = run({ date: D, rows: [], pages: [], weekly: { week_start: '2026-12-14', review: '{' } });
  assert.equal(bad.status, 200); assert.equal(bad.body.data.weekly, null); assert.equal(bad.body.warnings[0].code, 'formula_unreadable');
});
