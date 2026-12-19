// Drives the built Code nodes the way 05_daily_briefing wires them, against synthetic pages and a
// fake model. Run: sh build.sh && node test/run_tests.js
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const F = require('./fixtures');
const ROOT = path.join(__dirname, '..');

function makeRunner() {
  const outputs = {};
  const $ = name => ({
    first: () => { if (!outputs[name]) throw new Error(`node "${name}" has not run`); return outputs[name][0]; },
    all: () => { if (!outputs[name]) throw new Error(`node "${name}" has not run`); return outputs[name]; },
    get isExecuted() { return !!outputs[name]; },
  });
  const rt = x => JSON.parse(JSON.stringify(x));
  return {
    outputs,
    code(name, file, input) {
      const src = fs.readFileSync(path.join(ROOT, 'nodes', file), 'utf8');
      const items = input || [];
      outputs[name] = rt(new Function('$input', '$', src)({ all: () => items, first: () => items[0] }, $));
      return outputs[name];
    },
    set(name, items) { outputs[name] = rt(items); return outputs[name]; },
    codeSrc(name, src, input) { const items = input || []; outputs[name] = rt(new Function('$input', '$', src)({ all: () => items, first: () => items[0] }, $)); return outputs[name]; },
  };
}

// Emulates "Query Notion": each read answered from the world, optionally in pages of `pageSize`.
function answer(world, reads, opts = {}) {
  const pick = { goals: p => p.properties.Status.select.name === 'Active', projects: p => p.properties.Status.select.name === 'Active',
    openTasks: p => !['Completed', 'Cancelled'].includes(p.properties.Status.select.name), doneTasks: p => p.properties.Status.select.name === 'Completed' };
  const dsOf = { goals: 'goals', projects: 'projects', milestones: 'milestones', openTasks: 'tasks', doneTasks: 'tasks', commitments: 'commitments',
    dq: 'dq', capacity: 'capacity', rewardPlans: 'rewardPlans', areas: 'areas' };
  const out = [];
  reads.forEach((r, idx) => {
    const rows = (world[dsOf[r.json.key]] || []).filter(pick[r.json.key] || (() => true));
    const size = opts.pageSize || 100;
    const chunks = []; for (let i = 0; i < Math.max(rows.length, 1); i += size) chunks.push(rows.slice(i, i + size));
    chunks.forEach((c, n) => out.push({ json: { object: 'list', results: c, has_more: opts.breakPaging && r.json.key === 'openTasks' ? true : n < chunks.length - 1 }, pairedItem: { item: idx } }));
  });
  return out;
}
const reply = obj => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(obj) }] });

function run(world, o = {}) {
  const r = makeRunner();
  r.set('Test options', [{ json: { asOf: o.asOf || '2026-12-01', pageSize: o.pageSize } }]);
  r.code('Context', '01_context.js');
  const reads = r.code('Build reads', '02_build_reads.js');
  r.set('Query Notion', answer(world, reads, o));
  const C = r.code('Build candidates', '03_build_candidates.js')[0].json;
  let V;
  if (C.callModel) {
    const models = Array.isArray(o.model) ? o.model : [o.model];
    r.set('Call Chief of Staff', [{ json: models[0](C) }]);
    V = r.code('Validate', '04_validate.js', r.outputs['Call Chief of Staff'])[0].json;
    if (V.retry) {
      r.set('Call Chief of Staff (retry)', [{ json: (models[1] || models[0])(C, V.request) }]);
      V = r.code('Validate (retry)', '04_validate.js', r.outputs['Call Chief of Staff (retry)'])[0].json;
    }
  } else V = r.code('Validate', '04_validate.js', r.outputs['Build candidates'])[0].json;
  const A = r.code('Assemble briefing', '05_assemble.js', [{ json: V }])[0].json;
  return { r, C, V, A };
}

// ---- A synthetic world
function world() {
  const tech = F.area('Zebra Technology'), priv = F.area('Zebra Personal', { sens: 'Private' });
  const gA = F.goal('Get Zebra Lighthouse running', { area: tech.id, health: '🟠 At Risk', variance: -18, htr: 6.5 });
  const gI = F.goal('Incubating Zebra goal', { status: 'Incubating' });
  const m1 = F.milestone('Zebra M1', { goal: gA.id, target: '2026-12-10' });
  const mI = F.milestone('Incubating M1', { goal: gI.id });
  const nextId = '00000000-0000-4000-8000-00000000aaaa';
  const pA = F.project('Build Zebra Lighthouse', { goal: gA.id, next: nextId });
  const pI = F.project('Incubating project', { goal: gI.id, status: 'Incubating' });
  const done1 = F.task('Done zebra task', { status: 'Completed', project: pA.id, milestone: m1.id });
  const t1 = F.task('Write zebra spec', { project: pA.id, milestone: m1.id, est: 90, energy: 'Deep', area: tech.id, id: nextId });
  const t2 = F.task('Wire zebra webhook', { project: pA.id, milestone: m1.id, est: 60, energy: 'Deep', blockedBy: [t1.id], scheduled: '2026-12-01' });
  const t3 = F.task('Email zebra keeper', { project: pA.id, milestone: m1.id, est: 15, energy: 'Admin', due: '2026-12-01' });
  const t4 = F.task('Tidy zebra notes', { project: pA.id, milestone: m1.id, est: null, energy: 'Shallow', scheduled: '2026-12-01' });
  const t5 = F.task('Old zebra chore', { project: pA.id, milestone: m1.id, est: 45, energy: 'Shallow', defers: 4 });
  const t6 = F.task('Private zebra errand', { createdBy: 'Human', est: 30, sens: 'Private — from area', area: priv.id });
  const t7 = F.task('Unknown-sensitivity zebra', { createdBy: 'Human', est: 20, sens: null });
  const t8 = F.task('Extractor orphan zebra', { createdBy: 'Extractor', est: 20 });
  const t9 = F.task('Incubating zebra task', { project: pI.id, milestone: mI.id, est: 30 });
  const t10 = F.task('Blocked by done zebra', { project: pA.id, est: 30, blockedBy: [done1.id] });
  const t11 = F.task('Fixed zebra meeting', { createdBy: 'Human', est: 60, fixed: true, scheduled: '2026-12-01' });
  return {
    ids: { gA, gI, pA, t1, t2, t3, t4, t5, t6, t7, t8, t9, t10, t11, m1 },
    areas: [tech, priv], goals: [gA, gI], milestones: [m1, mI], projects: [pA, pI],
    tasks: [done1, t1, t2, t3, t4, t5, t6, t7, t8, t9, t10, t11],
    capacity: [F.capacity()],
    commitments: [F.commitment('Send zebra report', { due: '2026-12-03', project: pA.id, type: 'External' })],
    dq: [F.dq('Plan — zebra', { severity: 'Blocking' }), F.dq('Other zebra')],
    rewardPlans: [F.rewardPlan('Zebra cinema night', { milestone: m1.id })],
  };
}
const keyOf = (C, page) => C.pool.find(c => c.id === page.id).key;
// A model that follows the rules: the first fitting unblocked tasks by score, honest reasons
const goodModel = C => {
  const top = [], deferred = []; let used = 0, deep = 0;
  for (const c of C.pool) {
    if (!c.blocked && top.length < 3 && used + c.fitMinutes <= C.capacity.availableMinutes && (c.energy !== 'Deep' || deep + c.fitMinutes <= C.capacity.deepMinutes)) {
      top.push({ key: c.key, reason: 'Advances the at-risk goal and fits today.' }); used += c.fitMinutes; if (c.energy === 'Deep') deep += c.fitMinutes;
    }
  }
  for (const c of C.pool) if (!top.some(t => t.key === c.key)) {
    const code = c.blocked ? 'blocked' : c.facts.deferCount >= 3 ? 'repeated_deferral' : used + c.fitMinutes > C.capacity.availableMinutes ? 'no_capacity' : 'low_value';
    deferred.push({ key: c.key, reason_code: code, reason: 'A specific sentence about why it waits.' });
  }
  return reply({ top, deferred, observation: '' });
};

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('capacity: weekday hours × planning target, with the arithmetic shown', () => {
  const { C } = run(world(), { model: goodModel });
  assert.strictEqual(C.capacity.known, true);
  assert.strictEqual(C.capacity.availableMinutes, Math.round(6.5 * 60 * 0.75));
  assert.strictEqual(C.capacity.deepMinutes, Math.round(3.5 * 60 * 0.75));
  assert.match(C.capacity.basis, /6\.5 h on a weekday \(3\.5 h deep \+ 3 h shallow, profile "v1 — Zebra baseline"\) × planning target 75 %/);
});
test('capacity: a Saturday uses the weekend-day hours', () => {
  const { C } = run(world(), { asOf: '2026-12-05', model: goodModel });
  assert.strictEqual(C.capacity.dayType, 'weekend');
  assert.strictEqual(C.capacity.availableMinutes, Math.round(3 * 60 * 0.75));
});
test('capacity: no Active profile → unknown, and the briefing still forms', () => {
  const w = world(); w.capacity = [];
  const { C, A } = run(w, { model: goodModel });
  assert.strictEqual(C.capacity.known, false);
  assert.ok(A.briefing.top.length >= 1);
  assert.ok(A.briefing.warnings.some(x => x.code === 'capacity_unknown'));
});
test('live work: Active goal and project in; Incubating, orphan extractor, fixed and unknown-sensitivity out', () => {
  const w = world(); const { C } = run(w, { model: goodModel });
  const ids = new Set(C.pool.map(c => c.id));
  for (const t of ['t1', 't2', 't3', 't4', 't5', 't6', 't10']) assert.ok(ids.has(w.ids[t].id), t + ' should be live');
  for (const t of ['t7', 't8', 't9', 't11']) assert.ok(!ids.has(w.ids[t].id), t + ' should not be live');
  assert.strictEqual(C.counts.omittedUnknown, 1);
  assert.strictEqual(C.counts.fixedCommitments, 1);
});
test('blocking: an open blocker blocks; a completed blocker does not', () => {
  const w = world(); const { C } = run(w, { model: goodModel });
  assert.strictEqual(C.pool.find(c => c.id === w.ids.t2.id).blocked, true);
  assert.strictEqual(C.pool.find(c => c.id === w.ids.t10.id).blocked, false);
  assert.strictEqual(C.pool.find(c => c.id === w.ids.t1.id).facts.dependents, 1);
});
test('score: the At Risk goal multiplies by 1.15; a goal-less task gets none', () => {
  const w = world(); const { C } = run(w, { model: goodModel });
  assert.strictEqual(C.pool.find(c => c.id === w.ids.t1.id).components.multiplier, 1.15);
  assert.strictEqual(C.pool.find(c => c.id === w.ids.t6.id).components.multiplier, 1);
  const s = C.pool.map(c => c.score); assert.deepStrictEqual(s, [...s].sort((a, b) => b - a));
});
test('load: work marked for today counts unknown estimates as 60 min', () => {
  const { C } = run(world(), { model: goodModel });
  assert.strictEqual(C.load.markedTasks, 3);          // due today (15) + scheduled today (unknown → 60) + blocked, scheduled (60)
  assert.strictEqual(C.load.plannedMinutes, 135);
  assert.match(C.load.label, /1 task without an estimate/);
});
test('a valid model answer is accepted, and every deferral has a reason', () => {
  const { V, A } = run(world(), { model: goodModel });
  assert.strictEqual(V.source, 'model'); assert.strictEqual(V.attempts, 1);
  assert.ok(A.briefing.top.length >= 1 && A.briefing.top.length <= 3);
  assert.strictEqual(A.briefing.top.length + A.briefing.deferred.length, A.summary.pool.tasks);
  assert.ok(A.briefing.deferred.every(d => d.reasonCode && d.reason.length >= 10));
  assert.ok(A.summary.top.minutes <= A.briefing.capacity.availableMinutes);
});
test('declines to fit everything when the pool exceeds capacity', () => {
  const w = world(); w.capacity = [F.capacity({ dw: 1, sw: 1 })];   // 90 min
  const { A } = run(w, { model: goodModel });
  assert.strictEqual(A.summary.pool.exceedsCapacity, true);
  assert.ok(A.briefing.deferred.some(d => d.reasonCode === 'no_capacity'));
});
test('invalid first answer → one retry with the errors; valid retry accepted', () => {
  let seen = null;
  const bad = C => reply({ top: [{ key: 'tzz', reason: 'Invented task that is not in the pool.' }], deferred: [], observation: '' });
  const good = (C, req) => { seen = req; return goodModel(C); };
  const { V } = run(world(), { model: [bad, good] });
  assert.strictEqual(V.source, 'model'); assert.strictEqual(V.attempts, 2);
  assert.ok(seen.messages.length === 3 && /unknown key/.test(seen.messages[2].content));
  assert.ok(V.errors.some(e => /neither in the top 3 nor deferred/.test(e)));
});
test('dishonest reason codes and a blocked top task are rejected', () => {
  const lying = C => {
    const top = [{ key: C.pool.find(c => c.blocked).key, reason: 'Blocked task wrongly chosen as first.' }];
    const deferred = C.pool.filter(c => c.key !== top[0].key).map(c => ({ key: c.key, reason_code: 'no_capacity', reason: 'Claims there is no room at all.' }));
    return reply({ top, deferred, observation: '' });
  };
  const { V } = run(world(), { model: [lying, lying] });
  assert.strictEqual(V.source, 'code');
  assert.ok(V.errors.some(e => /blocked and cannot be in the top 3/.test(e)));
  assert.ok(V.errors.some(e => /no_capacity is not true/.test(e)));
});
test('two failures → code ranking with honest reasons; the briefing still forms', () => {
  const broken = () => ({ type: 'error', error: { type: 'overloaded_error' } });
  const { V, A } = run(world(), { model: [broken, broken] });
  assert.strictEqual(V.source, 'code');
  assert.ok(A.briefing.top.length >= 1);
  const blocked = A.briefing.deferred.find(d => d.task.status === 'Next' && d.reasonCode === 'blocked');
  assert.ok(blocked, 'the blocked task is deferred as blocked');
  const old = [...A.briefing.top.map(t => ({ t: t.task, code: 'top' })), ...A.briefing.deferred.map(d => ({ t: d.task, code: d.reasonCode }))].find(x => x.t.deferCount >= 3);
  assert.ok(old.code === 'top' || old.code === 'repeated_deferral');
  assert.ok(A.briefing.deferred.filter(d => d.task.scheduledFor === '2026-12-01' && d.reasonCode === 'low_value').length >= 1);
});
test('over-capacity top 3 is rejected', () => {
  const greedy = C => { const ok = C.pool.filter(c => !c.blocked); return reply({ top: ok.slice(0, 3).map(c => ({ key: c.key, reason: 'Wants all of them today.' })),
    deferred: C.pool.filter(c => !ok.slice(0, 3).includes(c)).map(c => ({ key: c.key, reason_code: c.blocked ? 'blocked' : 'low_value', reason: 'Lower value than the rest.' })), observation: '' }); };
  const w = world(); w.capacity = [F.capacity({ dw: 1, sw: 0.5 })];
  const { V } = run(w, { model: [greedy, greedy] });
  assert.ok(V.errors.some(e => /only \d+ min available|deep min available/.test(e)));
});
test('nothing live → no model call, an empty top and a clear label', () => {
  const w = world(); w.goals = [w.ids.gI]; w.projects = w.projects.filter(p => p.id !== w.ids.pA.id); w.tasks = [w.ids.t9, w.ids.t8];
  const { C, A } = run(w, { model: () => { throw new Error('model must not be called'); } });
  assert.strictEqual(C.callModel, false);
  assert.strictEqual(A.briefing.top.length, 0);
  assert.match(A.briefing.load.label, /Nothing is marked for today/);
});
test('pagination: paged answers are merged; an unfinished query fails loudly', () => {
  const a = run(world(), { model: goodModel, pageSize: 2 });
  const b = run(world(), { model: goodModel });
  assert.deepStrictEqual(a.C.pool.map(c => c.task.ref.title), b.C.pool.map(c => c.task.ref.title));
  assert.ok(a.r.outputs['Query Notion'].length > b.r.outputs['Query Notion'].length);
  assert.throws(() => run(world(), { model: goodModel, breakPaging: true }), /stopped before its last page/);
});
test('a renamed property fails loudly', () => {
  const w = world(); delete w.ids.t1.properties['Blocked By'];
  assert.throws(() => run(w, { model: goodModel }), /tasks is missing "Blocked By"/);
});
test('private records: marked in the PWA payload, counted for email; commitments, decisions, reward', () => {
  const w = world(); const { A } = run(w, { model: goodModel });
  const all = [...A.briefing.top, ...A.briefing.deferred];
  assert.strictEqual(all.find(x => x.task.ref.id === w.ids.t6.id).task.ref.private, true);
  assert.strictEqual(A.briefing.privateOmitted, 1);
  assert.strictEqual(A.briefing.commitmentsDue.length, 1);
  assert.match(A.briefing.commitmentsDue[0].label, /Due Thu 3 Dec \(in 2 days\) · External · owed to someone/);
  assert.deepStrictEqual([A.briefing.decisionsWaiting.count, A.briefing.decisionsWaiting.blocking], [2, 1]);
  assert.match(A.briefing.reward.label, /Next reward: Zebra cinema night, when "Zebra M1" is done/);
  assert.match(A.briefing.goals[0].label, /At Risk: 18 points behind the time benchmark; about 6\.5 h, estimated, to catch up$/);
});
test('the summary Claude reads carries no record text', () => {
  const w = world(); const { A } = run(w, { model: goodModel });
  const s = JSON.stringify(A.summary);
  for (const p of [...w.tasks, ...w.goals, ...w.projects, ...w.commitments, ...w.rewardPlans]) {
    const t = Object.values(p.properties).find(x => x.type === 'title').title[0].plain_text;
    assert.ok(!s.includes(t), `summary contains "${t}"`);
  }
});
test('the model request never carries ids, and blocked/marked flags are explicit', () => {
  const w = world(); const { C } = run(w, { model: goodModel });
  const body = C.request.messages[0].content;
  assert.ok(!body.includes(w.ids.t1.id) && !body.includes(w.ids.gA.id));
  assert.match(body, /yes, by 1 open task/);
  assert.deepStrictEqual(C.request.output_config.format.schema.properties.top.items.properties.key.enum, C.pool.map(c => c.key));
});

test('equal scores are ordered by plan step, and the model sees the step', () => {
  const w = world();
  const mk = (n, step) => F.task('Tied zebra ' + n, { project: w.ids.pA.id, milestone: w.ids.m1.id, est: 20, planRef: step ? 'pzebra#T' + step : '' });
  w.tasks.push(mk('c', 3), mk('a', 2), mk('z', null), mk('b', 1));
  const { C } = run(w, { model: goodModel });
  const tied = C.pool.filter(c => c.task.ref.title.startsWith('Tied zebra'));
  assert.ok(new Set(tied.map(c => c.score)).size === 1, 'the four tie');
  assert.deepStrictEqual(tied.map(c => c.facts.planStep), [1, 2, 3, null]);
  assert.match(C.request.messages[0].content, /plan step 1/);
});

test('the model sees whether a task is scheduled, due today or overdue', () => {
  const w = world(); w.tasks.push(F.task('Old zebra chore', { project: w.ids.pA.id, est: 20, due: '2026-10-16' }));
  const { C } = run(w, { model: goodModel });
  const body = C.request.messages[0].content;
  assert.match(body, /yes, due today/); assert.match(body, /yes, overdue since 2026-10-16/);
});

// ---- Write path (06–10): emulates Read earlier briefing → Plan → Read task → Decide → PATCH/Read back → Check →
// Collect → Store → Result, against the world's task pages. o.state: id → Scheduled For before the run;
// o.earlier: ids an earlier run today stored; o.failWrite: ids whose PATCH silently doesn't land.
function writePath(base, w, o = {}) {
  const { r, A } = base;
  const today = A.briefing_date;
  r.set('Assemble briefing', [{ json: { ...A, writes_on: true, set_scheduled_for: true } }]);
  const allTasks = w.tasks;
  const state = new Map(allTasks.map(t => [t.id.replace(/-/g, ''), t.properties['Scheduled For'].date ? t.properties['Scheduled For'].date.start : null]));
  Object.entries(o.state || {}).forEach(([id, d]) => state.set(id.replace(/-/g, ''), d));
  const pageOf = id => { const t = allTasks.find(x => x.id.replace(/-/g, '') === id.replace(/-/g, '')); if (!t) return { object: 'error', status: 404 };
    const c = JSON.parse(JSON.stringify(t)); c.properties['Scheduled For'] = F.P.date(state.get(t.id.replace(/-/g, ''))); return c; };
  const patched = [];
  r.set('Read earlier briefing', o.earlier ? [{ json: { ids: o.earlier, replaced_count: 0 } }] : [{ json: {} }]);
  const plan = r.code('Plan writes', '06_plan_writes.js', r.outputs['Read earlier briefing']);
  if (!plan[0].json.none) {
    const pages = plan.map(p => ({ json: pageOf(p.json.task_id) }));
    r.set('Read task', pages);
    const dec = r.code('Decide writes', '07_decide_writes.js', pages);
    if (!dec[0].json.none) {
      dec.forEach(d => { patched.push(d.json); assert.ok(d.json.body.properties['Scheduled For'] !== undefined);
        if (!(o.failWrite || []).includes(d.json.task_id)) state.set(d.json.task_id.replace(/-/g, ''), d.json.value); });
      const back = dec.map(d => ({ json: pageOf(d.json.task_id) }));
      r.set('Read back', back);
      r.code('Check writes', '08_check_writes.js', back);
    }
  }
  const col = r.code('Collect writes', '09_collect_writes.js')[0].json;
  r.set('Store briefing', [{ json: o.notStored ? {} : { replaced_count: o.earlier ? 1 : 0 } }]);
  const res = r.code('Result', '10_result.js')[0].json;
  const err = res.failed ? res.message : null;
  return { col, res, err, patched, state, today };
}
const nid = x => x.replace(/-/g, '');

test('writes: the first run sets Scheduled For on the top 3 and stores their ids', () => {
  const w = world(); const base = run(w, { model: goodModel });
  const { col, res, err, patched, state, today } = writePath(base, w);
  assert.strictEqual(err, null, err);
  const top = base.A.scheduled_ids.map(nid);
  assert.ok(top.length >= 1 && top.length <= 3);
  top.forEach(id => assert.strictEqual(state.get(id), today));
  assert.deepStrictEqual(col.scheduled_ids.map(nid).sort(), top.slice().sort());
  assert.strictEqual(col.params[7], `{${col.scheduled_ids.join(',')}}`);
  assert.match(col.params[7], /^\{[0-9a-f-]{36}(,[0-9a-f-]{36})*\}$/);
  assert.strictEqual(col.params[2], 'manual');
  assert.ok(patched.every(p => p.action === 'set'));
  assert.strictEqual(res.stored, true); assert.strictEqual(res.writes.set + res.writes.already, top.length);
});

test('writes: a task already scheduled for today is not written again', () => {
  const w = world(); const base = run(w, { model: goodModel });
  const first = base.A.scheduled_ids[0];
  const { patched, col } = writePath(base, w, { state: { [first]: base.A.briefing_date } });
  assert.ok(!patched.some(p => nid(p.task_id) === nid(first)));
  assert.strictEqual(col.writes.already, 1);
  assert.ok(col.scheduled_ids.map(nid).includes(nid(first)));
});

test('writes: a second run clears what the first set and dropped, but leaves a task you moved', () => {
  const w = world(); const base = run(w, { model: goodModel });
  const today = base.A.briefing_date;
  const others = w.tasks.filter(t => !base.A.scheduled_ids.map(nid).includes(nid(t.id))).map(t => t.id);
  const [dropped, moved] = others;
  const { patched, col, err, state } = writePath(base, w, { earlier: [dropped, moved], state: { [dropped]: today, [moved]: '2026-12-20' } });
  assert.strictEqual(err, null, err);
  assert.ok(patched.some(p => nid(p.task_id) === nid(dropped) && p.action === 'clear' && p.value === null));
  assert.ok(!patched.some(p => nid(p.task_id) === nid(moved)));
  assert.strictEqual(state.get(nid(dropped)), null); assert.strictEqual(state.get(nid(moved)), '2026-12-20');
  assert.strictEqual(col.writes.cleared, 1); assert.strictEqual(col.writes.left, 1);
  assert.ok(!col.scheduled_ids.map(nid).includes(nid(dropped)));
});

test('writes: a write that does not read back is a failure, reported after the briefing is stored', () => {
  const w = world(); const base = run(w, { model: goodModel });
  const bad = base.A.scheduled_ids[0];
  const { col, err } = writePath(base, w, { failWrite: [bad] });
  assert.strictEqual(col.failures.length, 1); assert.strictEqual(col.failures[0].outcome, 'mismatch');
  assert.ok(!col.scheduled_ids.map(nid).includes(nid(bad)), 'a failed task is not recorded as scheduled');
  assert.match(err, /^\[05_daily_briefing\] Scheduled For: 1 task\(s\) not as intended \(set mismatch\); the briefing is stored/);
});

test('writes: a task in Trash is skipped and reported; nothing to do → the none path', () => {
  const w = world(); const base = run(w, { model: goodModel });
  const t = w.tasks.find(x => nid(x.id) === nid(base.A.scheduled_ids[0])); t.in_trash = true;
  const a = writePath(base, w);
  assert.ok(a.col.failures.some(f => f.outcome === 'in_trash'));
  const w2 = world(); const base2 = run(w2, { model: goodModel });
  base2.A.scheduled_ids = [];
  const b = writePath(base2, w2);
  assert.strictEqual(b.err, null, b.err); assert.deepStrictEqual(b.col.scheduled_ids, []); assert.strictEqual(b.col.params[7], '{}');
});

test('writes: the stored inputs carry ids and outcomes but no titles', () => {
  const w = world(); const base = run(w, { model: goodModel });
  const { col } = writePath(base, w);
  const inputs = col.params[4];
  for (const t of w.tasks) assert.ok(!inputs.includes(Object.values(t.properties).find(x => x.type === 'title').title[0].plain_text));
  assert.ok(JSON.parse(inputs).writes.results.length >= 1);
});

test('writes: switched off, nothing plans and Result says not stored; a missing row is an error', () => {
  const w = world(); const base = run(w, { model: goodModel });
  assert.strictEqual(base.A.writes_on, false); assert.strictEqual(base.A.summary.writesBlocked, 'as_of_override');
  assert.throws(() => base.r.code('Plan writes', '06_plan_writes.js', [{ json: {} }]), /writes off/);
  const res = base.r.code('Result', '10_result.js')[0].json;
  assert.strictEqual(res.stored, false);
  const w2 = world(); const base2 = run(w2, { model: goodModel });
  const ns = writePath(base2, w2, { notStored: true });
  assert.match(ns.err, /was not stored/); assert.strictEqual(ns.res.suffix, '/fail'); assert.strictEqual(ns.res.stored, false);
  assert.strictEqual(ns.res.ping, false, 'manual runs never ping healthchecks');
});

test('writes: the master switch, manual runs, allowWrites and asOf', () => {
  const src = fs.readFileSync(path.join(ROOT, 'nodes', '01_context.js'), 'utf8');
  const ctx = opts => { const r = makeRunner(); if (opts) r.set('Test options', [{ json: opts }]); return r.codeSrc('Context', src)[0].json; };
  assert.strictEqual(ctx(null).writes.storeBriefing, true);                                   // 06:30 run
  assert.strictEqual(ctx({ asOf: null }).writes_blocked, 'manual_run');
  assert.strictEqual(ctx({ asOf: null, allowWrites: true }).writes.setScheduledFor, true);
  assert.strictEqual(ctx({ asOf: '2000-01-01', allowWrites: true }).writes_blocked, 'as_of_override');
  const off = src.replace('const WRITES_ENABLED = true;', 'const WRITES_ENABLED = false;');
  const r0 = makeRunner(); assert.strictEqual(r0.codeSrc('Context', off)[0].json.writes_blocked, 'writes_disabled');
});

let pass = 0;
for (const t of tests) {
  try { t.fn(); pass += 1; console.log('ok  ', t.name); }
  catch (e) { console.log('FAIL', t.name, '\n     ', e.message.split('\n')[0]); }
}
console.log(`\n${pass}/${tests.length} passed`);
process.exit(pass === tests.length ? 0 : 1);
