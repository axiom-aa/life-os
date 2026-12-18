// Local tests for the api-read Code nodes: run Route and Shape as n8n would, against synthetic Notion pages,
// and validate every response against the PWA's schemas/v1. Run: node --test (from p1/api-read).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validate } from '../../../pwa_src/v05/tests/lib/schema.js';

const SRC = new URL('../src/', import.meta.url);
const routeCodeOn = readFileSync(new URL('route.js', SRC), 'utf8');
const routeCodeOff = routeCodeOn.replace('today: true, notifications: true, reviews: true', 'today: false, notifications: false, reviews: false');
let routeCode = routeCodeOn;
const shapeCode = readFileSync(new URL('shape.js', SRC), 'utf8');
const todayCode = readFileSync(new URL('shape_today.js', SRC), 'utf8');
const notificationsCode = readFileSync(new URL('shape_notifications.js', SRC), 'utf8');
const stampCode = readFileSync(new URL('stamp_contract.js', SRC), 'utf8');
const DS = { goals: 'e9cce342-1db9-47e9-9c78-ce683dbee867', milestones: 'a857ad40-8a6a-48da-9c80-55402a9e5114', tasks: '677c42f7-3830-4a41-ab50-db4cd9d4496f',
  projects: '003df1d5-0b95-4942-895e-d1e29ff8834b', dq: '8cc5c6da-17b9-4c8c-918c-04963f44a4c1', inbox: '0764216a-e243-4b57-9344-4665f6f3433d', areas: '94d4a325-d0d7-4c5f-b57c-fa8c881e6dcd' };
const U = n => `bbbbbbbb-0000-4000-8000-${String(n).padStart(12, '0')}`;

// Notion property builders
const T = s => ({ type: 'title', title: [{ plain_text: s }] });
const R = s => ({ type: 'rich_text', rich_text: s == null ? [] : [{ plain_text: s }] });
const N = x => ({ type: 'number', number: x ?? null });
const S = x => ({ type: 'select', select: x == null ? null : { name: x } });
const D = x => ({ type: 'date', date: x == null ? null : { start: x } });
const B = x => ({ type: 'checkbox', checkbox: !!x });
const L = ids => ({ type: 'relation', relation: (ids || []).map(id => ({ id })), has_more: false });
const F = x => ({ type: 'formula', formula: typeof x === 'number' ? { type: 'number', number: x } : typeof x === 'boolean' ? { type: 'boolean', boolean: x } : { type: 'string', string: x ?? null } });
const RU = x => ({ type: 'rollup', rollup: { type: 'number', number: x ?? null } });
const page = (ds, n, props, extra = {}) => ({ object: 'page', id: U(n), url: `https://www.notion.so/${U(n).replace(/-/g, '')}`, created_time: '2026-11-20T10:00:00.000Z', parent: { type: 'data_source_id', data_source_id: DS[ds] }, properties: props, ...extra });

const AREA = page('areas', 900, { Name: T('Technology'), 'Default Sensitivity': S('Normal') });
const goalActive = page('goals', 1, { Goal: T('Ship the test app'), Status: S('Active'), Area: L([U(900)]), 'Secondary Areas': L([]), Priority: S('High'), 'Outcome Type': S('Creation'),
  Metric: R('Workflows live'), Unit: R('workflows'), Baseline: N(0), Target: N(4), 'Start Date': D('2026-10-01'), 'Target Date': D('2027-01-10'), 'Load Type': S('Advancement'),
  'Effective Sensitivity': F('Normal — from area'), 'Milestone Count': RU(2), 'Weight Sum': RU(100), 'Weights Valid': F('✓ Weights sum to 100'), 'Progress %': RU(20), 'Expected %': F(45.2), 'Variance pp': F(-25.2),
  Health: F('🟠 At Risk'), 'Hours To Recover': F(5.04), 'Observed Value': N(0), 'Observed On': D('2026-11-20'), 'Observation Source': S('You'), 'Observation Verified': B(false), 'Observation Evidence': R('n8n list'),
  'Scope Known': F(true), 'Scope Total Hours': RU(20), 'Scope Done Hours': RU(6), 'Scope Banked Hours': RU(4), 'Scope Obsolete Hours': RU(0), 'Scope Remaining Hours': F(14), 'Scope Progress %': F(30), 'Scope Unknown Count': RU(0),
  'Actual Minutes Logged': RU(75), 'Actual Count Logged': RU(2), Projects: L([U(200)]), 'Admission Ready': F('✓ Ready to activate') });
const goalInc = page('goals', 2, { Goal: T('Bake bread'), Status: S('Incubating'), Area: L([U(900)]), Priority: S('Medium'), 'Outcome Type': S('Practice'), Metric: R(null), Unit: R(null), Baseline: N(null), Target: N(null),
  'Start Date': D('2026-10-14'), 'Target Date': D(null), 'Effective Sensitivity': F('🔒 Private — set on record'), 'Milestone Count': RU(3), 'Weight Sum': RU(90), 'Weights Valid': F('✗ Weights sum to 90'), 'Progress %': RU(0),
  'Expected %': F(30), Health: F('🔴 Failing'), 'Scope Known': F(false), 'Scope Unknown Count': RU(3), 'Scope Done Hours': RU(0), 'Scope Banked Hours': RU(0), 'Actual Count Logged': RU(0), 'Actual Minutes Logged': RU(0), Projects: L([]),
  'Admission Ready': F('✗ Missing: Metric, Unit, Baseline, Target, Target Date') });
const goalUnknown = page('goals', 3, { Goal: T('No sensitivity'), Status: S('Active'), 'Effective Sensitivity': F(''), 'Milestone Count': RU(0) });
const ms1 = page('milestones', 101, { Milestone: T('M1'), Goal: L([U(1)]), Sequence: N(1), Weight: N(40), Status: S('Done'), 'Completion %': N(100), 'Task-Derived %': F(100), 'Completion Source': F('✓ Agrees'), 'Est. Hours': N(4),
  'Is Banked': F(true), 'Banked Hours': N(4), 'Banked On': D('2026-11-10'), 'Scope Size Hours': F(4), 'Scope Done Hours': F(4), 'Banking Check': F(''), 'Reward-worthy': B(true), 'Definition of Done': R('Done when it works') });
const ms2 = page('milestones', 102, { Milestone: T('M2'), Goal: L([U(1)]), Sequence: N(2), Weight: N(60), Status: S('In Progress'), 'Completion %': N(12.5), 'Task-Derived %': F(-1), 'Completion Source': F('Manual — no tasks yet'), 'Est. Hours': N(16),
  'Is Banked': F(false), 'Scope Size Hours': F(16), 'Scope Done Hours': F(2), 'Banking Check': F(''), 'Target Date': D('2026-12-20') });
const proj = page('projects', 200, { Project: T('Test project'), Status: S('Active'), Goal: L([U(1)]), 'Next Action': L([U(301)]), 'Effective Sensitivity': F('Normal'), 'Last Activity': D('2026-11-12'), 'Days Since Activity': F(13),
  'Est. Minutes Done': RU(60), 'Est. Minutes Total': RU(150), 'Unestimated Tasks': RU(1), 'Open Task Count': RU(2) });
const t1 = page('tasks', 301, { Task: T('Write rules'), Status: S('Next'), Project: L([U(200)]), Milestone: L([U(102)]), Area: L([U(900)]), 'Est. Minutes': N(60), 'Actual Minutes': N(null), Energy: S('Deep'),
  'Scheduled For': D('2026-11-26'), 'Defer Count': N(null), 'Created By': S('Decomposer'), 'Blocked By': L([]), 'Effective Sensitivity': F('Normal') });
const t2 = page('tasks', 302, { Task: T('Pick a library'), Status: S('In Progress'), Project: L([U(200)]), Milestone: L([U(102)]), 'Est. Minutes': N(null), 'Actual Minutes': N(0), Energy: S('Shallow'), 'Blocked By': L([U(301), U(399)]),
  'Effective Sensitivity': F('Private'), 'Due Date': D('2026-11-27T09:00:00.000+00:00') });
const t3 = page('tasks', 303, { Task: T('Done thing'), Status: S('Completed'), Project: L([U(200)]), 'Est. Minutes': N(30), 'Actual Minutes': N(45), 'Effective Sensitivity': F('Normal') });
const tUnknown = page('tasks', 304, { Task: T('Unknown'), Status: S('Next'), 'Effective Sensitivity': F(null) });
const planJson = JSON.stringify({ plan_id: 'abc123', schedule: { verdict: 'tight' }, milestones: [{ seq: 2, name: 'Second', est_hours: 6, weight: 60, target_date: '2026-12-20' }, { seq: 1, name: 'First', est_hours: 4, weight: 40, target_date: null }] });
const dqPlan = page('dq', 401, { Conflict: T('Plan — Ship the test app'), Type: S('Plan Approval'), Status: S('Applied'), Severity: S('Medium'), 'Authority Level': S('2 — Ask first'), 'Affected Goals': L([U(1)]),
  'Affected Projects': L([]), 'Affected Areas': L([U(900)]), Recommendation: R('Accept'), Rationale: R('Fits'), 'Options & Costs': R('A or B'), 'Plan JSON': R(planJson), 'Your Decision': S('Accepted'), 'Effective Sensitivity': F('Normal'), Detected: D('2026-11-20') });
const dqClosed = page('dq', 403, { Conflict: T('Closed fallback'), Type: S('Capacity'), Status: S('Awaiting You'), 'Effective Sensitivity': F('🔒 Private — failing closed') });
const dqCap = page('dq', 402, { Conflict: T('Capacity clash'), Type: S('Capacity'), Status: S('Awaiting You'), Severity: S('High'), 'Authority Level': S('3 — Never autonomous'), 'Affected Goals': L([U(1), U(3)]),
  'Competing Items': R('Task A vs Task B'), 'Effective Sensitivity': F('Normal'), Detected: D(null) });
const inb1 = page('inbox', 501, { Item: T('Maybe bake'), Type: S('Ambiguous Match'), Status: S('New'), 'Suggested Action': S('Clarify'), 'Suggested Area': L([U(900)]), 'Mention Count': N(1), 'Promotion Signal': F('1 mention'), Confidence: N(0.55),
  Detail: R('Could be either'), Evidence: R('"bread"'), 'Effective Sensitivity': F('Normal'), Created: D('2026-11-21') });
const inb2 = page('inbox', 502, { Item: T('Track water'), Type: S('Idea'), Status: S('New'), 'Mention Count': N(3), 'Promotion Signal': F('🔥 Raised 3 times'), 'Effective Sensitivity': F('Private') });
const inb3 = page('inbox', 503, { Item: T('Handled one'), Type: S('Unclear'), Status: S('Reviewed'), 'Mention Count': N(1), 'Promotion Signal': F('— Handled'), 'Effective Sensitivity': F('Normal') });
const ALL = [AREA, goalActive, goalInc, goalUnknown, ms1, ms2, proj, t1, t2, t3, tUnknown, dqPlan, dqCap, dqClosed, inb1, inb2, inb3];

function run(request, { fault = null, webhook = true, today = true, pgRows = null } = {}) {
  routeCode = today ? routeCodeOn : routeCodeOff;
  const routeFn = new Function('$input', '$', routeCode);
  const nodes = { Webhook: { isExecuted: webhook } };
  const routeOut = routeFn({ first: () => ({ json: webhook ? { body: request } : request }) }, name => { if (!nodes[name]) throw new Error(`no node ${name}`); return nodes[name]; });
  const C = routeOut[0].json;
  nodes.Route = { first: () => ({ json: C }) };
  if (C.ok && C.reads.length) {
    // Fake Notion: one response per read, filtered only by data source (the filters are checked separately)
    const items = C.reads.map(r => {
      if (fault === 'error') return { json: { object: 'error', status: 502, code: 'bad_gateway' } };
      const ds = r.url.match(/data_sources\/([0-9a-f-]+)\/query/)[1];
      return { json: { object: 'list', results: ALL.filter(p => p.parent.data_source_id === ds), has_more: false, next_cursor: null } };
    });
    if (fault === 'missing') items.pop();
    nodes['Notion query'] = { all: () => items };
  }
  if (C.ok && C.kind === 'today') {   // the Today branch: Read briefing → Shape today
    const out = new Function('$input', '$', todayCode)({ all: () => (pgRows || []).map(json => ({ json })) }, name => nodes[name]);
    return { C, ...out[0].json };
  }
  if (C.ok && C.kind === 'notifications') {
    const out = new Function('$input', '$', notificationsCode)({ first: () => ({ json: (pgRows || [])[0] }) }, name => nodes[name]);
    return { C, ...out[0].json };
  }
  const shapeFn = new Function('$input', '$', shapeCode);
  const out = shapeFn({}, name => { if (!nodes[name]) throw new Error(`Referenced node is unexecuted: ${name}`); return nodes[name]; });
  const stamped = new Function('$input', '$', stampCode)({ all: () => out }, name => nodes[name]);
  return { C, ...stamped[0].json };
}
const SCHEMA = { goals: 'goals.json', tasks: 'tasks.json', projects: 'projects.json', decisions: 'decisions.json', inbox: 'inbox.json' };
const ok = (resource, params = {}) => {
  const r = run({ resource, params, user: 'owner@example.com', requestId: 'r-1', gatewayVersion: '0.1.0' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(validate(r.body, 'envelope.json'), [], 'envelope');
  const file = resource.startsWith('views/goals/') ? 'goal-detail.json' : SCHEMA[resource.slice(6)];
  assert.deepEqual(validate(r.body.data, file), [], file);
  return r.body;
};

test('session: contract 1.7.0, the commands on, and (1.3) the Areas with known sensitivity; validates', () => {
  const r = run({ resource: 'session', params: {}, user: 'owner@example.com', requestId: 'r', gatewayVersion: '0.1.0' });
  assert.equal(r.status, 200); assert.equal(r.C.reads.length, 1, 'one read: the Areas');
  assert.ok(r.body.areas.length > 0);
  for (const a of r.body.areas) { assert.match(a.id, /^[0-9a-f-]{36}$/); assert.equal(typeof a.title, 'string'); assert.equal(typeof a.private, 'boolean'); }
  assert.deepEqual(r.body.areas.map(a => a.title), [...r.body.areas.map(a => a.title)].sort((x, y) => x.localeCompare(y)));
  assert.deepEqual(validate(r.body, 'session.json'), []);
  assert.equal(r.body.server.contract, '1.7.0'); assert.equal(r.body.server.gateway, '0.1.0');
  assert.deepEqual(r.body.features.commands, ['task.complete', 'task.reopen', 'decision.answer', 'decision.revise', 'inbox.discard', 'inbox.defer', 'inbox.clarify', 'inbox.restore', 'milestone.setCompletion', 'milestone.useTaskDerived', 'milestone.complete', 'milestone.reopen', 'outcome.observe', 'capture.item', 'inbox.promote', 'goal.plan', 'import.preview', 'import.start', 'notifications.markRead', 'review.answer', 'task.logMinutes']);
  assert.equal(r.body.features.views.reviews, true);
  assert.equal(r.body.features.views.today, true);
  assert.equal(r.body.features.views.notifications, true);
  assert.equal(r.body.features.push, true);
});

test('goals: non-terminal goals, unknown sensitivity omitted and counted, private marked', () => {
  const b = ok('views/goals');
  assert.equal(b.omitted.sensitivityUnknown, 1);
  const [a, inc] = b.data.goals;
  assert.equal(a.status, 'Active'); assert.equal(inc.status, 'Incubating'); assert.equal(inc.ref.private, true);
  assert.equal(a.card.secondary.milestonePercent, 20);
  assert.equal(a.card.health.label, 'Behind the straight-line time benchmark by 25.2 points');
  assert.equal(a.card.outcome.label, 'Workflows live 0 of 4 workflows (observed 20 Nov, you)');
  assert.equal(a.card.scope.label, '6 h done (estimated) · 14 h to go');
  assert.equal(inc.card.secondary.weightsValid, false);
  assert.match(inc.card.secondary.label, /sum 90/);
  assert.equal(inc.card.health, null, 'no health for a goal that is not Active');
  assert.deepEqual(inc.card.planning, { admissionReady: false, missing: ['Metric', 'Unit', 'Baseline', 'Target', 'Target Date'], milestoneCount: 3, canPlan: false });
  assert.equal(inc.card.scope.label, 'Scope not estimated (3 milestones)');
  assert.ok(b.warnings.some(w => w.code === 'weights_invalid'));
});

test('goal detail: progress block, milestones in sequence with banking, open tasks, plan approval', () => {
  const b = ok(`views/goals/${U(1)}`);
  const d = b.data;
  assert.equal(d.progress.milestones.health, 'At Risk');
  assert.deepEqual(d.goal.expected, { observedValue: 0, observedOn: '2026-11-20' });   // contract 1.2: outcome.observe compare-and-set
  assert.equal(d.progress.milestones.recovery.label, 'about 5 h, estimated');
  assert.equal(d.progress.milestones.benchmark.percent, 45.2);
  assert.equal(d.progress.outcome.observed.value, 0, 'an observed 0 is real');
  assert.deepEqual(d.progress.scope, { unit: 'hours-equivalent', banked: 4, provisional: 2, obsolete: 0, remaining: 14, total: 20, percent: 30, unestimatedMilestones: 0, label: '6 h done (estimated) · 14 h to go', note: 'Estimated work completed, not hours worked' });
  assert.equal(d.progress.effort.label, '1 h 15 min logged');
  assert.deepEqual(d.milestones.map(m => [m.sequence, m.banking.state, m.completionSource]), [[1, 'banked', 'agrees'], [2, 'provisional', 'no_tasks']]);
  assert.equal(d.milestones[1].targetDate, '2026-12-20');
  assert.deepEqual(d.openTasks.map(t => t.ref.title), ['Pick a library', 'Write rules']);
  assert.deepEqual(d.openTasks[0].blockedBy.map(x => x.title), ['Write rules'], 'only open blockers that exist');
  assert.equal(d.openTasks[0].dueDate, '2026-11-27');
  assert.equal(d.openTasks[0].milestone.private, true, 'a milestone shown on a private task is marked private');
  assert.deepEqual(d.planApproval, { ref: { id: U(401), title: 'Plan — Ship the test app', url: dqPlan.url, private: false }, type: 'Plan Approval', appliedState: 'applied' });
  assert.equal(d.projects[0].title, 'Test project');
});

test('goal detail: an Incubating goal has no benchmark or health; unknown-sensitivity and missing goals are 404', () => {
  const d = ok(`views/goals/${U(2)}`).data;
  assert.equal(d.progress.milestones.benchmark, null); assert.equal(d.progress.milestones.health, null);
  assert.equal(d.progress.milestones.percent, null); assert.equal(d.progress.milestones.weightsValid, false);
  assert.equal(d.progress.outcome.state, 'no_metric');
  for (const id of [U(3), U(999)]) {
    const r = run({ resource: `views/goals/${id}`, params: {}, requestId: 'r' });
    assert.equal(r.status, 404); assert.deepEqual(validate(r.body, 'error.json'), []); assert.equal(r.body.error.code, 'not_found');
  }
});

test('tasks: default hides cancelled, filters work, paging cursor, private marked', () => {
  const all = ok('views/tasks');
  assert.deepEqual(all.data.tasks.map(t => t.status), ['In Progress', 'Next', 'Completed']);
  assert.equal(all.omitted.sensitivityUnknown, 1);
  assert.equal(all.data.tasks[0].ref.private, true);
  assert.equal(all.data.tasks[2].actualMinutes, 45);
  assert.deepEqual(ok('views/tasks', { status: ['Next'] }).data.tasks.map(t => t.ref.title), ['Write rules']);
  assert.deepEqual(ok('views/tasks', { scheduledFor: '2026-11-26' }).data.tasks.map(t => t.ref.title), ['Write rules']);
  const p1 = ok('views/tasks', { limit: '2' });
  assert.equal(p1.data.tasks.length, 2); assert.equal(p1.data.nextCursor, '2');
  const p2 = ok('views/tasks', { limit: '2', cursor: '2' });
  assert.equal(p2.data.tasks.length, 1); assert.equal(p2.data.nextCursor, null);
});

test('projects: last recorded activity band and planned work label', () => {
  const [pr] = ok('views/projects').data.projects;
  assert.deepEqual(pr.lastRecordedActivity, { on: '2026-11-12', daysAgo: 13, band: 'going_quiet', label: 'Last recorded activity: 13 days ago' });
  assert.equal(pr.plannedWork.label, 'Planned work so far: 1 h of 2.5 h · 1 task without an estimate');
  assert.equal(pr.nextAction.title, 'Write rules'); assert.equal(pr.goal.title, 'Ship the test app');
});

test('decisions: plan milestones in sequence, answers per type, applied state, unknown-sensitivity refs hidden', () => {
  const env = ok('views/decisions'); const ds = env.data.decisions;
  assert.equal(env.omitted.sensitivityUnknown, 1, '"Private — failing closed" is unknown sensitivity: omitted and counted');
  assert.deepEqual(ds.map(d => d.ref.title), ['Capacity clash', 'Plan — Ship the test app']);
  const [cap, plan] = ds;
  assert.equal(cap.authorityLevel, 3); assert.equal(cap.allowedAnswers.length, 4); assert.equal(cap.detected, '2026-11-20');
  assert.deepEqual(cap.affected.goals.map(g => g.title), ['Ship the test app', null]);
  assert.equal(cap.competingItemsText, 'Task A vs Task B');
  assert.deepEqual(plan.allowedAnswers, ['Accepted', 'Modified', 'Rejected all']);
  assert.deepEqual(plan.plan, { planId: 'abc123', verdict: 'Tight for the target date', milestones: [
    { sequence: 1, title: 'First', estHours: 4, weight: 40, targetDate: null }, { sequence: 2, title: 'Second', estHours: 6, weight: 60, targetDate: '2026-12-20' }] });
});

test('inbox: needsYou for ambiguous items and 3+ mentions', () => {
  const d = ok('views/inbox').data;
  assert.equal(d.needsYouCount, 2);
  assert.equal(d.items.find(i => i.ref.title === 'Track water').promotionSignal, '🔥 Raised 3 times');
  assert.equal(d.items.find(i => i.ref.title === 'Maybe bake').promotionSignal, null, '"1 mention" is display text, not a signal');
  assert.equal(d.items.find(i => i.ref.title === 'Handled one').needsYou, false, 'a Reviewed item no longer needs you');
});

test('errors: bad params 400, gated views 404 not_available, Notion failure 503 retryable, missing read 503', () => {
  const e = (req, opts) => { const r = run({ requestId: 'r', params: {}, ...req }, opts); assert.deepEqual(validate(r.body, 'error.json'), []); return [r.status, r.body.error.code]; };
  assert.deepEqual(e({ resource: 'views/tasks', params: { status: 'Done' } }), [400, 'invalid_args']);
  assert.deepEqual(e({ resource: 'views/tasks', params: { scheduledFor: 'tomorrow' } }), [400, 'invalid_args']);
  assert.deepEqual(e({ resource: 'views/tasks', params: { limit: '500' } }), [400, 'invalid_args']);
  assert.deepEqual(e({ resource: 'views/rewards' }), [404, 'not_available']);
  assert.deepEqual(e({ resource: `views/goals/${U(1)}/history` }), [404, 'not_available']);
  assert.deepEqual(e({ resource: 'views/secrets' }), [404, 'not_found']);
  assert.deepEqual(e({ resource: 'views/goals' }, { fault: 'error' }), [503, 'upstream_unavailable']);
  assert.deepEqual(e({ resource: 'views/goals' }, { fault: 'missing' }), [503, 'upstream_unavailable']);
  const r = run({ resource: 'views/goals', params: {}, requestId: 'r' }, { fault: 'error' });
  assert.equal(r.body.error.retryable, true);
});

test('route: the test trigger shape (no webhook) is accepted; Notion filters are well formed', () => {
  const r = run({ resource: 'views/tasks', params: { status: ['Cancelled'] }, requestId: 'r' }, { webhook: false });
  assert.equal(r.C.viaWebhook, false); assert.equal(r.status, 200);
  const f = r.C.reads[0].body.filter;
  assert.equal(f.or.length, 3); assert.deepEqual(f.or[2], { property: 'Status', select: { equals: 'Cancelled' } });
  const g = run({ resource: 'views/goals', params: {}, requestId: 'r' }).C.reads[0].body.filter;
  assert.equal(g.and.length, 3);
  const d = run({ resource: `views/goals/${U(1).replace(/-/g, '')}`, params: {}, requestId: 'r' }).C;
  assert.equal(d.id, U(1), 'undashed ids are accepted and dashed');
});

const BRIEF = { schemaVersion: '1.0', date: '2026-12-01', generatedAt: '2026-12-01T06:30:41.000Z', capacity: { availableMinutes: 248, deepMinutes: 158, known: true, basis: 'x', label: '4 h 8 min available' },
  load: { plannedMinutes: 90, overMinutes: 0, markedTasks: 1, label: 'y' }, top: [], deferred: [], observation: null, goals: [], commitmentsDue: [],
  decisionsWaiting: { count: 0, blocking: 0, label: 'No decisions waiting' }, reward: null, privateOmitted: 0, source: 'model', omitted: { sensitivityUnknown: 2 }, warnings: [] };

test('today (1.5): can be gated; when on, served from the stored row, unchanged, with no Notion read', () => {
  const off = run({ resource: 'views/today', params: {}, requestId: 'r' }, { today: false });
  assert.equal(off.status, 404); assert.equal(off.body.error.code, 'not_available');
  const r = run({ resource: 'views/today', params: {}, requestId: 'r' }, { today: true, pgRows: [{ briefing: BRIEF, generated_at: BRIEF.generatedAt, run_kind: 'scheduled' }] });
  assert.equal(r.C.kind, 'today'); assert.equal(r.C.readCount, 0); assert.deepEqual(r.C.pg, { user_id: 'owner', date: r.C.today });
  assert.equal(r.status, 200); assert.deepEqual(r.body.data, BRIEF);
  assert.equal(r.body.sourceSyncedAt, BRIEF.generatedAt); assert.equal(r.body.omitted.sensitivityUnknown, 2);
  assert.deepEqual(validate(r.body, 'envelope.json'), []);
  const s = run({ resource: 'session', params: {}, requestId: 'r' }, { today: true });
  assert.equal(s.body.features.views.today, true);
});

test('today (1.5): no row yet is 200 with data null and a label; a Postgres failure is 503', () => {
  const none = run({ resource: 'views/today', params: {}, requestId: 'r' }, { today: true, pgRows: [{}] });
  assert.equal(none.status, 200); assert.equal(none.body.data, null);
  assert.deepEqual(none.body.warnings, [{ code: 'no_briefing', message: 'No briefing yet today. It is made at 06:30.' }]);
  const bad = run({ resource: 'views/today', params: {}, requestId: 'r' }, { today: true, pgRows: [{ error: 'relation "briefings" does not exist' }] });
  assert.equal(bad.status, 503); assert.equal(bad.body.error.code, 'upstream_unavailable'); assert.deepEqual(validate(bad.body, 'error.json'), []);
});


test('notifications: returns safe summary, correct channel and unread state, no Notion read', () => {
  const item = { id: U(700), created_at: '2026-12-15T06:30:00Z', local_date: '2026-12-15', kind: 'briefing', push_text: 'Your briefing is ready', email_subject: 'Life OS', status: 'sent', private_omitted: 2, read_at: null, email_body: 'SECRET SHOULD NOT LEAVE', deliveries: [{ adapter: 'email', status: 'delivered', at: '2026-12-15T06:30:00Z', detail: 'SECRET DETAIL' }] };
  for (const items of [[item], JSON.stringify([item])]) {
    const r = run({ resource: 'views/notifications', params: {}, requestId: 'r' }, { pgRows: [{ items }] });
    assert.equal(r.status, 200); assert.equal(r.C.readCount, 0); assert.deepEqual(r.C.pg, { user_id: 'owner' });
    assert.equal(r.body.data.unreadCount, 1); assert.equal(r.body.data.notifications[0].statusLabel, 'Sent by email');
    assert.equal(r.body.data.notifications[0].route, 'today'); assert.equal(r.body.data.notifications[0].privateOmitted, 2);
    assert.ok(!JSON.stringify(r.body).includes('SECRET')); assert.deepEqual(validate(r.body, 'envelope.json'), []);
  }
});
test('notifications: empty row is distinct from missing, invalid JSON or failed read', () => {
  const req = { resource: 'views/notifications', params: {}, requestId: 'r' };
  const empty = run(req, { pgRows: [{ items: [] }] });
  assert.equal(empty.status, 200); assert.deepEqual(empty.body.data.notifications, []); assert.equal(empty.body.data.unreadCount, 0);
  for (const row of [{}, { items: 'invalid' }, { error: 'test error' }]) {
    const bad = run(req, { pgRows: [row] }); assert.equal(bad.status, 503); assert.equal(bad.body.error.code, 'upstream_unavailable');
  }
});
