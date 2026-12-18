// 07_weekly_review: the Code nodes as n8n wires them, against synthetic Notion pages and Postgres rows.
// Run: sh build.sh && node test/run_tests.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const ROOT = path.join(__dirname, '..');
function runner() {
  const out = {};
  const $ = name => ({ first: () => { if (!out[name]) throw new Error(`node "${name}" has not run`); return out[name][0]; },
    all: () => { if (!out[name]) throw new Error(`node "${name}" has not run`); return out[name]; }, get isExecuted() { return !!out[name]; } });
  const rt = x => JSON.parse(JSON.stringify(x));
  return { out, set(n, items) { out[n] = rt(items); return out[n]; },
    code(n, file, input) { const src = fs.readFileSync(path.join(ROOT, 'nodes', file), 'utf8'); const items = input || [];
      out[n] = rt(new Function('$input', '$', src)({ all: () => items, first: () => items[0] }, $)); return out[n]; } };
}
const DS = { goals: 'e9cce342-1db9-47e9-9c78-ce683dbee867', milestones: 'a857ad40-8a6a-48da-9c80-55402a9e5114', projects: '003df1d5-0b95-4942-895e-d1e29ff8834b',
  tasks: '677c42f7-3830-4a41-ab50-db4cd9d4496f', areas: '94d4a325-d0d7-4c5f-b57c-fa8c881e6dcd', capacity: '01412124-b8f7-4daa-b7fe-9f66316f3167',
  dq: '8cc5c6da-17b9-4c8c-918c-04963f44a4c1', commitments: '15a4c97b-e023-47ff-b8ee-f6e1cb4c330c' };
const U = n => `eeeeeeee-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T = x => ({ type: 'title', title: [{ plain_text: x }] }), S = x => ({ type: 'select', select: x == null ? null : { name: x } });
const N = x => ({ type: 'number', number: x ?? null }), D = x => ({ type: 'date', date: x ? { start: x } : null }), L = ids => ({ type: 'relation', relation: (ids || []).map(id => ({ id })) });
const F = x => ({ type: 'formula', formula: typeof x === 'boolean' ? { type: 'boolean', boolean: x } : typeof x === 'number' ? { type: 'number', number: x } : { type: 'string', string: x } });
const B = x => ({ type: 'checkbox', checkbox: !!x }), RT = x => ({ type: 'rich_text', rich_text: x ? [{ plain_text: x }] : [] }), RU = x => ({ type: 'rollup', rollup: { type: 'number', number: x } });
const page = (ds, n, props, edited) => ({ object: 'page', id: U(n), url: 'https://x/' + n, last_edited_time: edited || '2026-12-16T12:00:00.000Z', parent: { type: 'data_source_id', data_source_id: DS[ds] }, properties: props });
const TECH = page('areas', 900, { Name: T('Technology'), 'Default Sensitivity': S('Normal'), 'Target Allocation %': N(20), 'Minimum Allocation %': N(10), 'Maximum Allocation %': N(30), 'Maintenance Floor Hrs/Wk': N(null) });
const HEALTH = page('areas', 901, { Name: T('Health & Fitness'), 'Default Sensitivity': S('Normal'), 'Target Allocation %': N(5), 'Minimum Allocation %': N(3), 'Maximum Allocation %': N(10), 'Maintenance Floor Hrs/Wk': N(2) });
const task = (n, o) => page('tasks', n, { Task: T(o.title || `Task ${n}`), Status: S(o.status || 'Next'), Area: L([o.area || U(900)]), 'Est. Minutes': N(o.est === undefined ? 60 : o.est), 'Actual Minutes': N(o.act ?? null),
  'Defer Count': N(o.defer || 0), 'Due Date': D(o.due), 'Scheduled For': D(o.sched), 'Effective Sensitivity': F(o.sens || 'Normal — from area'), 'Fixed Commitment': B(o.fixed),
  'Allocation Eligible': F(o.eligible !== false), 'Load Type': S(o.load || 'Advancement'), Project: L([]) }, o.edited);
const goal = (n, o) => page('goals', n, { Goal: T(o.title || `Goal ${n}`), Status: S(o.status || 'Active'), Priority: S('High'), Health: F(o.health || '🟢 On Track'), 'Variance pp': F(o.variance ?? 0),
  'Progress %': RU(o.progress ?? 20), 'Scope Done Hours': RU(o.scope ?? 5), 'Target Date': D('2027-01-20'), 'Effective Sensitivity': F(o.sens || 'Normal — from area'), Area: L([U(900)]) });
const CAP = page('capacity', 950, { Name: T('Default'), 'Deep Hrs — Weekday': N(2), 'Shallow Hrs — Weekday': N(2), 'Deep Hrs — Weekend Day': N(1), 'Shallow Hrs — Weekend Day': N(2),
  'Planning Capacity Target %': N(75), 'Effective From': D('2026-11-01') });
const COMMIT = page('commitments', 960, { Name: T('Send the draft to Ana'), 'Due Date': D('2026-12-23'), Type: S('Professional'), 'Effective Sensitivity': F('Normal — from links'), 'To Whom': RT('Ana') });

function run({ tasks = [], goals = [], items = [], before = [], previous = [], existing = null, model = null, model2 = null, test = { asOf: '2026-12-20' } } = {}) {
  const r = runner();
  r.set('Test options', [{ json: test }]);
  r.code('Context', '01_context.js');
  const reads = r.code('Build reads', '02_build_reads.js');
  const pagesFor = key => {
    if (key === 'goals') return goals; if (key === 'milestones') return []; if (key === 'projects') return [];
    if (key === 'openTasks') return tasks.filter(t => !['Completed', 'Cancelled'].includes(t.properties.Status.select.name));
    if (key === 'doneTasks') return tasks.filter(t => t.properties.Status.select.name === 'Completed');
    if (key === 'commitments') return [COMMIT]; if (key === 'capacity') return [CAP]; if (key === 'areas') return [TECH, HEALTH]; if (key === 'dq') return [];
    return [];
  };
  r.set('Query Notion', reads.map((it, i) => ({ json: { object: 'list', results: pagesFor(it.json.key), has_more: false }, pairedItem: { item: i } })));
  r.set('Read week', [{ json: { items: JSON.stringify(items), before: JSON.stringify(before), previous: JSON.stringify(previous), first_review_date: '2026-12-15', existing } }]);
  const F = r.code('Build facts', '03_build_facts.js')[0].json;
  let V;
  if (F.callModel) {
    r.set('Call Chief of Staff', [{ json: model }]);
    V = r.code('Validate', '04_validate.js', [{ json: model }])[0].json;
    if (V.retry) { r.set('Call Chief of Staff (retry)', [{ json: model2 }]); V = r.code('Validate (retry)', '04_validate.js', [{ json: model2 }])[0].json; }
  } else V = r.code('Validate', '04_validate.js', [{ json: {} }])[0].json;
  const A = r.code('Assemble review', '05_assemble.js')[0].json;
  return { r, F, V, A };
}
const reply = obj => ({ type: 'message', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(obj) }] });
const ANS = t => ({ happened: t, progressed: t, didnt: t, why: t, atRisk: t, stop: t, start: t, carryForward: t, commitments: t, capacity: t });
let pass = 0; const tests = []; const test = (n, f) => tests.push([n, f]);

// Week 14–20 Dec 2026 (Mon–Sun)
const WEEK = {
  tasks: [
    task(1, { status: 'Completed', act: 50, est: 45, edited: '2026-12-16T18:00:00.000Z', load: 'Advancement' }),
    task(2, { status: 'Completed', act: 130, est: 60, edited: '2026-12-17T18:00:00.000Z', load: 'Maintenance', area: U(901) }),
    task(3, { status: 'Completed', act: null, est: 30, edited: '2026-12-18T09:00:00.000Z' }),
    task(4, { status: 'Completed', act: 40, est: 30, edited: '2026-12-02T09:00:00.000Z' }),            // done before this week
    task(5, { status: 'Next', defer: 4, sched: '2026-12-18' }),
    task(6, { status: 'Next', due: '2026-12-19', est: null }),
    task(7, { status: 'Next', sched: '2026-12-22', est: 90 }),
    task(8, { status: 'Next', sens: '🔒 Private — failing closed', sched: '2026-12-22' }),
    task(9, { status: 'Next', sens: '🔒 Private — set on record', title: 'Private thing', defer: 3 }),
  ],
  goals: [goal(20, { variance: -30, progress: 22, scope: 6 }), goal(21, { variance: -5, progress: 50, scope: 10 }), goal(22, { status: 'Incubating', variance: null })],
  items: [{ date: '2026-12-16', task_id: U(1), completed: true, closed: true, planned_reason: 'briefing_top' },
    { date: '2026-12-17', task_id: U(5), completed: false, answer: 'avoiding', classification: 'avoidance', closed: true, planned_reason: 'briefing_top' },
    { date: '2026-12-18', task_id: U(5), completed: false, answer: null, classification: 'unreviewed', closed: true, planned_reason: 'scheduled' },
    { date: '2026-12-19', task_id: U(6), completed: false, answer: 'out_of_time', classification: null, day_over_capacity: false, closed: false, planned_reason: 'due' }],
  before: [{ goal_id: U(20), d: '2026-12-13', notion_values: { progressPct: 20, scopeDoneHours: 4 } }],
  previous: [{ week_start: '2026-12-07', at_risk: [U(20)] }, { week_start: '2026-11-30', at_risk: [U(20)] }],
};
test('facts: week, completions by last edit, minutes, maintenance split, Areas', () => {
  const { F } = run({ ...WEEK, test: { asOf: '2026-12-20', callModel: false } });
  assert.strictEqual(F.weekStart, '2026-12-14'); assert.strictEqual(F.weekEnd, '2026-12-20');
  assert.strictEqual(F.happened.tasks, 3); assert.strictEqual(F.happened.actualMinutes, 180); assert.strictEqual(F.happened.withMinutes, 2);
  assert.strictEqual(F.happened.maintenanceMinutes, 130); assert.strictEqual(F.happened.advancementMinutes, 50);
  assert.deepStrictEqual(F.happened.byArea.map(a => [a.area, a.tasks, a.actualMinutes]), [['Health & Fitness', 1, 130], ['Technology', 2, 50]]);
});
test('facts: progress delta from the snapshot before the week; at risk counted with earlier weeks', () => {
  const { F } = run({ ...WEEK, test: { asOf: '2026-12-20', callModel: false } });
  const g = F.goals.find(x => x.id === U(20));
  assert.strictEqual(g.progressDelta, 2); assert.strictEqual(g.scopeDoneDelta, 2); assert.strictEqual(g.atRisk, true); assert.strictEqual(g.weeksAtRisk, 3);
  assert.strictEqual(F.goals.find(x => x.id === U(21)).atRisk, false);
  assert.strictEqual(F.goals.find(x => x.id === U(21)).progressDelta, null, 'no snapshot → unknown, never 0');
});
test('facts: reasons from the evening reviews (unclosed answers classified, unanswered pending), missed and overdue', () => {
  const { F } = run({ ...WEEK, test: { asOf: '2026-12-20', callModel: false } });
  assert.deepStrictEqual({ ...F.why }, { failure: 1, reprioritisation: 0, bad_planning: 0, avoidance: 1, unreviewed: 1, pending: 0 });
  assert.strictEqual(F.plannedRows, 4); assert.strictEqual(F.doneRows, 1);
  assert.deepStrictEqual(F.missed.map(m => [F.refs[m.key].id, m.days]), [[U(5), 2], [U(6), 1]]);
  assert.ok(F.repeatedDeferrals.some(r => F.refs[r.key].id === U(5)) && F.repeatedDeferrals.some(r => F.refs[r.key].private));
});
test('facts: next week capacity (5 weekdays + 2 weekend days × 75 %), load with carried work and unknown estimates', () => {
  const { F } = run({ ...WEEK, test: { asOf: '2026-12-20', callModel: false } });
  assert.strictEqual(F.capacity.minutes, Math.round((4 * 5 + 3 * 2) * 60 * 0.75));
  // Work counts in the minutes whatever its sensitivity (task 8 is left out of the list only)
  assert.strictEqual(F.nextWeek.minutes, 150); assert.strictEqual(F.nextWeek.carriedMinutes, 120); assert.strictEqual(F.nextWeek.unknownEstimates, 1);
  assert.strictEqual(F.nextWeek.tasks.length, 3);
  assert.strictEqual(F.nextWeek.overMinutes, 0); assert.strictEqual(F.nextWeek.freeMinutes, F.capacity.minutes - 270);
});
test('facts: unknown sensitivity left out and counted; private kept and marked; drift not enough data', () => {
  const { F } = run({ ...WEEK, test: { asOf: '2026-12-20', callModel: false } });
  assert.ok(F.omitted >= 1);
  assert.ok(!Object.values(F.refs).some(r => r.id === U(8)));
  assert.strictEqual(F.drift.enough, false); assert.match(F.drift.note, /Not enough data: 2 weeks/);
  assert.ok(/\[private\]/.test(F.inputText) && /Private thing/.test(F.inputText));
});
test('validate: a good answer passes; numbers not in the input, keys in sentences, >3 recommendations and an ignored 3-week risk all fail', () => {
  const good = (F) => ({ lead: 'Avoidance shows up twice on the same task.', answers: ANS('3 tasks completed, 180 min logged.'), stop: [], start: [],
    carryForward: [{ key: F.missed[0].key, reason: 'Still open.' }],
    recommendations: [{ text: 'Reduce the goal that has been at risk for 3 weeks.', keys: [F.goals.find(g => g.weeksAtRisk >= 3).key] }] });
  const base = run({ ...WEEK, test: { asOf: '2026-12-20', callModel: false } }).F;
  const ok = run({ ...WEEK, model: reply(good(base)) });
  assert.strictEqual(ok.V.source, 'model'); assert.deepStrictEqual(ok.V.errors, []);
  const bad = { ...good(base), lead: 'You logged 999 minutes in t1.', recommendations: [1, 2, 3, 4].map(() => ({ text: 'Do the thing.', keys: [] })) };
  const b = run({ ...WEEK, model: reply(bad), model2: reply(bad) });
  assert.strictEqual(b.V.source, 'code');
  const errs = b.r.out.Validate[0].json.errors.join(' | ');
  assert.match(errs, /numbers not in the input: 999/); assert.match(errs, /contains a key/); assert.match(errs, /4 recommendations/); assert.match(errs, /at risk for 3 weeks/);
});
test('code fallback: still a full review with the 3-week-risk recommendation', () => {
  const { V, A } = run({ ...WEEK, model: { type: 'error', error: { message: 'overloaded' } }, model2: { type: 'error', error: { message: 'overloaded' } } });
  assert.strictEqual(V.source, 'code');
  assert.strictEqual(A.review.sections.length, 10);
  assert.ok(A.review.recommendations[0].text.includes('at risk for 3 weeks'));
});
test('assemble: ten questions in order, facts without titles, Notion row Weekly and Private when a private record was included', () => {
  const { A } = run({ ...WEEK, test: { asOf: '2026-12-20', callModel: false, allowWrites: true } });
  assert.deepStrictEqual(A.review.sections.map(s => s.n), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.ok(!JSON.stringify(A.facts).includes('Task 5') && !JSON.stringify(A.facts).includes('Private thing'), 'facts carry ids, never titles');
  const p = A.notion.body.properties;
  assert.strictEqual(A.notion.method, 'POST'); assert.strictEqual(p.Type.select.name, 'Weekly'); assert.deepStrictEqual(p.Date.date, { start: '2026-12-14', end: '2026-12-20' });
  assert.strictEqual(p.Sensitivity.select.name, 'Private'); assert.strictEqual(p['Count — Avoidance'].number, 1); assert.strictEqual(p['Tracked Hrs'].number, 3);
  assert.ok(!p.Misses.rich_text.map(x => x.text.content).join('').includes('Private thing'));
  assert.strictEqual(A.writes_on, false, 'asOf set: never writes');
});
test('assemble: a rerun updates the same Notion row (PATCH)', () => {
  const { A } = run({ ...WEEK, existing: { id: 7, notion_page_id: U(700), replaced_count: 0 }, test: { asOf: '2026-12-20', callModel: false } });
  assert.strictEqual(A.notion.method, 'PATCH'); assert.ok(A.notion.url.endsWith(U(700)));
});

for (const [name, fn] of tests) { try { fn(); pass += 1; } catch (e) { console.log('FAIL', name, '\n ', e.message); } }
console.log(`${pass}/${tests.length} passed`);
process.exit(pass === tests.length ? 0 : 1);
