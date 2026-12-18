// Render tests: every screen from contract view models, without a browser (contract §17 items 2–4, 9, 11, 12;
// review fixes B2, B3, B4, B6). The screens are pure functions, so their HTML can be checked directly.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as V from '../src/views.js';
import { createFakeBackend } from '../src/fakebackend.js';
import { IDS } from '../src/fixtures.js';
import { validate } from './lib/schema.js';

const TODAY = '2026-11-25';
const text = html => html.replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/g, ' ').replace(/\s+/g, ' ');

function build(scenario = 'default', { commands } = {}) {
  const b = createFakeBackend({ today: TODAY, scenario });
  const session = b.session();
  if (commands) session.features.commands = commands;
  const env = (r, p) => { const o = b.read(r, p); return o.status === 200 ? { status: 'ready', env: o.body } : { status: 'error', error: { message: o.body.error.message, requestId: o.body.error.requestId } }; };
  const views = { goals: env('views/goals'), tasks: env('views/tasks'), 'tasks:today': env('views/tasks', { scheduledFor: TODAY }), projects: env('views/projects'), decisions: env('views/decisions'), inbox: env('views/inbox') };
  for (const id of [IDS.goalApp, IDS.goalRun, IDS.goalBake, IDS.goalLoan]) views[`goal:${id}`] = env(`views/goals/${id}`);
  const state = { session, views, taskFilter: 'All', modal: null };
  const ctx = { mode: 'api', features: session.features, tz: 'Europe/London', longDate: 'Wednesday 25 November', clientVersion: '0.3.0',
    can: c => session.features.commands.includes(c), busy: () => false };
  return { state, ctx, b };
}

function allScreens({ state, ctx }) {
  return {
    today: V.todayView(state, ctx), goals: V.goalsView(state, ctx), tasks: V.tasksView(state, ctx), decisions: V.decisionsView(state, ctx), inbox: V.inboxView(state, ctx),
    goalApp: V.goalDetailView(state, ctx, IDS.goalApp), goalRun: V.goalDetailView(state, ctx, IDS.goalRun), goalBake: V.goalDetailView(state, ctx, IDS.goalBake), goalLoan: V.goalDetailView(state, ctx, IDS.goalLoan),
    missing: V.goalDetailView(state, ctx, 'no-such-goal'),
    modals: ['task-complete', 'decision-answer', 'decision-revise', 'capture', 'ms-set', 'ms-complete', 'ms-reopen', 'outcome-observe', 'inbox-promote', 'inbox-clarify', 'settings', 'install']
      .map(type => V.modalView({ type, id: type === 'decision-answer' ? IDS.decPlan : type === 'decision-revise' ? IDS.decDone : 'x', metric: '<b>m</b>', unit: '<i>u</i>', current: '<img src=x>', today: '2026-11-25', title: '<b>t</b>', values: { title: '"><img src=x onerror=1>' } }, state, ctx)).join('')
  };
}

test('XSS probe is inert: hostile strings everywhere, and strings where numbers belong (B2)', () => {
  const s = allScreens(build('xss'));
  for (const [name, html] of Object.entries(s)) {
    assert.ok(!/<img\b/i.test(html), `${name} contains a live <img>`);
    assert.ok(!/onerror="/i.test(html.replace(/&quot;|&#39;/g, '')) || !/<[^>]*onerror=/i.test(html), `${name} has an onerror attribute`);
  }
  // A string in a numeric field never renders as a number or a bar width.
  for (const html of Object.values(s)) assert.ok(!/data-w="50/.test(html), 'string percent used as a width');
});

test('empty data renders empty states, never a crash (B3)', () => {
  const s = allScreens(build('empty'));
  assert.match(s.goals, /No open goals/);
  assert.match(s.today, /Nothing scheduled for today/);
  assert.match(s.decisions, /No decisions/);
  assert.match(s.inbox, /Inbox is clear/);
  assert.match(s.tasks, /No tasks here/);
});

test('null renders as unknown, never as 0, NaN, null or undefined (B4)', () => {
  const s = allScreens(build('nulls'));
  for (const [name, html] of Object.entries(s)) {
    const t = text(html);
    assert.ok(!/\bNaN\b|\bundefined\b|\bnull\b|Infinity/.test(t), `${name}: ${t.match(/.{0,40}(NaN|undefined|null|Infinity).{0,40}/)?.[0]}`);
  }
  assert.match(text(s.tasks), /No estimate/);
  assert.match(text(s.goalApp), /Completion not set/);
});

test('2. actualMinutes 0 renders "0 min"; null renders "not logged"', () => {
  const t = text(V.tasksView(build().state, build().ctx));
  assert.match(t, /Record three test users watering.*?Actual: 0 min/);
  const { state, ctx, b } = build();
  b.command({ command: 'task.complete', args: { taskId: 'aaaaaaaa-0000-4000-8000-000000000503', actualMinutes: null }, expected: null, reason: null }, crypto.randomUUID());
  state.views.tasks = { status: 'ready', env: b.read('views/tasks').body };
  assert.match(text(V.tasksView(state, ctx)), /Easy 5 km run.*?Actual: not logged/);
});

test('3. scope null hides the track; weightsValid false shows the warning, never a percentage', () => {
  const { state, ctx } = build();
  const run = V.goalDetailView(state, ctx, IDS.goalRun);
  assert.ok(!/class="track"/.test(run), 'no scope track when scope is null');
  assert.match(run, /Weights need fixing \(sum 90\)/);
  assert.ok(!/Milestone progress/.test(run), 'no milestone bar when weights are invalid');
  const goals = V.goalsView(state, ctx);
  assert.match(goals, /Milestone weights need fixing \(sum 90\)/);
});

test('4. Private records are shown and marked; hidden-for-unknown-sensitivity is counted', () => {
  const { state, ctx } = build();
  assert.match(V.goalsView(state, ctx), /Clear the car loan early<\/a><\/h3>|Clear the car loan early/);
  assert.match(V.goalsView(state, ctx), /pill private/);
  assert.match(V.tasksView(state, ctx), /Compare refinancing quotes<span class="pill private"/);
  const stale = build('stale');
  const g = V.goalsView(stale.state, stale.ctx);
  assert.match(text(g), /2 records hidden because their sensitivity couldn.t be read/);
  assert.match(text(g), /Showing data from 4 min ago/);
});

test('9. unexplained_change renders the exact label', () => {
  const { state, ctx } = build();
  assert.match(text(V.goalDetailView(state, ctx, IDS.goalApp)), /Changed directly in Notion; no reason recorded: Completion % 20 → 25/);
});

test('11. commands absent from features.commands are not offered', () => {
  const none = build('default', { commands: [] });
  const s = allScreens(none);
  for (const a of ['task-complete', 'task-reopen', 'decision-answer', 'capture', 'goal-plan', 'ms-use-td', 'ms-set', 'inbox-promote', 'inbox-clarify', 'inbox-defer', 'inbox-discard']) {
    for (const [name, html] of Object.entries(s)) if (name !== 'modals') assert.ok(!html.includes(`data-action="${a}"`), `${name} offers ${a}`);
  }
  const all = allScreens(build());
  assert.ok(all.tasks.includes('data-action="task-complete"'));
  assert.ok(all.decisions.includes('data-action="decision-answer"'));
  // Plan Approval rows never offer "Chose alternative" (the server's allowedAnswers decide).
  const st = build();
  const modal = V.modalView({ type: 'decision-answer', id: IDS.decPlan }, st.state, st.ctx);
  assert.ok(!modal.includes('Chose alternative'));
});

test('12. remaining at 6× trackHours: done width unchanged and a break mark shows the number', () => {
  const display = { trackHours: 50 };
  const base = { unit: 'hours-equivalent', banked: 10, provisional: 5, obsolete: 0, remaining: 20, total: 35, percent: 42.9, unestimatedMilestones: 0, label: '15 h done (estimated) · 20 h to go' };
  const long = { ...base, remaining: 300, total: 315, label: '15 h done (estimated) · 300 h to go' };
  const w = html => [...html.matchAll(/track-seg (\w+)" data-w="([\d.]+)"/g)].reduce((o, m) => ({ ...o, [m[1]]: Number(m[2]) }), {});
  const a = w(V.scopeTrack(base, display)), b = w(V.scopeTrack(long, display));
  assert.equal(a.banked, 20); assert.equal(a.provisional, 10);
  assert.deepEqual([b.banked, b.provisional], [a.banked, a.provisional], 'done width unchanged');
  assert.equal(b.banked + b.provisional + b.remaining, 100, 'remaining stops at the edge');
  assert.match(V.scopeTrack(long, display), /track-break/);
  assert.match(V.scopeTrack(long, display), /300 h to go/);
  assert.ok(!/track-break/.test(V.scopeTrack(base, display)));
  // Without a fixed scale: total / 0.65, no break mark.
  assert.ok(!/track-break/.test(V.scopeTrack(long, null)));
  assert.match(V.scopeTrack(long, null), /aria-label="15 h done \(estimated\) · 300 h to go"/);
});

test('API mode shows no demo copy (B6)', () => {
  const s = allScreens(build());
  for (const [name, html] of Object.entries(s)) {
    assert.ok(!/\b(sample|illustrative|scripted|demo|fictional)\b/i.test(text(html)), `${name}: ${text(html).match(/.{0,30}\b(sample|illustrative|scripted|demo|fictional)\b.{0,30}/i)?.[0]}`);
  }
});

test('a failed view shows its own error with the request id and a retry, others still render', () => {
  const { state, ctx } = build();
  state.views.decisions = { status: 'error', error: { message: "Notion didn't answer in time", requestId: 'req-42' } };
  const today = V.todayView(state, ctx);
  assert.match(text(today), /Notion didn t answer in time/);
  assert.match(today, /req-42/);
  assert.match(today, /data-action="retry-view" data-key="decisions"/);
  assert.match(today, /Easy 5 km run/, 'the other sections still render');
});

test('connection states are distinct: not on tailnet, not owner, outdated', () => {
  assert.match(V.connectionView('not_on_tailnet'), /Connect Tailscale/);
  assert.match(text(V.connectionView('not_owner')), /isn t the owner/);
  assert.match(V.connectionView('outdated'), /data-action="reload"/);
});

test('decision answers show the recorded state and the next step, not a success claim', () => {
  const { state, ctx } = build();
  const html = V.decisionsView(state, ctx);
  assert.match(html, /Answer recorded; the apply step will act on it/);
  assert.match(html, /You answered Accepted: Same thing, keep the clearer name\./);
  // Recommendation → Rationale → Options and costs, in that order (B5).
  const i = html.indexOf('Recommendation'), j = html.indexOf('Rationale'), k = html.indexOf('Options and costs');
  assert.ok(i > 0 && i < j && j < k);
});

// ---------- 0.3.0
test('0.3.0: Change answer shows only on a recorded, non-plan decision, and only when the server offers it', () => {
  const on = build(), off = build('default', { commands: ['decision.answer'] });
  const d = V.decisionsView(on.state, on.ctx);
  assert.equal((d.match(/data-action="decision-revise"/g) || []).length, 1, 'one recorded non-plan decision in the fixtures');
  assert.match(d, new RegExp(`data-action="decision-revise" data-id="${IDS.decDone}"`));
  assert.ok(!/decision-revise/.test(V.decisionsView(off.state, off.ctx)));
  const plan = on.state.views.decisions.env.data.decisions.find(x => x.type === 'Plan Approval');
  plan.appliedState = 'recorded'; plan.answer = { decision: 'Accepted', reasoning: null };
  assert.equal((V.decisionsView(on.state, on.ctx).match(/data-action="decision-revise"/g) || []).length, 1, 'a recorded plan approval cannot be changed');
});

test('0.3.0: milestones offer Complete when not Done and Reopen when Done; goals with a metric offer Record value', () => {
  const b = build();
  const app = V.goalDetailView(b.state, b.ctx, IDS.goalApp);
  assert.equal((app.match(/data-action="ms-reopen"/g) || []).length, 1, 'one Done milestone');
  assert.equal((app.match(/data-action="ms-complete"/g) || []).length, 3, 'three not Done');
  assert.match(app, /data-action="outcome-observe"/);
  assert.ok(!/outcome-observe/.test(V.goalDetailView(b.state, b.ctx, IDS.goalBake)), 'no metric, nothing to record');
  const off = build('default', { commands: ['milestone.setCompletion'] });
  const offHtml = V.goalDetailView(off.state, off.ctx, IDS.goalApp);
  assert.ok(!/ms-complete|ms-reopen|outcome-observe/.test(offHtml));
});

test('0.3.0: the new forms say what will happen and require the reason, value, date and evidence', () => {
  const b = build();
  const html = type => text(V.modalView({ type, id: type === 'decision-revise' ? IDS.decDone : 'x', title: 'M', estHours: 4, metric: 'Beta testers', unit: 'testers', current: 'Beta testers 3 of 10', today: TODAY }, b.state, b.ctx));
  assert.match(html('ms-complete'), /banks its estimate of 4 h/);
  assert.match(text(V.modalView({ type: 'ms-complete', id: 'x', title: 'M', estHours: null }, b.state, b.ctx)), /no estimate, so no hours are banked/);
  assert.match(html('decision-revise'), /You answered Accepted: Same thing, keep the clearer name/);
  assert.match(html('outcome-observe'), /Now: Beta testers 3 of 10/);
  const ob = V.modalView({ type: 'outcome-observe', id: 'x', metric: 'm', today: TODAY }, b.state, b.ctx);
  assert.match(ob, /type="date" required max="2026-11-25" value="2026-11-25"/);
  assert.match(ob, /name="evidence" rows="3" required/);
  assert.match(V.modalView({ type: 'ms-reopen', id: 'x', title: 'M' }, b.state, b.ctx), /name="reason" rows="3" required/);
});

test('0.3.0 demo backend: defer then Undo puts the item back; Undo needs a noted status', () => {
  const b = createFakeBackend({ today: TODAY });
  const key = () => crypto.randomUUID();
  const cmd = body => b.command({ expected: null, reason: null, ...body }, key());
  assert.equal(cmd({ command: 'inbox.defer', args: { itemId: IDS.inbox1 }, expected: { status: 'New' } }).body.status, 'applied');
  assert.ok(!b.read('views/inbox').body.data.items.some(i => i.ref.id === IDS.inbox1));
  const r = cmd({ command: 'inbox.restore', args: { itemId: IDS.inbox1 }, expected: { status: 'Deferred' } });
  assert.equal(r.body.verifiedWhat, 'Item reads New again');
  assert.ok(b.read('views/inbox').body.data.items.some(i => i.ref.id === IDS.inbox1));
  assert.equal(cmd({ command: 'inbox.restore', args: { itemId: IDS.inbox1 }, expected: { status: 'New' } }).body.status, 'rejected');
});

test('0.3.0 demo backend: change answer, complete and reopen a milestone, record an outcome', () => {
  const b = createFakeBackend({ today: TODAY });
  const cmd = body => b.command({ expected: null, reason: null, ...body }, crypto.randomUUID());
  assert.equal(cmd({ command: 'decision.revise', args: { rowId: IDS.decDone, decision: 'Rejected all', reasoning: '' }, expected: { status: 'Decided', decision: 'Accepted' } }).body.error.code, 'reason_required');
  assert.equal(cmd({ command: 'decision.revise', args: { rowId: IDS.decDone, decision: 'Rejected all', reasoning: 'x' }, expected: { status: 'Decided', decision: 'Modified' } }).body.error.code, 'stale');
  assert.equal(cmd({ command: 'decision.revise', args: { rowId: IDS.decDone, decision: 'Rejected all', reasoning: 'Keep both after all' }, expected: { status: 'Decided', decision: 'Accepted' } }).body.status, 'recorded');
  const goal = () => b.read(`views/goals/${IDS.goalApp}`).body.data;
  const open = goal().milestones.find(m => m.status === 'In Progress');
  assert.equal(cmd({ command: 'milestone.complete', args: { milestoneId: open.ref.id }, expected: open.expected }).body.status, 'applied');
  const done = goal().milestones.find(m => m.ref.id === open.ref.id);
  assert.equal(done.status, 'Done'); assert.equal(done.banking.bankedHours, open.estHours);
  assert.equal(cmd({ command: 'milestone.reopen', args: { milestoneId: open.ref.id, completionPercent: 60 }, expected: done.expected }).body.error.code, 'reason_required');
  assert.equal(cmd({ command: 'milestone.reopen', args: { milestoneId: open.ref.id, completionPercent: 60 }, expected: done.expected, reason: 'More to do' }).body.status, 'applied');
  const g = goal().goal;
  assert.deepEqual(Object.keys(g.expected), ['observedValue', 'observedOn']);
  assert.equal(cmd({ command: 'outcome.observe', args: { goalId: IDS.goalApp, value: 4, observedOn: '2099-01-01', evidence: 'x' }, expected: g.expected }).body.error.code, 'invalid_args');
  assert.equal(cmd({ command: 'outcome.observe', args: { goalId: IDS.goalApp, value: 4, observedOn: TODAY, evidence: 'Sheet' }, expected: { observedValue: 99, observedOn: TODAY } }).body.error.code, 'stale');
  assert.equal(cmd({ command: 'outcome.observe', args: { goalId: IDS.goalApp, value: 4, observedOn: TODAY, evidence: 'Sheet' }, expected: g.expected }).body.status, 'applied');
  assert.match(goal().progress.outcome.label, /^Beta testers 4 of 10/);
});

// ---------- 0.4.0 (P2c)
test('0.4.0: capture asks for an Area (required, private ones marked); promote offers task, project or goal with the item\'s Area chosen', () => {
  const b = build();
  const cap = V.modalView({ type: 'capture', ladder: 'IDEA' }, b.state, b.ctx);
  assert.match(cap, /<select class="form-control" id="cap-area" name="area" required><option value="" selected disabled>Choose an Area<\/option>/);
  assert.equal((cap.match(/<option value="[0-9a-f-]{36}"/g) || []).length, 4);
  const item = b.state.views.inbox.env.data.items.find(i => i.suggestedArea);
  const pr = V.modalView({ type: 'inbox-promote', id: item.ref.id, title: 'x', area: item.suggestedArea.id }, b.state, b.ctx);
  assert.ok(!/value="IDEA"/.test(pr), 'an Inbox item is already an idea');
  assert.match(pr, new RegExp(`<option value="${item.suggestedArea.id}" selected>`));
  const none = { ...b.state, session: { ...b.state.session, areas: [] } };
  assert.match(V.modalView({ type: 'capture' }, none, b.ctx), /No Areas came from the server/);
});

test('0.4.0 demo backend: capture needs an Area; an idea goes to the Inbox; promote refuses Idea and needs an Area', () => {
  const b = createFakeBackend({ today: TODAY });
  const cmd = body => b.command({ expected: null, reason: null, ...body }, crypto.randomUUID());
  const area = b.session().areas[0].id;
  assert.equal(cmd({ command: 'capture.item', args: { ladder: 'TASK', title: 'x' } }).body.error.code, 'validation_failed');
  const idea = cmd({ command: 'capture.item', args: { ladder: 'IDEA', title: 'Sourdough', area } }).body;
  assert.equal(idea.verifiedWhat, 'Idea "Sourdough" added to your Inbox');
  assert.ok(b.read('views/inbox').body.data.items.some(i => i.ref.title === 'Sourdough'));
  const item = b.read('views/inbox').body.data.items.find(i => !i.suggestedArea);
  assert.equal(cmd({ command: 'inbox.promote', args: { itemId: item.ref.id, ladder: 'IDEA', area } }).body.error.code, 'validation_failed');
  assert.equal(cmd({ command: 'inbox.promote', args: { itemId: item.ref.id, ladder: 'TASK' }, expected: item.expected }).body.error.code, 'validation_failed');
  assert.match(cmd({ command: 'inbox.promote', args: { itemId: item.ref.id, ladder: 'TASK', area }, expected: item.expected }).body.verifiedWhat, /^Promoted: task/);
});

// ---------- 0.5.0 (P2d): import from another AI chat
const IMPORT_ANSWER = { format: 'lifeos.import.v1', source: { app: 'ChatGPT', chat_title: 'Side income' }, summary: 'A plan for a side income.',
  goals: [{ ref: 'G1', title: 'Earn 10k from consulting', primary_area: 'technology', status: 'committed', outcome_type: 'Milestone',
    metric: { name: 'Revenue', unit: '£', start_value: 0, current_value: 1200, current_as_of: '2026-11-01', target: 10000 }, target_date: '2027-06-30', target_date_set_by: 'assistant',
    plan_detail: 'detailed', milestones: [{ title: 'First five clients', done_when: 'Five paid' }, { title: 'Twenty clients', done_when: 'Twenty paid' }], first_steps: [], done_so_far: ['Offer page'] },
    { ref: 'G2', title: 'Learn the piano', primary_area: 'Nowhere', status: 'considering' }],
  projects: [{ ref: 'P1', title: 'Launch the offer', goal_ref: 'G1' }], ideas: [{ title: 'Start a podcast', suggested_by: 'assistant' }] };

test('0.5.0: the import prompt carries your Area names, today and the app, and nothing else from the Life OS', async () => {
  const { buildImportPrompt } = await import('../src/importprompt.js');
  const p = buildImportPrompt({ today: '2026-11-27', app: 'Claude', areas: ['Career', 'Health & Fitness'] });
  assert.match(p, /Today is 2026-11-27\. You are Claude\./);
  assert.match(p, /My life areas \(use these exact names\): Career, Health & Fitness/);
  assert.match(p, /"format": "lifeos.import.v1"/);
  assert.ok(!/\{TODAY\}|\{APP\}|\{AREAS\}/.test(p));
});

test('0.5.0: Goals offers Import; the paste screen shows the prompt; the preview lists items with ticks and Area choices', () => {
  const b = build();
  assert.match(V.goalsView(b.state, b.ctx), /data-action="import"/);
  const paste = V.modalView({ type: 'import', stage: 'paste', today: TODAY }, b.state, b.ctx);
  assert.match(paste, /id="im-prompt"[^>]*readonly>I&#39;m moving the goals|id="im-prompt"[^>]*readonly>I’m moving|id="im-prompt"[^>]*readonly>I&#x27;m moving/);
  assert.match(paste, /data-action="import-copy"/); assert.match(paste, /name="text"/);
  const fake = createFakeBackend({ today: TODAY });
  const pv = fake.command({ command: 'import.preview', args: { text: '```json\n' + JSON.stringify(IMPORT_ANSWER) + '\n```', app: 'ChatGPT' }, expected: null, reason: null }, crypto.randomUUID()).body;
  assert.equal(pv.status, 'preview');
  assert.deepEqual(validate(pv, 'command-result.json'), []);
  const html = V.modalView({ type: 'import', stage: 'preview', preview: pv.preview, warnings: pv.warnings, choices: {} }, b.state, b.ctx);
  assert.match(html, /name="inc" value="goal:G1" checked/);
  assert.match(html, /name="inc" value="idea:0"\s*>/, 'an assistant-only idea starts unticked');
  assert.match(html, /<select class="form-control compact" name="area:goal:G2"[^>]*><option value="" selected>Choose an Area/);
  assert.match(html, /by 2027-06-30 \(the assistant&#39;s date\)|by 2027-06-30 \(the assistant&#x27;s date\)|by 2027-06-30 \(the assistant's date\)/);
  assert.match(html, /Same Area as above/);
});

test('0.5.0 demo backend: start needs an Area for each goal, adds the goals Incubating and the aspiration to the Inbox, and refuses the same answer twice', () => {
  const fake = createFakeBackend({ today: TODAY });
  const cmd = args => fake.command({ command: 'import.start', args, expected: null, reason: null }, crypto.randomUUID());
  const text = JSON.stringify(IMPORT_ANSWER);
  assert.match(cmd({ text, include: ['goal:G1', 'goal:G2'] }).body.error.message, /Choose an Area for "Learn the piano"/);
  const tech = fake.session().areas.find(a => a.title === 'Technology') || fake.session().areas[0];
  const r = cmd({ text, app: 'ChatGPT', include: ['goal:G1', 'goal:G2', 'project:P1'], areas: { 'goal:G2': { primary: tech.id } } });
  assert.equal(r.status, 202); assert.equal(r.body.status, 'queued');
  assert.match(r.body.next, /then the plan is drafted for your approval/);
  assert.ok(fake.read('views/goals').body.data.goals.some(g => g.ref.title === 'Earn 10k from consulting' && g.status === 'Incubating'));
  assert.ok(fake.read('views/inbox').body.data.items.some(i => i.ref.title === 'Learn the piano' && i.type === 'Aspiration'));
  assert.match(cmd({ text, include: ['goal:G1'] }).body.error.message, /already imported/);
  const again = fake.command({ command: 'import.preview', args: { text }, expected: null, reason: null }, crypto.randomUUID()).body;
  assert.ok(again.preview.duplicate); assert.match(again.warnings[0], /^Already imported/);
});
