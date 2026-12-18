const assert = require('assert');
const { FakeNotion } = require('./fake_notion');
const { buildSchemas, DS, runDecompose, runApply } = require('./harness');

const AREAS = { 'PhD': 20, 'Career': 15, 'Technology': 10, 'Entrepreneurship': 7, 'Content': 4, 'Reading': 7,
  'Craft & Mastery': 7, 'Health & Fitness': 5, 'Relationships & Family': 6, 'Personal': 7, 'Finance & Wealth': 4, 'Leisure & Culture': 8 };
const T = s => ({ title: [{ type: 'text', text: { content: s } }] });
const R = s => ({ rich_text: [{ type: 'text', text: { content: s } }] });
const SEL = s => ({ select: { name: s } });
const REL = ids => ({ relation: ids.map(id => ({ id })) });

// capMode: 'phase1' = Allocatable Hrs/Wk is a formula, daily hours set (as built in Phase 1)
//          'number' = Allocatable Hrs/Wk is a plain number 30
//          'none'   = formula and no daily hours → unknown
function world(schemaOpts = {}, capMode = 'phase1') {
  const so = Object.assign({}, schemaOpts, { formula: capMode === 'number' ? [] : ['capacity.allocatable'] });
  const N = new FakeNotion(buildSchemas(so));
  const area = {};
  for (const [name, pct] of Object.entries(AREAS)) area[name] = N.seed(DS.areas, { 'Name': T(name), 'Target Allocation %': { number: pct } }).id;
  const cap = { 'Profile Name': T('Baseline'), 'Status': SEL('Active'), 'Planning Capacity Target %': { number: 75 } };
  if (capMode === 'number') cap['Allocatable Hrs/Wk'] = { number: 30 };
  if (capMode === 'phase1') Object.assign(cap, { 'Deep Hrs — Weekday': { number: 3.5 }, 'Shallow Hrs — Weekday': { number: 2 },
    'Deep Hrs — Weekend Day': { number: 2 }, 'Shallow Hrs — Weekend Day': { number: 1 } });
  N.seed(DS.capacity, cap);
  const mkGoal = (title, extra = {}) => N.seed(DS.goals, Object.assign({ 'Goal': T(title), 'Status': SEL('Incubating'),
    'Area': REL([area.Technology]), 'Secondary Areas': REL([area.PhD]), 'Why': R('Synthetic test goal') }, extra)).id;
  const goal = mkGoal('Get Zebra Lighthouse running');
  const project = N.seed(DS.projects, { 'Project': T('Build Zebra Lighthouse'), 'Goal': REL([goal]), 'Status': SEL('Incubating') }).id;
  const task = N.seed(DS.tasks, { 'Task': T('List the Zebra Lighthouse source feeds'), 'Project': REL([project]), 'Status': SEL('Inbox'),
    'Area': REL([area.Technology]), 'Created By': SEL('Extractor') }).id;
  N.seed(DS.tasks, { 'Task': T('Old closed thing'), 'Project': REL([project]), 'Status': SEL('Completed') });
  const d1 = N.seed(DS.decisions, { 'Decision': T('Zebra Lighthouse runs on the home server, not a cloud host'), 'Status': SEL('Active'),
    'Area': REL([area.Technology]), 'Reason': R('Keeps data local'), 'Date': { date: { start: '2026-10-20' } } }).id;
  N.seed(DS.decisions, { 'Decision': T('PhD writing comes before tool-building on weekdays'), 'Status': SEL('Active'), 'Area': REL([area.PhD]) });
  N.seed(DS.decisions, { 'Decision': T('Stop buying chess books'), 'Status': SEL('Active'), 'Area': REL([area['Craft & Mastery']]) });
  N.seed(DS.decisions, { 'Decision': T('Host Zebra Lighthouse in the cloud'), 'Status': SEL('Reversed'), 'Area': REL([area.Technology]) });
  N.seed(DS.goals, { 'Goal': T('Learn a board game well'), 'Status': SEL('Active'), 'Area': REL([area['Craft & Mastery']]) });
  return { N, area, goal, project, task, d1, mkGoal };
}

function plan(user, { bad = false } = {}) {
  const taskId = (user.match(/List the Zebra Lighthouse source feeds \[Inbox\] id=([\w-]+)/) || [])[1];
  const decId = (user.match(/id=([\w-]+) \| Zebra Lighthouse runs on the home server/) || [])[1];
  const ms = [
    ['Sources and scope fixed', 'Source list of at least 10 feeds written, each with access method checked, and scope note of 1 page saved', 15, 6],
    ['First pipeline runs end to end', 'One scheduled run on the home server fetches 10 feeds and writes 10 summaries to the store without errors', 30, 14],
    ['Daily digest delivered', 'Digest message delivered on 5 consecutive days with at least 5 items each', 25, 10],
    ['Quality pass', 'Twenty digest items rated; precision at least 70 percent recorded in a results note', 20, 8],
    ['Running unattended', 'Fourteen consecutive days of scheduled runs with zero manual restarts, logged by the health check', 10, 4],
  ].map(([name, dod, weight, h], i) => ({ sequence: i + 1, name, definition_of_done: dod, weight: bad && i === 0 ? 10 : weight,
    estimated_hours: h, depends_on: i ? [i] : [], reward_worthy: i === 1 || i === 4, reward_reason: i === 1 ? 'First working version' : i === 4 ? 'Goal reached' : '',
    decision_ids: i === 1 && decId ? [decId] : [] }));
  const tasks = [
    { sequence: 1, title: 'List the Zebra Lighthouse source feeds', definition_of_done: 'List of 10+ feeds saved with URLs', estimated_minutes: 60, energy: 'shallow', context: ['@laptop'], blocked_by: [], reuses_existing_task: !!taskId, existing_task_id: taskId || '' },
    { sequence: 2, title: bad ? 'Look into hosting choices' : 'Check access method for each feed', definition_of_done: 'Each feed marked RSS, API or scrape', estimated_minutes: 45, energy: 'Shallow', context: ['@LAPTOP'], blocked_by: [1], reuses_existing_task: false, existing_task_id: '' },
    { sequence: 3, title: 'Write the one-page scope note', definition_of_done: 'Scope note saved with in and out of scope lists', estimated_minutes: 90, energy: 'Deep', context: ['@laptop'], blocked_by: [1], reuses_existing_task: false, existing_task_id: '' },
    { sequence: 4, title: 'Draft the summary format for one item', definition_of_done: 'One sample summary written to the agreed format', estimated_minutes: 60, energy: 'Deep', context: [], blocked_by: [3], reuses_existing_task: false, existing_task_id: '' },
    { sequence: 5, title: 'Decide the storage table layout', definition_of_done: 'Table columns written down in the scope note', estimated_minutes: 60, energy: 'Deep', context: ['@laptop'], blocked_by: [3], reuses_existing_task: false, existing_task_id: '' },
  ];
  return { outcome_type: 'Creation', outcome_type_reason: 'An artifact built and working',
    metric: { name: '', unit: '', baseline: 0, baseline_known: false, target: 0, target_known: false, reason: 'No natural count' },
    milestones: ms, milestone_1_tasks: tasks, next_action_sequence: 1,
    decisions_applied: [...(decId ? [{ decision_id: decId, effect: 'Pipeline milestones assume the home server' }] : []), { decision_id: 'made-up-id', effect: 'x' }],
    assumptions: ['The home server has spare capacity'], risks: ['Feeds may block scraping'], questions: [] };
}
const reply = obj => ({ type: 'message', stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(obj) }] });
const goodModel = (req) => reply(plan(req.messages[0].content));
const pages = (N, ds) => Object.values(N.pages).filter(p => p.parent_ds === ds);
const prop = (p, name) => { const x = p.properties[name]; return x.title ? x.title.map(t => t.plain_text).join('') : x.rich_text ? x.rich_text.map(t => t.plain_text).join('') : x.number !== undefined ? x.number : x.select !== undefined ? (x.select && x.select.name) : x.relation ? x.relation.map(r => r.id) : x.checkbox !== undefined ? x.checkbox : x.date ? x.date.start : x.date; };
const setRow = (N, id, decision, reasoning) => N.patch(id, { properties: Object.assign({ 'Your Decision': { select: { name: decision } }, 'Status': { select: { name: 'Decided' } } },
  reasoning ? { 'Your Reasoning': { rich_text: [{ type: 'text', text: { content: reasoning } }] } } : {}) });

let passed = 0;
function test(name, fn) { fn(); passed++; console.log('✓', name); }

// 1 — happy path, with a retry
const W = world();
let res;
test('decompose: invalid first output is retried, then a plan row is queued and read back', () => {
  let calls = 0;
  const model = (req, attempt) => { calls++; return attempt === 1 ? reply(plan(req.messages[0].content, { bad: true })) : goodModel(req); };
  const out = runDecompose(W.N, { user_id: 'u1', goal_id: W.goal }, model);
  res = out;
  assert.strictEqual(calls, 2);
  const v1 = out.r.outputs['Validate plan'][0].json;
  assert.ok(v1.errors.some(e => e.includes('weights sum to 95')), v1.errors);
  assert.ok(v1.errors.some(e => e.includes('look into')), v1.errors);
  const retryReq = out.r.outputs['Build retry request'][0].json.request;
  assert.strictEqual(retryReq.messages[retryReq.messages.length - 1].role, 'user');
  assert.ok(!('temperature' in retryReq));
  assert.strictEqual(out.result.outcome, 'queued', out.result.reason);
  assert.strictEqual(out.result.ok, true);
});
const P = res.r.outputs['Render plan row'][0].json.plan;
test('plan: code computes hours, dates and verdict; decisions grounded; existing task reused', () => {
  assert.strictEqual(P.schedule.weekly_hours, 2.5);   // Phase 1 formula recomputed: 33.5 × 10% × 75% = 2.51 → 2.5
  assert.ok(P.schedule.basis.includes('recomputed'));
  assert.strictEqual(P.schedule.total_hours, 42);
  assert.strictEqual(P.schedule.verdict, 'no_target_date');
  assert.ok(P.milestones.every(m => /^\d{4}-\d{2}-\d{2}$/.test(m.target_date)));
  assert.strictEqual(P.milestones[4].target_date, P.schedule.finish);
  assert.ok(P.goal_updates.find(u => u.key === 'targetDate' && u.to === P.schedule.finish));
  assert.ok(P.goal_updates.find(u => u.key === 'outcomeType' && u.to === 'Creation'));
  assert.ok(P.goal_updates.find(u => u.key === 'metric' && u.to === 'Weighted milestone progress'));
  assert.ok(P.goal_updates.find(u => u.key === 'baseline' && u.to === 0));
  assert.strictEqual(P.decisions_applied.length, 1);
  assert.ok(P.warnings.some(w => w.includes('made-up-id')));
  assert.strictEqual(P.tasks[0].existing_task_id, W.task);
  assert.strictEqual(P.tasks[1].context[0], '@laptop');   // enum case mapped
  assert.strictEqual(P.tasks[1].energy, 'Shallow');
  assert.strictEqual(P.project.id, W.project);
});
test('decompose input: only relevant in-force decisions; closed tasks and other areas excluded', () => {
  const inp = res.r.outputs['Build decomposer input'][0].json.input;
  const titles = inp.decisions.map(d => d.title);
  assert.ok(titles.includes('Zebra Lighthouse runs on the home server, not a cloud host'));
  assert.ok(titles.includes('PhD writing comes before tool-building on weekdays'));   // secondary area
  assert.ok(!titles.includes('Stop buying chess books'));
  assert.ok(!titles.includes('Host Zebra Lighthouse in the cloud'));   // Reversed
  assert.strictEqual(titles[0], 'Zebra Lighthouse runs on the home server, not a cloud host');   // phrase match ranks first
  assert.deepStrictEqual(inp.tasks.map(t => t.title), ['List the Zebra Lighthouse source feeds']);
  const user = res.r.outputs['Build decomposer request'][0].json.request.messages[0].content;
  assert.ok(!/Austin/i.test(user + res.r.outputs['Build decomposer request'][0].json.request.system));   // no names in prompts
});
test('plan row: Plan JSON round-trips, Plan ID matches, chunks ≤ 2000, body lists every change', () => {
  const row = pages(W.N, DS.dq)[0];
  assert.strictEqual(prop(row, 'Type'), 'Plan Approval');
  assert.strictEqual(prop(row, 'Status'), 'Awaiting You');
  assert.strictEqual(prop(row, 'Plan ID'), P.plan_id);
  assert.ok(row.properties['Plan JSON'].rich_text.length >= 2);   // forced to chunk
  const md = W.N.markdown[row.id];
  assert.ok(md.includes('**NEXT ACTION** List the Zebra Lighthouse source feeds'));
  assert.ok(md.includes('Goal → Target Date: (empty) → ' + P.schedule.finish));
  assert.ok(md.includes('★ reward-worthy'));
  console.log('\n----- rendered plan body (synthetic) -----\n' + md + '\n------------------------------------------\n');
  console.log('Recommendation:', prop(row, 'Recommendation'));
  console.log('Rationale:', prop(row, 'Rationale'));
});
test('decompose again while the plan is open → skipped, no second row', () => {
  const out = runDecompose(W.N, { user_id: 'u1', goal_id: W.goal }, goodModel);
  assert.strictEqual(out.result.outcome, 'skipped');
  assert.ok(out.result.reason.includes('already open'));
  assert.strictEqual(pages(W.N, DS.dq).length, 1);
});
test('apply with nothing decided → none', () => { assert.strictEqual(runApply(W.N, goodModel, 'u1').action, 'none'); });

const rowId = pages(W.N, DS.dq)[0].id;
test('apply Accepted: creates, links, reads back, marks Applied', () => {
  setRow(W.N, rowId, 'Accepted');
  const a = runApply(W.N, goodModel, 'u1');
  assert.strictEqual(a.action, 'apply');
  assert.ok(!a.upd.markdown.includes('incomplete'), a.upd.markdown);
  const ms = pages(W.N, DS.milestones);
  assert.strictEqual(ms.length, 5);
  assert.strictEqual(ms.reduce((s, m) => s + prop(m, 'Weight'), 0), 100);
  const m1 = ms.find(m => prop(m, 'Sequence') === 1), m2 = ms.find(m => prop(m, 'Sequence') === 2);
  assert.deepStrictEqual(prop(m2, 'Blocked By'), [m1.id]);
  assert.strictEqual(prop(m2, 'Reward-worthy'), true);
  const tasks = pages(W.N, DS.tasks).filter(t => String(prop(t, 'Plan Ref')).startsWith(P.plan_id));
  assert.strictEqual(tasks.length, 5);
  const reused = W.N.get(W.task);
  assert.strictEqual(prop(reused, 'Status'), 'Next');
  assert.strictEqual(prop(reused, 'Created By'), 'Extractor');   // untouched
  assert.deepStrictEqual(prop(reused, 'Milestone'), [m1.id]);
  assert.deepStrictEqual(prop(W.N.get(W.project), 'Next Action'), [W.task]);
  const g = W.N.get(W.goal);
  assert.strictEqual(prop(g, 'Outcome Type'), 'Creation');
  assert.strictEqual(prop(g, 'Target Date'), P.schedule.finish);
  assert.strictEqual(prop(g, 'Baseline'), 0);
  assert.strictEqual(prop(g, 'Status'), 'Incubating');   // promotion is separate
  assert.strictEqual(prop(W.N.get(rowId), 'Status'), 'Applied');
  assert.ok(prop(W.N.get(rowId), 'Applied At'));
});
test('apply re-run on the same plan → no duplicates, still verifies', () => {
  const before = Object.keys(W.N.pages).length;
  setRow(W.N, rowId, 'Accepted');
  const a = runApply(W.N, goodModel, 'u1');
  assert.strictEqual(Object.keys(W.N.pages).length, before);
  assert.ok(a.upd.markdown.includes('Applied ✓'), a.upd.markdown);
});
test('decompose a goal that now has milestones → skipped', () => {
  W.N.patch(rowId, { properties: { 'Status': { select: { name: 'Applied' } } } });
  assert.strictEqual(runDecompose(W.N, { user_id: 'u1', goal_id: W.goal }, goodModel).result.outcome, 'skipped');
});

// 2 — partial failure then retry
test('partial failure → Awaiting You with problems; retry completes without duplicates', () => {
  const X = world();
  runDecompose(X.N, { user_id: 'u1', goal_id: X.goal }, goodModel);
  const row = pages(X.N, DS.dq)[0].id;
  setRow(X.N, row, 'Accepted');
  X.N.failOn = (op, body) => op === 'create' && JSON.stringify(body).includes('Write the one-page scope note') ? 'simulated 502' : null;
  const a1 = runApply(X.N, goodModel, 'u1');
  assert.ok(a1.upd.markdown.includes('Apply incomplete'), a1.upd.markdown);
  assert.ok(a1.upd.markdown.includes('T3'));
  assert.strictEqual(prop(X.N.get(row), 'Status'), 'Awaiting You');
  X.N.failOn = null;
  setRow(X.N, row, 'Accepted');
  const a2 = runApply(X.N, goodModel, 'u1');
  assert.ok(a2.upd.markdown.includes('Applied ✓'), a2.upd.markdown);
  assert.strictEqual(pages(X.N, DS.milestones).length, 5);
  const planTasks = pages(X.N, DS.tasks).filter(t => String(prop(t, 'Plan Ref')).includes('#T'));
  assert.strictEqual(planTasks.length, 5);
});

// 3 — Modified → revise
test('Modified → revised plan row created, old row closed with a link', () => {
  const X = world();
  runDecompose(X.N, { user_id: 'u1', goal_id: X.goal }, goodModel);
  const old = pages(X.N, DS.dq)[0].id;
  setRow(X.N, old, 'Modified', 'Make milestone 1 smaller');
  let seenFeedback = '';
  const model = req => { seenFeedback = req.messages[0].content; return goodModel(req); };
  const a = runApply(X.N, model, 'u1');
  assert.strictEqual(a.action, 'revise');
  assert.ok(seenFeedback.includes('Make milestone 1 smaller') && seenFeedback.includes('YOUR PREVIOUS PLAN'));
  assert.strictEqual(a.sub.result.outcome, 'queued', a.sub.result.reason);
  assert.strictEqual(pages(X.N, DS.dq).length, 2);
  assert.strictEqual(prop(X.N.get(old), 'Status'), 'Applied');
  assert.ok(X.N.markdown[old].includes(a.sub.result.url));
  const fresh = JSON.parse(prop(X.N.get(a.sub.result.dq_id), 'Plan JSON'));
  assert.strictEqual(fresh.mode, 'revise');
  assert.strictEqual(fresh.supersedes_dq_id, old);
});
test('Modified with no reasoning → back to Awaiting You', () => {
  const X = world();
  runDecompose(X.N, { user_id: 'u1', goal_id: X.goal }, goodModel);
  const row = pages(X.N, DS.dq)[0].id;
  setRow(X.N, row, 'Modified');
  assert.strictEqual(runApply(X.N, goodModel, 'u1').action, 'invalid');
  assert.strictEqual(prop(X.N.get(row), 'Status'), 'Awaiting You');
});

// 4 — Rejected, edited JSON, foreign milestones
test('Rejected all → Applied, nothing created', () => {
  const X = world();
  runDecompose(X.N, { user_id: 'u1', goal_id: X.goal }, goodModel);
  const row = pages(X.N, DS.dq)[0].id;
  setRow(X.N, row, 'Rejected all');
  assert.strictEqual(runApply(X.N, goodModel, 'u1').action, 'reject');
  assert.strictEqual(pages(X.N, DS.milestones).length, 0);
  assert.strictEqual(prop(X.N.get(row), 'Status'), 'Applied');
});
test('hand-edited Plan JSON → refused', () => {
  const X = world();
  runDecompose(X.N, { user_id: 'u1', goal_id: X.goal }, goodModel);
  const row = pages(X.N, DS.dq)[0];
  const json = prop(row, 'Plan JSON').replace('Sources and scope fixed', 'Sources fixed');
  X.N.patch(row.id, { properties: { 'Plan JSON': { rich_text: [{ type: 'text', text: { content: json.slice(0, 2000) } }, { type: 'text', text: { content: json.slice(2000, 4000) } }, { type: 'text', text: { content: json.slice(4000, 6000) } }, { type: 'text', text: { content: json.slice(6000, 8000) } }, { type: 'text', text: { content: json.slice(8000) } }].filter(c => c.text.content) } } });
  setRow(X.N, row.id, 'Accepted');
  const a = runApply(X.N, goodModel, 'u1');
  assert.strictEqual(a.action, 'invalid');
  assert.ok(a.upd.markdown.includes('edited'));
  assert.strictEqual(pages(X.N, DS.milestones).length, 0);
});
test('milestones added by hand after planning → refused', () => {
  const X = world();
  runDecompose(X.N, { user_id: 'u1', goal_id: X.goal }, goodModel);
  X.N.seed(DS.milestones, { 'Milestone': T('Hand-made'), 'Goal': REL([X.goal]) });
  setRow(X.N, pages(X.N, DS.dq)[0].id, 'Accepted');
  const a = runApply(X.N, goodModel, 'u1');
  assert.strictEqual(a.action, 'invalid');
  assert.ok(a.upd.markdown.includes('did not come from this plan'));
});

// 5 — capacity unknown, target date unrealistic, schema problems
test('Allocatable Hrs/Wk is a plain number → used as is', () => {
  const X = world({}, 'number');
  const p = runDecompose(X.N, { user_id: 'u1', goal_id: X.goal }, goodModel).r.outputs['Render plan row'][0].json.plan;
  assert.strictEqual(p.schedule.weekly_hours, 2.3);   // 30 × 10% × 75% = 2.25 → 2.3
});
test('Allocatable Hrs/Wk is a formula and daily hours are missing → no dates; verdict unknown; noted', () => {
  const X = world({}, 'none');
  const out = runDecompose(X.N, { user_id: 'u1', goal_id: X.goal }, goodModel);
  const p = out.r.outputs['Render plan row'][0].json.plan;
  assert.strictEqual(p.schedule.verdict, 'unknown');
  assert.ok(p.milestones.every(m => m.target_date === null));
  assert.ok(!p.goal_updates.some(u => u.key === 'targetDate'));
  assert.ok(p.warnings.some(w => w.includes('formula')));
});
test('existing target date too early → unrealistic, date change listed, user values kept', () => {
  const X = world();
  const g = X.mkGoal('Get Zebra Lighthouse running fast', { 'Target Date': { date: { start: '2026-12-31' } }, 'Metric': R('feeds live'), 'Target': { number: 10 } });
  X.N.seed(DS.projects, { 'Project': T('Zebra fast'), 'Goal': REL([g]), 'Status': SEL('Active') });
  const out = runDecompose(X.N, { user_id: 'u1', goal_id: g }, goodModel);
  const p = out.r.outputs['Render plan row'][0].json.plan;
  assert.strictEqual(p.schedule.verdict, 'unrealistic');
  const u = p.goal_updates.find(x => x.key === 'targetDate');
  assert.strictEqual(u.from, '2026-12-31');
  assert.ok(!p.goal_updates.some(x => x.key === 'metric' || x.key === 'target'));
  assert.strictEqual(p.metric.name, 'feeds live');
  assert.ok(out.r.outputs['Render plan row'][0].json.create_body.properties['Recommendation'].rich_text[0].text.content.includes('moves it to'));
});
test('several projects, none Active → tasks go under the project holding the reused task, not the first listed', () => {
  const X = world();
  const g = X.mkGoal('Get Zebra Lighthouse deployed');
  X.N.seed(DS.projects, { 'Project': T('Zebra deployment'), 'Goal': REL([g]), 'Status': SEL('Incubating') });
  const audit = X.N.seed(DS.projects, { 'Project': T('Zebra audit'), 'Goal': REL([g]), 'Status': SEL('Incubating') }).id;
  X.N.seed(DS.projects, { 'Project': T('Zebra testing'), 'Goal': REL([g]), 'Status': SEL('Incubating') });
  const t = X.N.seed(DS.tasks, { 'Task': T('List the Zebra Lighthouse source feeds'), 'Project': REL([audit]), 'Status': SEL('Inbox'), 'Area': REL([X.area.Technology]) }).id;
  const out = runDecompose(X.N, { user_id: 'u1', goal_id: g }, goodModel);
  const p = out.r.outputs['Render plan row'][0].json.plan;
  assert.ok(p.tasks.some(x => x.existing_task_id === t), 'the task in the audit project is reused');
  assert.strictEqual(p.project.id, audit);
  assert.ok(p.warnings.some(w => w.includes('"Zebra audit"') && w.includes('already holds 1')));
  // No reuse and none Active: the first listed, and the warning says so
  const g2 = X.mkGoal('Get Zebra Lighthouse documented');
  const first = X.N.seed(DS.projects, { 'Project': T('Zebra docs A'), 'Goal': REL([g2]), 'Status': SEL('Incubating') }).id;
  X.N.seed(DS.projects, { 'Project': T('Zebra docs B'), 'Goal': REL([g2]), 'Status': SEL('Incubating') });
  const p2 = runDecompose(X.N, { user_id: 'u1', goal_id: g2 }, goodModel).r.outputs['Render plan row'][0].json.plan;
  assert.strictEqual(p2.project.id, first);
  assert.ok(p2.warnings.some(w => w.includes('the first listed')));
});
test('a model reply that stays invalid → failed result, no row', () => {
  const X = world();
  const out = runDecompose(X.N, { user_id: 'u1', goal_id: X.goal }, req => reply(plan(req.messages[0].content, { bad: true })));
  assert.strictEqual(out.result.outcome, 'failed');
  assert.strictEqual(out.result.ok, false);
  assert.strictEqual(pages(X.N, DS.dq).length, 0);
});
test('max_tokens stop → failed with the fix named', () => {
  const X = world();
  const out = runDecompose(X.N, { user_id: 'u1', goal_id: X.goal }, () => ({ stop_reason: 'max_tokens', content: [] }));
  assert.ok(out.result.reason.includes('maxTokens'));
});
test('missing Plan Ref property and missing "Plan Approval" option → one clear config error', () => {
  const N = new FakeNotion(buildSchemas({ drop: ['milestones.planRef'], formula: ['capacity.allocatable'] }));
  N.schemas[DS.dq].properties['Type'].options = ['Capacity'];
  const g = N.seed(DS.goals, { 'Goal': T('x') }).id;
  assert.throws(() => runDecompose(N, { user_id: 'u1', goal_id: g }, goodModel), e =>
    e.message.includes('"Plan Ref"') && e.message.includes('option "Plan Approval"'));
});
test('missing user_id → refused', () => {
  const X = world();
  assert.throws(() => runDecompose(X.N, { goal_id: X.goal }, goodModel), /user_id is required/);
});
test('terminal goal → skipped', () => {
  const X = world();
  const g = X.mkGoal('Done thing', { 'Status': SEL('Achieved') });
  assert.strictEqual(runDecompose(X.N, { user_id: 'u1', goal_id: g }, goodModel).result.outcome, 'skipped');
});

// 6 — live-schema facts from the 20 Nov schema read
test('live schema: Milestones without Blocked By → plan applies, order kept by Sequence', () => {
  const X = world({ drop: ['milestones.blockedBy'] });
  runDecompose(X.N, { user_id: 'u1', goal_id: X.goal }, goodModel);
  const row = pages(X.N, DS.dq)[0];
  assert.deepStrictEqual(prop(row, 'Affected Goals'), [X.goal]);
  setRow(X.N, row.id, 'Accepted');
  const a = runApply(X.N, goodModel, 'u1');
  assert.ok(a.upd.markdown.includes('Applied ✓'), a.upd.markdown);
  assert.ok(!X.N.calls.some(c => c[0] === 'PATCH /pages' && JSON.stringify(c[2]).includes('"Blocked By"') && pages(X.N, DS.milestones).some(m => m.id === c[1])));
});
test('a decision linked to the goal by Related Goal is shown first, whatever its wording or Area', () => {
  const X = world();
  X.N.seed(DS.decisions, { 'Decision': T('Keep weekends free'), 'Status': SEL('Active'), 'Area': REL([X.area.Personal]), 'Related Goal': REL([X.goal]) });
  const inp = runDecompose(X.N, { user_id: 'u1', goal_id: X.goal }, goodModel).r.outputs['Build decomposer input'][0].json.input;
  assert.strictEqual(inp.decisions[0].title, 'Keep weekends free');
});
test('"Chose alternative" on a plan → refused with a clear message', () => {
  const X = world();
  runDecompose(X.N, { user_id: 'u1', goal_id: X.goal }, goodModel);
  const row = pages(X.N, DS.dq)[0].id;
  setRow(X.N, row, 'Chose alternative');
  const a = runApply(X.N, goodModel, 'u1');
  assert.strictEqual(a.action, 'invalid');
  assert.ok(a.upd.markdown.includes("doesn't apply to a plan"));
});

// ---- P2d: import mode
const IMPORTED = { label: 'ChatGPT — Zebra plan, 27 Nov', milestones: [
    { title: 'Pick the feeds', done_when: 'Ten feeds chosen', est_hours: 5, status: 'done' },
    { title: 'Pipeline runs', done_when: 'One run end to end', est_hours: 12 },
    { title: 'Daily digest', done_when: 'Digest five days running', est_hours: 9 }],
  first_steps: [{ title: 'Write the scope note', est_minutes: 90 }],
  done_so_far: ['Chose the home server'], open_questions: ['Which store?'] };
test('import mode: the imported plan reaches the prompt, done work is marked, and the row says where it came from', () => {
  const X = world();
  let seen = null;
  const out = runDecompose(X.N, { user_id: 'u1', goal_id: X.goal, mode: 'import', imported: IMPORTED }, (req) => { seen = req; return goodModel(req); });
  assert.strictEqual(out.result.outcome, 'queued', out.result.reason);
  const u = seen.messages[0].content;
  assert.ok(u.includes('=== PLAN IMPORTED FROM ChatGPT — Zebra plan, 27 Nov'));
  assert.ok(u.includes('M1 Pick the feeds (5h) [done]: Ten feeds chosen'));
  assert.ok(u.includes('S1 Write the scope note (90m)'));
  assert.ok(u.includes('- Chose the home server') && u.includes('- Which store?'));
  assert.ok(seen.system.includes('16. In import mode, translate the imported plan'));
  const P2 = out.r.outputs['Render plan row'][0].json;
  assert.strictEqual(P2.plan.mode, 'import');
  assert.ok(prop(pages(X.N, DS.dq)[0], 'Rationale').startsWith('Imported from ChatGPT — Zebra plan, 27 Nov'));
  assert.ok(P2.markdown.includes('Imported from: **ChatGPT — Zebra plan, 27 Nov**'));
});
test('import mode: missing or empty imported plan is refused; initial plans carry no import label', () => {
  const X = world();
  assert.throws(() => runDecompose(X.N, { user_id: 'u1', goal_id: X.goal, mode: 'import' }, goodModel), /import needs imported/);
  assert.throws(() => runDecompose(X.N, { user_id: 'u1', goal_id: X.goal, mode: 'import', imported: { label: 'x', milestones: [], first_steps: [] } }, goodModel), /at least one/);
  const out = runDecompose(X.N, { user_id: 'u1', goal_id: X.goal }, goodModel);
  assert.ok(!out.r.outputs['Render plan row'][0].json.markdown.includes('Imported from'));
  assert.ok(!prop(pages(X.N, DS.dq)[0], 'Rationale').startsWith('Imported'));
});
test('import mode: an accepted imported plan applies like any plan', () => {
  const X = world();
  runDecompose(X.N, { user_id: 'u1', goal_id: X.goal, mode: 'import', imported: IMPORTED }, goodModel);
  setRow(X.N, pages(X.N, DS.dq)[0].id, 'Accepted');
  const a = runApply(X.N, goodModel, 'u1');
  assert.strictEqual(a.action, 'apply');
  assert.strictEqual(pages(X.N, DS.milestones).length, 5);
});
console.log(`\n${passed} tests passed`);
