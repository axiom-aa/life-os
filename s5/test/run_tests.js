// S5 synthetic tests: nightly_progress_snapshot Code nodes wired as in n8n, with the S4 subworkflows,
// an in-memory Notion (goals with scope rollups, paginated queries) and Postgres 16 with the §5 DDL.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const H4 = require('/home/claude/s4/test/harness.js');
const LIB = fs.readFileSync('/home/claude/s4/src/lib.js', 'utf8');
const SRC = path.join(__dirname, '..', 'src');
function run(file, input, nodes = {}) {
  const code = fs.readFileSync(path.join(SRC, file + '.js'), 'utf8');
  const wrap = items => ({ first: () => items[0], all: () => items, last: () => items[items.length - 1] });
  const $ = name => { if (!(name in nodes)) throw new Error(`node ${name} not executed`); return wrap(nodes[name].map(j => ({ json: j }))); };
  return new Function('$input', '$', '$runIndex', LIB + '\n' + code)(wrap(input.map(j => ({ json: j }))), $, nodes.__runIndex || 0).map(i => i.json);
}
// Notion mock: extend S4's with goal rollups and paginated queries
const N = new H4.Notion();
const baseFormulas = N.formulas.bind(N);
N.formulas = function (p) {
  if (p.kind !== 'goals') return baseFormulas(p);
  const ms = Object.entries(this.pages).filter(([id, x]) => x.kind === 'milestones' && !x.in_trash && (x.vals.Goal || [])[0] === this.idOf(p)).map(([id]) => this.get(id).properties);
  const num = (pp, n) => pp[n].formula.number;
  const sum = arr => arr.filter(x => x !== null && x !== undefined).reduce((a, b) => a + b, 0);
  const total = sum(ms.map(pp => num(pp, 'Scope Size Hours'))), done = sum(ms.map(pp => num(pp, 'Scope Done Hours')));
  const r = n => ({ type: 'rollup', rollup: { type: 'number', number: n } });
  return { 'Scope Total Hours': r(total), 'Scope Done Hours': r(done), 'Progress %': r(0), 'Weight Sum': r(0), 'Scope Banked Hours': r(0),
    'Scope Remaining Hours': { type: 'formula', formula: { type: 'number', number: total - done } }, 'Scope Progress %': { type: 'formula', formula: { type: 'number', number: null } },
    'Actual Minutes Logged': r(0) };
};
N.idOf = function (p) { return Object.keys(this.pages).find(k => this.pages[k] === p); };
const SCH = { goals: { Goal: 'title', Status: ['select', ['Incubating', 'Active', 'Achieved', 'Abandoned', 'Superseded']], Target: 'number', 'Target Date': 'date',
  'Observed Value': 'number', 'Observed On': 'date', 'Observation Evidence': 'rich_text', 'Observation Source': ['select', ['You', 'Workflow']], 'Observation Verified': 'checkbox' } };
const DS = { 'e9cce342-1db9-47e9-9c78-ce683dbee867': 'goals', 'a857ad40-8a6a-48da-9c80-55402a9e5114': 'milestones' };
N.query = function (url, body, failAll) {
  const ds = url.split('/data_sources/')[1].split('/')[0];
  const kind = DS[ds];
  if (!kind || failAll) return [{ error: { message: `Could not find data_source with ID: ${ds}` } }];
  let ids = Object.keys(this.pages).filter(k => this.pages[k].kind === kind && !this.pages[k].in_trash);
  const f = body.filter;
  if (f && f.title) ids = ids.filter(k => (this.pages[k].vals.Goal || '').startsWith(f.title.starts_with));
  if (f && f.relation) ids = ids.filter(k => (this.pages[k].vals.Goal || []).includes(f.relation.contains));
  const size = body.page_size || 100, pages = [];
  for (let i = 0; i < Math.max(ids.length, 1); i += size) {
    const chunk = ids.slice(i, i + size);
    pages.push({ object: 'list', results: chunk.map(k => this.get(k)), has_more: i + size < ids.length, next_cursor: i + size < ids.length ? 'c' + (i + size) : null });
  }
  return pages;
};
// SCHEMA patch so goals include Target etc.
const H4S = require('/home/claude/s4/test/harness.js');

let pass = 0, fail = 0;
const ok = (c, name, x) => { if (c) pass++; else { fail++; console.log('FAIL', name, x === undefined ? '' : JSON.stringify(x)); } };

(async () => {
  const pg = await H4.pgClient();
  await pg.query('DELETE FROM planning_events WHERE is_test'); await pg.query('DELETE FROM progress_snapshots WHERE is_test');
  // goal_display has no is_test column; the harness role may not delete, so use the superuser connection for cleanup
  const env = H4.mkEnv(N, pg);
  const ZZ = '3336aff9-0d30-4908-86b6-1e50c15c7427';
  // place the ZZ goal under the fixed id the Context node knows
  N.pages[ZZ] = { kind: 'goals', vals: { Goal: 'ZZ TEST progress', Status: 'Incubating' }, in_trash: false };
  const real = N.create('goals', { Goal: 'Real goal', Status: 'Active' });
  const M1 = N.create('milestones', { Milestone: 'ZZ M1', Status: 'Done', 'Est. Hours': 20, 'Completion %': 100, 'Banked Hours': 20, 'Banked On': '2026-11-25', Weight: 40, Goal: [ZZ] });
  const M2 = N.create('milestones', { Milestone: 'ZZ M2', Status: 'In Progress', 'Est. Hours': 30, 'Completion %': 60, Weight: 30, Goal: [ZZ] });
  const M3 = N.create('milestones', { Milestone: 'ZZ M3', Status: 'Done', 'Completion %': 100, Weight: 30, Goal: [ZZ] });
  const M4 = N.create('milestones', { Milestone: 'ZZ M4', Status: 'Done', 'Est. Hours': 5, 'Completion %': 100, Weight: 0, Goal: [ZZ] });
  const RM = N.create('milestones', { Milestone: 'Real M', Status: 'Done', 'Est. Hours': 7, Weight: 100, Goal: [real] });
  // patch S4 harness schema for goals (Target, Target Date)
  Object.assign(require('/home/claude/s4/test/harness.js'), {});
  const goalsSchemaHack = N.get.bind(N);
  N.get = function (id) {
    const p = goalsSchemaHack(id);
    if (p && p.properties && this.pages[id] && this.pages[id].kind === 'goals') {
      p.properties.Target = { type: 'number', number: this.pages[id].vals.Target === undefined ? null : this.pages[id].vals.Target };
      p.properties['Target Date'] = { type: 'date', date: this.pages[id].vals['Target Date'] ? { start: this.pages[id].vals['Target Date'] } : null };
    }
    return p;
  };

  const nightly = async (inp) => {
    const nodes = {};
    nodes['Context'] = run('ns_context', [inp]);
    const C = nodes['Context'][0];
    nodes['Query goals'] = N.query(C.goalsUrl, C.goalsBody);
    nodes['Query milestones'] = N.query(C.milestonesUrl, C.milestonesBody);
    nodes['Build snapshots'] = run('ns_build', [{}], nodes);
    if (nodes['Build snapshots'][0].ok) {
      let h; try { h = (await pg.query(nodes['Build snapshots'][0].history_sql)).rows; } catch (e) { h = [{ error: { message: e.message } }]; }
      nodes['Load history'] = h;
      nodes['Diff and match'] = run('ns_diff', h, nodes);
      const D = nodes['Diff and match'][0];
      if (D.ok) {
        try { nodes['Write snapshots'] = (await pg.query(D.write_sql)).rows; } catch (e) { nodes['Write snapshots'] = [{ error: { message: e.message } }]; }
        if (D.events.length) { try { nodes['Record events'] = [await env.record({ user_id: D.user_id, events: D.events })]; } catch (e) { nodes['Record events'] = [{ error: { message: e.message } }]; } }
        nodes['Bank items'] = run('ns_bank_items', [{}], nodes);
        if (!nodes['Bank items'][0].skip) {
          nodes['Bank milestones'] = [];
          for (const it of nodes['Bank items']) { try { nodes['Bank milestones'].push(await env.bank(it)); } catch (e) { nodes['Bank milestones'].push({ error: { message: e.message } }); } }
        }
      }
    }
    return run('ns_report', [{}], nodes)[0].report;
  };
  const S = (command, args, extra = {}) => env.scope(Object.assign({ user_id: 'owner', command, args, request_id: crypto.randomUUID(), is_test: true }, extra));
  const evs = async (where) => (await pg.query(`SELECT * FROM planning_events WHERE is_test ${where || ''} ORDER BY occurred_at`)).rows;
  const unexpl = async d => (await pg.query(`SELECT * FROM planning_events WHERE kind = 'unexplained_change' AND detected_on = '${d}'`)).rows;
  const T = { test: true, pageSize: 2 };

  // T5.1 baseline
  let r = await nightly(Object.assign({ runDate: '2026-10-01' }, T));
  let snaps = (await pg.query(`SELECT * FROM progress_snapshots WHERE snapshot_date = '2026-10-01'`)).rows;
  ok(r.ok && r.goals === 1 && snaps.length === 1 && snaps[0].is_test && snaps[0].inputs.milestones.length === 4, 'T5.1 one snapshot (test run reads ZZ only, paginated)', { r, n: snaps.length });
  ok(r.unexplained === 0 && r.banked === 1 && N.raw(M4).vals['Banked Hours'] === 5 && N.raw(RM).vals['Banked Hours'] === undefined, 'T5.1 baseline banks M4 only', r);
  let e = await evs(`AND milestone_id = '${M4}'`);
  ok(e.length === 1 && /^Completed before banking existed/.test(e[0].note) && e[0].source === 'banking_step', 'T5.1 baseline note', e);
  let disp = (await pg.query(`SELECT * FROM goal_display WHERE goal_id = '${ZZ}'`)).rows;
  ok(disp.length === 1 && disp[0].reason === 'first_snapshot' && Math.abs(Number(disp[0].track_hours) - Math.round(55 / 0.65 * 100) / 100) < 0.01, 'T5.1 display first_snapshot = total/0.65', disp);
  ok(r.healthcheck === 'success', 'T5.1 healthcheck success');

  // T5.2 direct edit 60 → 70
  N.raw(M2).vals['Completion %'] = 70;
  r = await nightly(Object.assign({ runDate: '2026-10-02' }, T));
  let u = await unexpl('2026-10-02');
  ok(r.ok && u.length === 1 && u[0].field === 'completionPct' && u[0].before.completionPct === 60 && u[0].after.completionPct === 70 && u[0].reason === null, 'T5.2 one unexplained 60→70 (M4 banking matched)', { r, u });
  const t52 = u[0].event_id;

  // T5.3 command with reason → explained
  await S('milestone.setCompletion', { milestoneId: M2, percent: 75 }, { reason: 'checked (T5.3)' });
  r = await nightly(Object.assign({ runDate: '2026-10-03' }, T));
  ok(r.ok && (await unexpl('2026-10-03')).length === 0, 'T5.3 no unexplained', r);

  // T5.4 command to 80 then direct 85
  await S('milestone.setCompletion', { milestoneId: M2, percent: 80 });
  N.raw(M2).vals['Completion %'] = 85;
  r = await nightly(Object.assign({ runDate: '2026-10-04' }, T));
  u = await unexpl('2026-10-04');
  ok(u.length === 1 && u[0].before.completionPct === 75 && u[0].after.completionPct === 85, 'T5.4 one unexplained 75→85', u);

  // T5.5 explain T5.2's event
  const x = await S('change.explain', { eventId: t52 }, { reason: 'supervisor said so (T5.5)' });
  const orig = (await pg.query(`SELECT reason FROM planning_events WHERE event_id = '${t52}'`)).rows[0];
  ok(x.status === 'recorded' && orig.reason === null, 'T5.5 explained beside, original unchanged', x);

  // T5.6 M2 Done directly
  N.raw(M2).vals.Status = 'Done';
  r = await nightly(Object.assign({ runDate: '2026-10-05' }, T));
  u = await unexpl('2026-10-05');
  e = await evs(`AND milestone_id = '${M2}' AND kind = 'banked'`);
  ok(u.length === 1 && u[0].field === 'status' && r.banked === 1 && e.length === 1 && /^Completed directly in Notion/.test(e[0].note), 'T5.6 status unexplained + detected banking', { u, r });
  // T5.7 M3 trashed (same night as the T5.6 follow-up run)
  N.raw(M3).in_trash = true;
  r = await nightly(Object.assign({ runDate: '2026-10-06' }, T));
  u = await unexpl('2026-10-06');
  ok(u.length === 1 && u[0].field === '_exists' && u[0].before._exists === true && u[0].after._exists === false && u[0].milestone_id === M3, 'T5.6 follow-up: banked hours matched; T5.7 _exists', u);

  // T5.8 same night again
  const c0 = (await pg.query(`SELECT (SELECT count(*) FROM planning_events)::int e, (SELECT count(*) FROM progress_snapshots)::int s`)).rows[0];
  r = await nightly(Object.assign({ runDate: '2026-10-06' }, T));
  const c1 = (await pg.query(`SELECT (SELECT count(*) FROM planning_events)::int e, (SELECT count(*) FROM progress_snapshots)::int s`)).rows[0];
  ok(r.ok && c0.e === c1.e && c0.s === c1.s && r.snapshotsWritten === 0 && r.eventDuplicates === 1, 'T5.8 re-run is a no-op', { c0, c1, r });

  // T5.9 failed read
  r = await nightly(Object.assign({ runDate: '2026-10-07', fault: 'bad_source' }, T));
  const c2 = (await pg.query(`SELECT (SELECT count(*) FROM planning_events)::int e, (SELECT count(*) FROM progress_snapshots)::int s`)).rows[0];
  ok(!r.ok && r.healthcheck === 'fail' && c2.e === c1.e && c2.s === c1.s, 'T5.9 failure: nothing written, /fail', r);

  // T5.10 rescale
  const su = new (require('pg').Client)({ host: '/var/run/postgresql', user: 'postgres', database: 'lifeos' });
  await pg.query(`UPDATE goal_display SET track_hours = 50 WHERE goal_id = '${ZZ}'`);
  r = await nightly(Object.assign({ runDate: '2026-10-08' }, T));
  disp = (await pg.query(`SELECT * FROM goal_display WHERE goal_id = '${ZZ}'`)).rows[0];
  e = await evs(`AND kind = 'display_rescaled'`);
  ok(r.displayRescaled === 1 && Number(disp.track_hours) === 110 && disp.reason === 'rescaled' && e.length === 1 && e[0].before.trackHours === 50 && e[0].after.trackHours === 110, 'T5.10 rescale 50 → done 55 / 0.5', { disp, e });

  // production path reads every goal (no filter), skips terminal goals, marks ZZ as test
  N.create('goals', { Goal: 'Old goal', Status: 'Achieved' });
  const prodCtx = run('ns_context', [{}])[0];
  ok(prodCtx.test === false && prodCtx.ping === true && !prodCtx.goalsBody.filter && prodCtx.goalsBody.page_size === 100, 'production context');
  const nodes = { Context: [prodCtx], 'Query goals': N.query(prodCtx.goalsUrl, prodCtx.goalsBody), 'Query milestones': N.query(prodCtx.milestonesUrl, prodCtx.milestonesBody) };
  const b = run('ns_build', [{}], nodes)[0];
  ok(b.ok && b.goals === 2 && b.snaps.find(s => s.goal_id === ZZ).is_test === true && b.snaps.find(s => s.goal_id === real).is_test === false, 'production build: 2 non-terminal goals, ZZ marked test', b.goals);
  // a failed page in the middle of pagination fails the whole read
  const nodes2 = Object.assign({}, nodes, { 'Query milestones': nodes['Query milestones'].concat([{ error: { message: '429 rate limited' } }]) });
  ok(run('ns_build', [{}], nodes2)[0].ok === false, 'one failed page fails the run');
  // test scope: a second ZZ goal found by title but not named in goalIds is not snapshotted (its milestones were not read)
  const ZZ2 = N.create('goals', { Goal: 'ZZ TEST other', Status: 'Incubating' });
  N.create('milestones', { Milestone: 'ZZ2 M', Status: 'Not Started', 'Est. Hours': 3, Weight: 100, Goal: [ZZ2] });
  for (const extra of [[], [ZZ2]]) {
    const tc = run('ns_context', [{ test: true, goalIds: extra }])[0];
    const tb = run('ns_build', [{}], { Context: [tc], 'Query goals': N.query(tc.goalsUrl, tc.goalsBody), 'Query milestones': N.query(tc.milestonesUrl, tc.milestonesBody) })[0];
    const s2 = tb.snaps.find(x => x.goal_id === ZZ2);
    ok(tb.ok && tb.snaps.some(x => x.goal_id === ZZ) && (extra.length ? (s2 && s2.inputs.milestones.length === 1) : !s2), `test scope with goalIds=[${extra.length ? 'ZZ2' : ''}]`, tb.snaps.map(x => [x.goal_id, x.inputs.milestones.length]));
  }
  N.pages[ZZ2].in_trash = true;
  ok(run('ns_build', [{}], nodes2)[0].retry === true && run('ns_build', [{}], Object.assign({ __runIndex: 2 }, nodes2))[0].retry === false, 'read failure retried twice, then not');
  // report: banking failure → fail
  const rep = run('ns_report', [{}], { Context: [prodCtx], 'Build snapshots': [b], 'Diff and match': [{ ok: true, events: [], counts: { unexplained: 0, displaySet: 0, displayRescaled: 0 } }], 'Write snapshots': [{ w0: 2 }],
    'Bank milestones': [{ status: 'failed', warnings: ['x'] }] })[0];
  ok(rep.failed && rep.report.healthcheck === 'fail' && rep.suffix === '/fail' && rep.ping === true, 'bank failure → /fail', rep);

  await pg.query('DELETE FROM planning_events WHERE is_test'); await pg.query('DELETE FROM progress_snapshots WHERE is_test');
  await pg.end();
  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
