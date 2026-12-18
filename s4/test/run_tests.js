// S4 synthetic tests: T4.1–T4.13 plus the subworkflow edge cases. Synthetic data only.
const crypto = require('crypto');
const { Notion, pgClient, mkEnv } = require('./harness');
const U = 'owner';
const rid = () => crypto.randomUUID();
let pass = 0, fail = 0;
const ok = (cond, name, extra) => { if (cond) { pass++; } else { fail++; console.log('FAIL', name, extra !== undefined ? JSON.stringify(extra) : ''); } };
const near = (a, b) => a !== null && a !== undefined && Math.abs(a - b) < 1e-9;
const today = '2026-11-25';

(async () => {
  const pg = await pgClient();
  // the harness role cannot delete non-test rows; all test events are is_test
  await pg.query('DELETE FROM planning_events WHERE is_test');
  const N = new Notion();
  const env = mkEnv(N, pg);
  const goal = N.create('goals', { Goal: 'ZZ TEST progress', Status: 'Incubating' });
  const M1 = N.create('milestones', { Milestone: 'ZZ TEST M1', Status: 'In Progress', 'Est. Hours': 20, Weight: 40, 'Completion %': 50, Goal: [goal] });
  const M2 = N.create('milestones', { Milestone: 'ZZ TEST M2', Status: 'In Progress', 'Est. Hours': 30, Weight: 30, 'Completion %': 60, Goal: [goal], _taskDerived: 42.46 });
  const M3 = N.create('milestones', { Milestone: 'ZZ TEST M3', Status: 'In Progress', Weight: 30, Goal: [goal] });
  const task = N.create('tasks', { Task: 'ZZ TEST task A', 'Actual Minutes': 45, Milestone: [M1] });
  const S = (command, args, extra = {}) => env.scope(Object.assign({ user_id: U, command, args, request_id: rid(), is_test: true, today }, extra));
  const fm = id => { const p = N.get(id).properties; const v = n => { const x = p[n]; if (!x) return undefined; if (x.type === 'formula') return x.formula[x.formula.type]; if (x.type === 'number') return x.number; if (x.type === 'select') return x.select && x.select.name; if (x.type === 'date') return x.date && x.date.start; if (x.type === 'rich_text') return x.rich_text.map(r => r.plain_text).join(''); return null; };
    return { status: v('Status'), est: v('Est. Hours'), pct: v('Completion %'), banked: v('Banked Hours'), bankedOn: v('Banked On'), obs: v('Obsolete Hours'), size: v('Scope Size Hours'), done: v('Scope Done Hours'), check: v('Banking Check'), isBanked: v('Is Banked'), note: v('Scope Note') }; };
  const events = async () => (await pg.query('SELECT * FROM planning_events WHERE is_test ORDER BY occurred_at, event_id')).rows;

  // T4.1
  const r1id = rid();
  const r1 = await S('milestone.complete', { milestoneId: M1 }, { request_id: r1id, expected: { status: 'In Progress', estHours: 20, bankedHours: null } });
  let m = fm(M1);
  ok(r1.status === 'applied' && r1.verified, 'T4.1 applied', r1);
  ok(m.status === 'Done' && m.pct === 100 && m.banked === 20 && m.bankedOn === today && m.done === 20 && m.isBanked === true, 'T4.1 values', m);
  ok(/Done/.test(r1.verifiedWhat) && /Completion 100 %/.test(r1.verifiedWhat) && /Banked Hours 20/.test(r1.verifiedWhat) && /Banked On 2026-11-25/.test(r1.verifiedWhat), 'T4.1 verifiedWhat names four values', r1.verifiedWhat);
  let ev = await events();
  ok(ev.length === 1 && ev[0].kind === 'banked' && ev[0].after.bankedHours === 20 && ev[0].reason === null && ev[0].source === 'pwa' && ev[0].actor === 'owner', 'T4.1 one banked event', ev);
  ok(r1.events.length === 1 && r1.events[0] === ev[0].event_id, 'T4.1 result event id');
  ok(ev[0].goal_id === goal && ev[0].milestone_id === M1 && ev[0].is_test === true, 'T4.1 event ids');

  // T4.2 same request id: no write, no event; direct re-send to sub_record_event → duplicates 1
  const w0 = N.writes;
  const r2 = await S('milestone.complete', { milestoneId: M1 }, { request_id: r1id });
  ok(r2.replayed === true && r2.status === 'applied' && N.writes === w0, 'T4.2 replay writes nothing', r2);
  const dup = await env.record({ user_id: U, events: [{ kind: 'banked', source: 'pwa', actor: 'owner', goal_id: goal, milestone_id: M1, after: { bankedHours: 20 }, request_id: r1id, is_test: true }] });
  ok(dup.duplicates === 1 && dup.recorded === 0 && dup.ok && dup.results[0].eventId === ev[0].event_id, 'T4.2 duplicates 1', dup);
  ok((await events()).length === 1, 'T4.2 still one event');

  // T4.3 estimate revised to 40 after banking
  const r3 = await S('milestone.reviseEstimate', { milestoneId: M1, estHours: 40 }, { reason: 'scope grew' });
  m = fm(M1);
  ok(r3.status === 'applied' && m.est === 40 && m.size === 20 && m.done === 20 && m.check === '', 'T4.3', { r3, m });
  ev = await events();
  ok(ev[1].kind === 'estimate_revised' && ev[1].note === 'Banked hours unchanged' && ev[1].reason === 'scope grew' && ev[1].before.estHours === 20 && ev[1].after.estHours === 40, 'T4.3 event', ev[1]);

  // T4.4 mark 8 h obsolete
  const r4 = await S('scope.markObsolete', { milestoneId: M1, hours: 8 }, { reason: 'parser redesign' });
  m = fm(M1);
  ok(r4.status === 'applied' && m.obs === 8 && m.size === 12 && m.done === 12 && m.banked === 20, 'T4.4 values', { r4, m });
  ok(N.raw(task).vals['Actual Minutes'] === 45, 'T4.4 task actual unchanged');
  ev = await events();
  ok(ev[2].kind === 'obsolete_adjusted' && ev[2].reason === 'parser redesign' && ev[2].after.obsoleteHours === 8, 'T4.4 event', ev[2]);

  // T4.5 obsolete 15 more → 23 > 20
  let n = (await events()).length; let wb = N.writes;
  const r5 = await S('scope.markObsolete', { milestoneId: M1, hours: 15 }, { reason: 'more' });
  ok(r5.status === 'rejected' && N.writes === wb && (await events()).length === n, 'T4.5 rejected', r5);

  // T4.6 no reason
  const r6 = await S('scope.markObsolete', { milestoneId: M1, hours: 1 });
  ok(r6.status === 'rejected' && r6.code === 'reason_required' && N.writes === wb && (await events()).length === n, 'T4.6 reason_required', r6);
  const r6b = await S('scope.markObsolete', { milestoneId: M1, hours: 1 }, { reason: '   ' });
  ok(r6b.code === 'reason_required', 'T4.6 whitespace reason');

  // T4.7 correct banked to 18
  const r7 = await S('scope.correctBanked', { milestoneId: M1, bankedHours: 18 }, { reason: 'overcounted' });
  m = fm(M1);
  ok(r7.status === 'applied' && m.banked === 18 && m.size === 10, 'T4.7 values', { r7, m });
  ev = await events();
  ok(ev[3].kind === 'banked_corrected' && ev[3].before.bankedHours === 20 && ev[3].after.bankedHours === 18, 'T4.7 event', ev[3]);
  const r7b = await S('scope.correctBanked', { milestoneId: M1, bankedHours: 5 }, { reason: 'x' });
  ok(r7b.status === 'rejected', 'T4.7 below obsolete rejected', r7b);

  // T4.8 reopen at 80 %
  const r8 = await S('milestone.reopen', { milestoneId: M1, completionPercent: 80 }, { reason: 'found a bug' });
  m = fm(M1);
  ok(r8.status === 'applied' && m.status === 'In Progress' && m.banked === 18 && m.check === '⚠ Reopened, was banked 18 h' && m.size === 40 && near(m.done, 32), 'T4.8 values', { r8, m });
  ev = await events();
  ok(ev[4].kind === 'reopened' && ev[4].reason === 'found a bug' && ev[4].after.status === 'In Progress', 'T4.8 event', ev[4]);

  // T4.9 complete again → rebanked 40, obsolete cleared
  const r9 = await S('milestone.complete', { milestoneId: M1 });
  m = fm(M1);
  ok(r9.status === 'applied' && m.banked === 40 && (m.obs === null || m.obs === undefined) && m.status === 'Done', 'T4.9 values', { r9, m });
  ev = await events();
  ok(ev[5].kind === 'rebanked' && ev[5].before.bankedHours === 18 && ev[5].before.obsoleteHours === 8 && ev[5].after.obsoleteHours === null, 'T4.9 event', ev[5]);

  // T4.10 conflict
  wb = N.writes; n = (await events()).length;
  const r10 = await S('milestone.setCompletion', { milestoneId: M2, percent: 70 }, { expected: { completionPercent: 50 } });
  ok(r10.status === 'conflict' && r10.code === 'stale' && r10.current.completionPercent === 60 && N.writes === wb && (await events()).length === n, 'T4.10', r10);

  // T4.11 complete M3 with no estimate
  const r11 = await S('milestone.complete', { milestoneId: M3 });
  m = fm(M3);
  ok(r11.status === 'applied' && r11.warnings.includes('not_banked_no_estimate') && m.status === 'Done' && m.banked === null && m.check === '⚠ Done, no estimate: not banked', 'T4.11', { r11, m });
  ev = await events();
  ok(ev[6].kind === 'completion_changed' && ev[6].after.completionPct === 100, 'T4.11 event', ev[6]);

  // T4.12 observe 0
  const r12 = await S('outcome.observe', { goalId: goal, value: 0, observedOn: today, evidence: 'manual check' });
  const gv = N.raw(goal).vals;
  ok(r12.status === 'applied' && gv['Observed Value'] === 0 && gv['Observation Source'] === 'You' && gv['Observation Verified'] === false && gv['Observed On'] === today, 'T4.12', { r12, gv });
  ev = await events();
  ok(ev[7].kind === 'outcome_observed' && ev[7].goal_id === goal && ev[7].milestone_id === null && ev[7].after.observedValue === 0, 'T4.12 event', ev[7]);
  ok(/Verified unchecked/.test(r12.verifiedWhat) && /Observed Value 0/.test(r12.verifiedWhat), 'T4.12 verifiedWhat', r12.verifiedWhat);

  // T4.13 forced write failure
  n = (await events()).length;
  const r13 = await S('milestone.setCompletion', { milestoneId: M2, percent: 65 }, { test_fault: 'write_property' });
  ok(r13.status !== 'applied' && r13.status === 'failed' && (await events()).length === n && N.raw(M2).vals['Completion %'] === 60, 'T4.13', r13);
  const r13b = await S('milestone.setCompletion', { milestoneId: M2, percent: 65 }, { test_fault: 'write_property', is_test: false });
  ok(r13b.status === 'applied', 'T4.13 fault ignored outside tests', r13b);
  await S('milestone.setCompletion', { milestoneId: M2, percent: 60 }, { reason: 'restore after test' });

  // ---------- edge cases ----------
  // setCompletion lowering needs a reason; raising does not
  const e1 = await S('milestone.setCompletion', { milestoneId: M2, percent: 40 });
  ok(e1.code === 'reason_required', 'lowering needs reason', e1);
  const e2 = await S('milestone.setCompletion', { milestoneId: M2, percent: 60 });
  ok(e2.status === 'applied' && e2.warnings.includes('no_change'), 'same value → no_change, no event', e2);
  // useTaskDerived rounds to 1 dp with note
  n = (await events()).length;
  const e3 = await S('milestone.useTaskDerived', { milestoneId: M2 });
  ok(e3.status === 'applied' && N.raw(M2).vals['Completion %'] === 42.5, 'useTaskDerived 42.5', e3);
  ev = await events();
  ok(ev[ev.length - 1].note === 'Accepted task-derived %' && ev[ev.length - 1].reason === null, 'useTaskDerived note');
  // useTaskDerived on a milestone without a readable value
  const M4 = N.create('milestones', { Milestone: 'ZZ TEST M4', Status: 'Not Started', 'Est. Hours': 5, Goal: [goal] });
  ok((await S('milestone.useTaskDerived', { milestoneId: M4 })).status === 'rejected', 'useTaskDerived unreadable rejected');
  // wrong page type
  ok((await S('milestone.reopen', { milestoneId: goal, completionPercent: 10 }, { reason: 'x' })).code === 'not_found', 'goal id as milestone → not_found');
  ok((await S('outcome.observe', { goalId: M2, value: 1, observedOn: today, evidence: 'e' })).code === 'not_found', 'milestone id as goal → not_found');
  // missing page
  ok((await S('milestone.reopen', { milestoneId: '00000000-0000-4000-8000-000000000000', completionPercent: 10 }, { reason: 'x' })).status === 'failed', 'missing page → failed');
  // future observation date, negative value, missing evidence
  ok((await S('outcome.observe', { goalId: goal, value: 1, observedOn: '2026-11-26', evidence: 'e' })).code === 'invalid_args', 'future observedOn');
  ok((await S('outcome.observe', { goalId: goal, value: -1, observedOn: today, evidence: 'e' })).code === 'invalid_args', 'negative value');
  ok((await S('outcome.observe', { goalId: goal, value: 1, observedOn: today, evidence: ' ' })).code === 'invalid_args', 'blank evidence');
  // unknown command, bad request id, unknown expected key
  ok((await S('milestone.delete', { milestoneId: M2 })).code === 'command_unavailable', 'unknown command');
  ok((await env.scope({ user_id: U, command: 'milestone.complete', args: { milestoneId: M2 }, request_id: 'abc' })).code === 'invalid_args', 'bad request id');
  ok((await S('milestone.complete', { milestoneId: M2 }, { expected: { weight: 30 } })).code === 'invalid_args', 'unknown expected key');
  ok((await S('milestone.reopen', { milestoneId: M2, completionPercent: 100 }, { reason: 'x' })).code === 'invalid_args', 'reopen 100 rejected');
  // reopen a milestone that is not Done
  ok((await S('milestone.reopen', { milestoneId: M2, completionPercent: 10 }, { reason: 'x' })).status === 'rejected', 'reopen not Done rejected');
  // markObsolete on unbanked
  ok((await S('scope.markObsolete', { milestoneId: M2, hours: 1 }, { reason: 'x' })).status === 'rejected', 'obsolete on unbanked rejected');
  // complete with conflict on expected
  ok((await S('milestone.complete', { milestoneId: M2 }, { expected: { estHours: 31 } })).code === 'stale', 'complete stale');
  // complete an already Done milestone
  ok((await S('milestone.complete', { milestoneId: M1 })).status === 'rejected', 'complete Done rejected');

  // change.explain on an unexplained_change, twice with the same request id, and on a reasoned event
  const ue = (await pg.query(`INSERT INTO planning_events (user_id, kind, source, actor, milestone_id, goal_id, field, before, after, detected_on, is_test)
     VALUES ('owner','unexplained_change','snapshot_detected','system','${M2}','${goal}','completionPct','{"completionPct":60}','{"completionPct":70}','${today}',true) RETURNING event_id`)).rows[0].event_id;
  const xr = rid();
  const x1 = await S('change.explain', { eventId: ue }, { reason: 'checked in person', request_id: xr });
  ok(x1.status === 'recorded' && x1.verified && x1.events.length === 1, 'explain recorded', x1);
  const exRow = (await pg.query(`SELECT * FROM planning_events WHERE explains_event_id = '${ue}'`)).rows;
  const orig = (await pg.query(`SELECT reason FROM planning_events WHERE event_id = '${ue}'`)).rows[0];
  ok(exRow.length === 1 && exRow[0].reason === 'checked in person' && orig.reason === null, 'explain stored beside original');
  const x2 = await S('change.explain', { eventId: ue }, { reason: 'checked in person', request_id: xr });
  ok(x2.replayed === true && x2.status === 'recorded', 'explain replay', x2);
  // direct retry through sub_record_event (the S3 carry-over: explanation dedupe without a record id)
  const xd = await env.record({ user_id: U, events: [{ kind: 'explanation_added', source: 'pwa', actor: 'owner', explains_event_id: ue, reason: 'checked in person', request_id: xr, is_test: true }] });
  ok(xd.duplicates === 1 && xd.recorded === 0, 'explanation dedupe without goal/milestone', xd);
  ok((await pg.query(`SELECT count(*)::int c FROM planning_events WHERE explains_event_id = '${ue}'`)).rows[0].c === 1, 'still one explanation');
  ok((await S('change.explain', { eventId: ev[2].event_id }, { reason: 'x' })).status === 'rejected', 'explain a reasoned event rejected');
  ok((await S('change.explain', { eventId: crypto.randomUUID() }, { reason: 'x' })).code === 'not_found', 'explain missing event');
  ok((await S('change.explain', { eventId: ue })).code === 'reason_required', 'explain needs reason');
  ok((await env.scope({ user_id: 'someone', command: 'change.explain', args: { eventId: ue }, reason: 'x', request_id: rid(), is_test: true })).code === 'not_found', 'explain other user → not_found');

  // sub_bank_milestone detected / baseline
  const M5 = N.create('milestones', { Milestone: 'ZZ TEST M5', Status: 'Done', 'Est. Hours': 12, 'Completion %': 100, Goal: [goal] });
  const b1 = await env.bank({ user_id: U, milestone_id: M5, mode: 'detected', request_id: rid(), is_test: true, today });
  ev = await events(); const last = ev[ev.length - 1];
  ok(b1.status === 'applied' && N.raw(M5).vals['Banked Hours'] === 12 && last.kind === 'banked' && last.actor === 'system' && last.source === 'banking_step' && /^Completed directly in Notion/.test(last.note) && last.reason === null, 'detected banks with note', { b1, last });
  ok(N.raw(M5).vals.Status === 'Done' && last.after.bankedHours === 12 && last.after.bankedOn === today && !('status' in last.after), 'detected writes banking fields only');
  const b2 = await env.bank({ user_id: U, milestone_id: M5, mode: 'detected', request_id: rid(), is_test: true, today });
  ok(b2.status === 'no_change', 'detected again → no_change', b2);
  const M6 = N.create('milestones', { Milestone: 'ZZ TEST M6', Status: 'Done', Goal: [goal] });
  n = (await events()).length;
  const b3 = await env.bank({ user_id: U, milestone_id: M6, mode: 'baseline', is_test: true, today });
  ok(b3.status === 'no_change' && b3.warnings.includes('not_banked_no_estimate') && (await events()).length === n, 'baseline no estimate → no write, no event', b3);
  const M7 = N.create('milestones', { Milestone: 'ZZ TEST M7', Status: 'Done', 'Est. Hours': 3, Goal: [goal] });
  const b4 = await env.bank({ user_id: U, milestone_id: M7, mode: 'baseline', is_test: true, today });
  ev = await events();
  ok(b4.status === 'applied' && ev[ev.length - 1].note === `Completed before banking existed; banked from Est. Hours on ${today}`, 'baseline note', ev[ev.length - 1]);
  let threw = false; try { await env.bank({ user_id: U, milestone_id: M7, mode: 'complete', is_test: true }); } catch (e) { threw = true; }
  ok(threw, 'bank complete without request_id throws');

  // Postgres down: the write stands, the result says history_not_recorded
  env.pgDown = true;
  const p1 = await S('milestone.setCompletion', { milestoneId: M4, percent: 10 });
  env.pgDown = false;
  ok(p1.status === 'applied' && p1.warnings.includes('replay_check_unavailable') && p1.warnings.includes('history_not_recorded') && N.raw(M4).vals['Completion %'] === 10, 'pg down → applied + history_not_recorded', p1);
  env.pgDown = true;
  const p2 = await S('change.explain', { eventId: ue }, { reason: 'x' });
  env.pgDown = false;
  ok(p2.status === 'failed', 'explain with pg down → failed', p2);
  // Notion write outage
  N.failNextPatch = true;
  const p3 = await S('milestone.setCompletion', { milestoneId: M4, percent: 20 });
  ok(p3.status === 'failed' && p3.warnings.some(w => /notion_write_failed: Service unavailable$/.test(w)), 'notion 503 → failed, first line only', p3);

  // sub_record_event validation and batching
  const v1 = await env.record({ user_id: U, events: [
    { kind: 'banked', source: 'pwa', actor: 'owner', milestone_id: M1, request_id: rid(), is_test: true, after: { bankedHours: 1 } },
    { kind: 'nope', source: 'pwa', actor: 'owner', milestone_id: M1, is_test: true },
    { kind: 'banked', source: 'pwa', actor: 'owner', is_test: true },
    { kind: 'banked', source: 'pwa', actor: 'owner', milestone_id: M1, is_test: true, colour: 'red' }] });
  ok(v1.recorded === 1 && v1.failed === 3 && v1.ok === false && v1.errors.length === 3, 'invalid events counted as failed', v1);
  const v2 = await env.record({ user_id: U, events: [] });
  ok(v2.ok && v2.recorded === 0 && v2.failed === 0, 'no events → ok');
  // a CHECK violation fails the whole batch (one transaction)
  const before = (await events()).length;
  const v3 = await env.record({ user_id: U, events: [
    { kind: 'banked', source: 'pwa', actor: 'owner', milestone_id: M1, request_id: rid(), is_test: true },
    { kind: 'obsolete_adjusted', source: 'pwa', actor: 'owner', milestone_id: M1, request_id: rid(), is_test: true }] });
  ok(v3.ok === false && v3.recorded === 0 && v3.failed === 2 && (await events()).length === before, 'CHECK violation rolls back the batch', v3);
  // a reason containing $ev$ and quotes survives
  const tricky = "it's $ev$ fine'); DROP TABLE x; --";
  const v4 = await env.record({ user_id: U, events: [{ kind: 'reopened', source: 'pwa', actor: 'owner', milestone_id: M1, reason: tricky, request_id: rid(), is_test: true }] });
  const got = (await pg.query(`SELECT reason FROM planning_events WHERE event_id = '${v4.eventIds[0]}'`)).rows[0].reason;
  ok(v4.recorded === 1 && got === tricky, 'quoting safe', { v4, got });
  // user mismatch
  const v5 = await env.record({ user_id: U, events: [{ user_id: 'x', kind: 'banked', source: 'pwa', actor: 'owner', milestone_id: M1, is_test: true }] });
  ok(v5.failed === 1, 'user mismatch rejected');
  // two unexplained changes on one night, same record different fields, no request id
  const u2 = await env.record({ user_id: U, events: [
    { kind: 'unexplained_change', source: 'snapshot_detected', actor: 'system', milestone_id: M4, field: 'completionPct', detected_on: today, is_test: true },
    { kind: 'unexplained_change', source: 'snapshot_detected', actor: 'system', milestone_id: M4, field: 'estHours', detected_on: today, is_test: true }] });
  const u3 = await env.record({ user_id: U, events: [
    { kind: 'unexplained_change', source: 'snapshot_detected', actor: 'system', milestone_id: M4, field: 'completionPct', detected_on: today, is_test: true }] });
  ok(u2.recorded === 2 && u3.duplicates === 1 && u3.recorded === 0, 'unexplained once per field and night', { u2, u3 });

  // Task-Derived % reads -1 when the milestone has no estimated tasks
  const M8 = N.create('milestones', { Milestone: 'ZZ TEST M8', Status: 'In Progress', 'Est. Hours': 5, Goal: [goal], _taskDerived: -1 });
  const td = await S('milestone.useTaskDerived', { milestoneId: M8 });
  ok(td.status === 'rejected' && N.raw(M8).vals['Completion %'] === undefined, 'Task-Derived -1 refused', td);
  // history subworkflow unreachable: the write stands, the result says so
  env.subDown = true;
  const h1 = await S('milestone.setCompletion', { milestoneId: M8, percent: 30 });
  const h2 = await S('milestone.complete', { milestoneId: M8 });
  const h3 = await S('change.explain', { eventId: ue }, { reason: 'later' });
  env.subDown = false;
  ok(h1.status === 'applied' && h1.warnings.includes('history_not_recorded') && N.raw(M8).vals['Completion %'] === 30, 'record sub down → applied + history_not_recorded', h1);
  ok(h2.status === 'failed' && /banking step failed: Workflow is not active/.test(h2.warnings.join(' ')) && N.raw(M8).vals.Status === 'In Progress', 'bank sub down → failed, nothing written', h2);
  ok(h3.status === 'failed' && h3.warnings.includes('history_not_recorded'), 'explain with record sub down → failed', h3);
  // Notion error message is the API message, one line
  const M9 = N.create('milestones', { Milestone: 'ZZ TEST M9', Status: 'In Progress', 'Est. Hours': 5, 'Completion %': 10, Goal: [goal] });
  const f1 = await S('milestone.setCompletion', { milestoneId: M9, percent: 20 }, { test_fault: 'write_property' });
  ok(f1.warnings.includes('notion_write_failed: Completion % (fault test) is not a property that exists.'), 'fault message', f1.warnings);

  // A timed-out write that landed is applied (and recorded); one that did not land is failed
  N.timeoutLanded = true;
  const t1 = await S('milestone.setCompletion', { milestoneId: M9, percent: 40 });
  ev = await events();
  ok(t1.status === 'applied' && t1.verified && t1.events.length === 1 && N.raw(M9).vals['Completion %'] === 40 && /landed/.test(t1.warnings.join(' ')), 'timeout but landed → applied + event', t1);
  N.failNextPatch = true;
  const t2 = await S('milestone.setCompletion', { milestoneId: M9, percent: 50 });
  ok(t2.status === 'failed' && t2.events.length === 0, 'error and not landed → failed', t2);

  await pg.query('DELETE FROM planning_events WHERE is_test');
  await pg.end();
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
