// Local tests for import_chat's Code nodes, with a fake reconciler, progress step and planner. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const src = n => readFileSync(new URL(`../src/${n}.js`, import.meta.url), 'utf8');
const COMMON = src('common');
const code = n => (n === 'failed_writes' ? '' : COMMON + '\n') + src(n);
const U = n => `cccccccc-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T = x => ({ type: 'title', title: [{ plain_text: x }] });
const AREAS = { object: 'list', results: [['Technology', U(901)], ['PhD', U(902)], ['Health & Fitness', U(903)]].map(([n, id]) => ({ object: 'page', id, properties: { Name: T(n) } })) };

// The job api-command's Import plan builds (see api-command tests); trimmed to what import_chat reads
const JOB = {
  label: 'ChatGPT — ZZ plan', labelDated: 'ChatGPT — ZZ plan, 27 Nov', app: 'ChatGPT', today: '2026-11-27', summary: 'x', count: 7, private: false,
  goals: [
    { key: 'goal:G1', ladder: 'GOAL', title: 'ZZ Make 100k', why: 'Freedom', area: 'Technology', areaId: U(901), secondaryAreaIds: [U(903)], evidence: 'I will', metricName: 'Revenue', metricUnit: '£',
      writes: { outcomeType: 'Milestone', baseline: 0, target: 100000, targetDate: '2027-12-31' }, observation: { value: 12000, on: '2026-11-01' },
      before: { doneSoFar: ['Picked a niche'], openQuestions: ['Price?'], targetDateSetBy: 'me' },
      plan: { label: 'ChatGPT — ZZ plan, 27 Nov', milestones: [{ seq: 1, title: 'Offer' }], first_steps: [], done_so_far: [], open_questions: [] } },
    { key: 'goal:G2', ladder: 'ASPIRATION', title: 'ZZ Learn piano', area: 'Health & Fitness', areaId: U(903), secondaryAreaIds: [], evidence: 'e', detail: null },
    { key: 'goal:G4', ladder: 'GOAL', title: 'ZZ Existing', area: 'Technology', areaId: U(901), secondaryAreaIds: [], evidence: 'e',
      writes: { outcomeType: null, baseline: null, target: 5, targetDate: '2027-01-01' }, observation: null, before: {}, plan: { label: 'l', milestones: [{ seq: 1, title: 'x' }], first_steps: [], done_so_far: [], open_questions: [] } },
  ],
  others: [
    { key: 'project:P1', ladder: 'PROJECT', title: 'ZZ Launch', area: 'Technology', parentKey: 'goal:G1', evidence: 'e' },
    { key: 'decision:0', ladder: 'DECISION', title: 'ZZ Sell to small firms', why: 'Faster', detail: null, alternatives: 'Large firms', area: 'Technology', parentKey: null, evidence: 'e' },
    { key: 'commitment:0', ladder: 'COMMITMENT', title: 'ZZ Send deck', area: 'Technology', people: ['a client'], due: '2026-12-05', parentKey: null, evidence: 'e' },
    { key: 'idea:0', ladder: 'IDEA', title: 'ZZ Podcast', area: 'Technology', parentKey: null, evidence: 'e' },
  ],
  tasks: [{ key: 'task:0', ladder: 'TASK', title: 'ZZ Draft email', area: 'Technology', parentKey: 'project:P1', due: '2026-12-01', estMinutes: 30, evidence: 'e' }],
};
let seq = 100;
function fakeReconcile(c) {
  const it = c.item;
  if (it.title === 'ZZ Existing') return { outcome: 'matched', db: 'goals', target_id: U(500), url: 'https://example.invalid/500', title: it.title, proposals: [] };
  if (it.ladder === 'ASPIRATION' || it.ladder === 'IDEA') return { outcome: 'inbox', db: 'inbox', target_id: U(++seq), url: `https://example.invalid/${seq}`, proposals: [] };
  if (it.ladder === 'COMMITMENT') return { outcome: 'queued', db: null, target_id: null, reason: 'Commitments are Level 2', proposals: [{ summary: `Record commitment "${it.title}" to a client, due ${it.due} (stated)` }] };
  if (it.title === 'ZZ Broken') return { error: { message: 'Read-back for "ZZ Broken": title is null' } };
  const db = { GOAL: 'goals', PROJECT: 'projects', TASK: 'tasks', DECISION: 'decisions' }[it.ladder];
  return { outcome: 'created', db, target_id: U(++seq), url: `https://example.invalid/${seq}`, proposals: [] };
}
function run(job, { scope = c => ({ status: 'applied' }), plan = c => ({ ok: true, outcome: 'queued', url: 'https://example.invalid/plan', verdict: 'tight' }), writeOk = true } = {}) {
  const nodes = {};
  const put = (name, items) => { nodes[name] = { isExecuted: true, first: () => ({ json: items[0] }), all: () => items.map(j => ({ json: j })) }; return items; };
  const $ = n => nodes[n] || { isExecuted: false, first: () => { throw new Error(`unexecuted ${n}`); }, all: () => [] };
  const exec = (n, input) => new Function('$input', '$', code(n))({ first: () => ({ json: input }), all: () => [{ json: input }] }, $).map(i => i.json);
  const calls = {};
  put('When called', [{ user_id: 'owner', conversation: { pageId: U(777), url: 'u', title: 'Import — x' }, job, is_test: true }]);
  put('Read areas', [AREAS]);
  for (const [prep, ex] of [['prepare_goals', 'Reconcile goals'], ['prepare_others', 'Reconcile others'], ['prepare_tasks', 'Reconcile tasks']]) {
    const name = { prepare_goals: 'Prepare goals', prepare_others: 'Prepare others', prepare_tasks: 'Prepare tasks' }[prep];
    const items = put(name, exec(prep));
    calls[name] = items;
    if (!items[0].skip) put(ex, items.map(fakeReconcile));
  }
  const fu = put('Follow-ups', exec('followups')); calls.fu = fu;
  const good = f => ({ object: f.url.endsWith('/markdown') ? 'page_markdown' : 'page', properties: Object.fromEntries(Object.entries(f.expect || {}).map(([k, v]) =>
    [k, typeof v === 'number' && k === 'Secondary Areas' ? { type: 'relation', relation: Array(v).fill({ id: 'x' }) } : typeof v === 'number' ? { type: 'number', number: v } : /^\d{4}-/.test(v) ? { type: 'date', date: { start: v } }
      : k === 'Alternatives Considered' ? { type: 'rich_text', rich_text: [{ plain_text: v }] } : { type: 'select', select: { name: v } }])) });
  // writeOk: true (all land), false (Notion 502 twice), 'retry' (the first try times out, the retry lands)
  if (!fu[0].skip) {
    put('Follow-up write', fu.map(f => (writeOk === true ? good(f) : writeOk === 'retry' ? { error: { message: 'timeout of 30000ms exceeded' } } : { object: 'error', status: 502 })));
    const fl = put('Failed writes', exec('failed_writes')); calls.fl = fl;
    if (!fl[0].skip) put('Retry writes', fl.map(f => (writeOk === 'retry' ? good(f) : { object: 'error', status: 502 })));
  }
  const ob = put('Observations', exec('observations')); calls.ob = ob;
  if (!ob[0].skip) put('Record observation', ob.map(scope));
  const pl = put('Plans', exec('plans')); calls.pl = pl;
  if (!pl[0].skip) put('Draft plans', pl.map(plan));
  const S = put('Summarise', exec('summarise'))[0];
  put('Append summary', [{ object: 'page_markdown' }]);
  const chk = exec('check', { object: 'page', properties: { 'Sync Status': { select: { name: S.status } } } })[0];
  return { calls, S, chk };
}

test('import_chat: goals first, then projects under their goal, then tasks under their project; calls shaped for the reconciler', () => {
  const { calls } = run(JOB);
  const g = calls['Prepare goals'];
  assert.equal(g.length, 3);
  assert.equal(g[0].item.ladder, 'GOAL'); assert.equal(g[0].item.metric_name, 'Revenue'); assert.equal(g[0].item.metric_target, null, 'targets are written after create, not proposed');
  assert.equal(g[0].item.speaker, 'user'); assert.equal(g[0].item.confidence, 1); assert.equal(g[0].context.areaIdByName.Technology, U(901));
  assert.equal(g[0].conversation.pageId, U(777)); assert.deepEqual(g[0].context.sameChatPageIds, [U(777)]);
  assert.equal(g[1].item.ladder, 'ASPIRATION');
  const o = calls['Prepare others'];
  assert.equal(o[0].item.parent_db, 'goals'); assert.equal(o[0].item.parent_id, U(101));
  assert.equal(o[1].item.ladder, 'DECISION'); assert.equal(o[1].item.detail, null, 'nothing lands in Chosen Option');
  assert.equal(o[2].item.due, '2026-12-05'); assert.deepEqual(o[2].item.people, ['a client']);
  const t = calls['Prepare tasks'];
  assert.equal(t[0].item.parent_db, 'projects'); assert.equal(t[0].item.estimated_minutes, 30); assert.equal(t[0].item.due, null);
});

test('import_chat: follow-ups only on records made now; observation through the progress step; plans for goals with one', () => {
  const { calls } = run(JOB);
  const fu = calls.fu;
  const gf = fu.find(f => f.what === 'goal fields');
  assert.deepEqual(gf.body.properties['Outcome Type'], { select: { name: 'Milestone' } });
  assert.deepEqual(gf.body.properties.Target, { number: 100000 }); assert.deepEqual(gf.body.properties.Baseline, { number: 0 });
  assert.deepEqual(gf.body.properties['Secondary Areas'], { relation: [{ id: U(903) }] });
  assert.ok(fu.find(f => f.what === 'goal page note').body.insert_content.content.includes('- Picked a niche'));
  assert.deepEqual(fu.find(f => f.what === 'task fields').body.properties, { 'Created By': { select: { name: 'Human' } }, 'Due Date': { date: { start: '2026-12-01' } } });
  const df = fu.find(f => f.what === 'alternatives considered');
  assert.deepEqual(df.body.properties, { 'Alternatives Considered': { rich_text: [{ type: 'text', text: { content: 'Large firms' } }] } });
  assert.deepEqual(df.expect, { 'Alternatives Considered': 'Large firms' });
  assert.ok(!fu.some(f => f.url.includes(U(500))), 'the existing goal is never changed');
  assert.equal(calls.ob.length, 1);
  assert.equal(calls.ob[0].command, 'outcome.observe'); assert.equal(calls.ob[0].args.value, 12000); assert.equal(calls.ob[0].is_test, true);
  assert.match(calls.ob[0].request_id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(calls.pl.length, 2, 'the new goal and the matched one (the planner skips it if it has milestones)');
  assert.equal(calls.pl[0].mode, 'import'); assert.equal(calls.pl[0].imported.label, 'ChatGPT — ZZ plan, 27 Nov');
});

test('import_chat: the summary says what happened to each item, and what needs you', () => {
  const { S, chk } = run(JOB, { plan: c => (c.goal_id === U(500) ? { ok: true, outcome: 'skipped', reason: 'goal already has 3 milestone(s)' } : { ok: true, outcome: 'queued', url: 'https://example.invalid/plan', verdict: 'tight' }) });
  assert.equal(S.status, 'Reconciled'); assert.equal(chk.ok, true);
  const m = S.markdown;
  assert.match(m, /### Created\n- Goal: \[ZZ Make 100k\]\(https:\/\/example.invalid\/\d+\) \(Incubating\)/);
  assert.match(m, /Goal "ZZ Existing" → \[ZZ Existing\]/);
  assert.match(m, /### In your Inbox\n- Aspiration "ZZ Learn piano"/);
  assert.match(m, /"ZZ Make 100k": plan translated and waiting for your approval in Decisions \(\[open\]\(https:\/\/example.invalid\/plan\)\), tight for the target date/);
  assert.match(m, /"ZZ Existing": no new plan \(goal already has 3 milestone\(s\)\)/);
  assert.match(m, /Record commitment "ZZ Send deck"/);
  assert.ok(!/Commitments are Level 2/.test(m), 'the proposal says it once');
  assert.match(m, /"ZZ Existing" matched your existing goal; the chat had target 5, target date 2027-01-01. Not applied/);
  assert.ok(!/### Not done/.test(m));
});

test('import_chat: failures are reported, not hidden; all items failing marks the import Failed', () => {
  const r1 = run(JOB, { writeOk: false, scope: () => ({ status: 'conflict' }), plan: c => (c.goal_id === U(500) ? { error: 'mode "import" is not built yet' } : { ok: false, outcome: 'failed', reason: 'decomposer output invalid' }) });
  assert.match(r1.S.markdown, /the goal fields could not be confirmed/);
  assert.match(r1.S.markdown, /the current figure \(12000\) was not recorded \(conflict\)/);
  assert.match(r1.S.markdown, /the plan could not be drafted \(decomposer output invalid\)/);
  assert.match(r1.S.markdown, /the plan could not be drafted \(mode "import" is not built yet\)/);
  const bad = { ...JOB, goals: [{ ...JOB.goals[1], title: 'ZZ Broken', ladder: 'GOAL', writes: {}, before: {} }], others: [], tasks: [] };
  const r2 = run(bad);
  assert.equal(r2.S.status, 'Failed'); assert.match(r2.S.markdown, /was not imported: Read-back for/);
  const empty = { ...JOB, goals: [], others: [], tasks: [JOB.tasks[0]] };
  const r3 = run(empty);
  assert.equal(r3.calls['Prepare goals'][0].skip, true); assert.equal(r3.calls['Prepare tasks'][0].item.parent_id, null);
});

test('import_chat: Check fails loudly when the status does not read back', () => {
  const nodes = { Summarise: { first: () => ({ json: { status: 'Reconciled' } }) }, 'Append summary': { first: () => ({ json: {} }) } };
  assert.throws(() => new Function('$input', '$', src('check'))({ first: () => ({ json: { object: 'error' } }) }, n => nodes[n]), /did not read Reconciled/);
});

test('import_chat: a follow-up write that times out is tried once more, and counts by the retry', () => {
  const { calls, S } = run(JOB, { writeOk: 'retry' });
  assert.equal(calls.fl.length, calls.fu.length, 'every timed-out write is retried');
  assert.deepEqual(calls.fl.map(f => f.index), calls.fu.map((f, i) => i));
  assert.equal(S.counts.problems, 0, 'the retries landed, so nothing is reported');
  const { S: S2 } = run(JOB, { writeOk: false });
  assert.ok(S2.counts.problems >= 3, 'still failing after the retry: each is reported');
});
