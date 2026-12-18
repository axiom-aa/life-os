// nightly_progress_snapshot · Build snapshots (§7.2 node 5). Any failed read stops the run: nothing is written,
// so a failure can never look like a change.
const C = $('Context').first().json;
const TERMINAL = ['Achieved', 'Abandoned', 'Superseded'];
const pages = name => {
  const out = [], errs = [];
  for (const it of $(name).all()) {
    const j = it.json || {};
    if (j.error || !Array.isArray(j.results)) errs.push(`${name}: ${j.error ? errLine(j.error) : 'no results'}`);
    else out.push(...j.results);
  }
  return { out, errs };
};
const g = pages('Query goals'), m = pages('Query milestones');
const errors = g.errs.concat(m.errs);
// A failed read is retried by the workflow (Retry reads? → Wait 60 s → Query goals), at most 3 attempts in all
const attempt = typeof $runIndex === 'number' ? $runIndex : 0;
if (errors.length) return [{ json: { ok: false, errors, goals: 0, attempt, retry: attempt < 2 } }];
const P = page => page.properties || {};
const v = (page, name) => { const x = readProp(P(page)[name]); return x === undefined ? null : x; };
const missingIn = (page, names) => names.filter(n => !(n in P(page)));
const GOAL_IN = ['Status', 'Target', 'Target Date', 'Observed Value', 'Observed On'];
const MS_IN = ['Status', 'Weight', 'Est. Hours', 'Completion %', 'Banked Hours', 'Banked On', 'Obsolete Hours', 'Goal'];
// A test run snapshots only the goals whose milestones it read (Context.testGoalIds); otherwise their milestones look deleted
const inScope = p => !C.test || C.testGoalIds.map(normId).includes(normId(p.id));
const goals = g.out.filter(p => !p.in_trash && !p.archived && !TERMINAL.includes(v(p, 'Status')) && inScope(p));
const schemaErr = [];
if (goals[0]) { const x = missingIn(goals[0], GOAL_IN); if (x.length) schemaErr.push('Goals missing: ' + x.join(', ')); }
const msPages = m.out.filter(p => !p.in_trash && !p.archived);
if (msPages[0]) { const x = missingIn(msPages[0], MS_IN); if (x.length) schemaErr.push('Milestones missing: ' + x.join(', ')); }
if (schemaErr.length) return [{ json: { ok: false, errors: schemaErr, goals: 0, retry: false } }];
const byGoal = {};
for (const p of msPages) {
  const gid = (v(p, 'Goal') || [])[0];
  if (!gid) continue;
  (byGoal[normId(gid)] = byGoal[normId(gid)] || []).push({
    id: p.id, status: v(p, 'Status'), weight: v(p, 'Weight'), estHours: v(p, 'Est. Hours'), completionPct: v(p, 'Completion %'),
    bankedHours: v(p, 'Banked Hours'), bankedOn: v(p, 'Banked On'), obsoleteHours: v(p, 'Obsolete Hours') });
}
const snaps = goals.map(p => {
  const title = titleOf(P(p)) || '';
  const isTest = C.testGoalIds.map(normId).includes(normId(p.id)) || title.startsWith(C.testTitlePrefix);
  const milestones = (byGoal[normId(p.id)] || []).sort((a, b) => a.id < b.id ? -1 : 1);
  return { goal_id: p.id, is_test: isTest,
    inputs: { goal: { status: v(p, 'Status'), target: v(p, 'Target'), targetDate: v(p, 'Target Date'), observedValue: v(p, 'Observed Value'), observedOn: v(p, 'Observed On') }, milestones },
    notion_values: { progressPct: v(p, 'Progress %'), weightSum: v(p, 'Weight Sum'), scopeTotalHours: v(p, 'Scope Total Hours'), scopeDoneHours: v(p, 'Scope Done Hours'),
      scopeBankedHours: v(p, 'Scope Banked Hours'), scopeRemainingHours: v(p, 'Scope Remaining Hours'), scopeProgressPct: v(p, 'Scope Progress %'), actualMinutesLogged: v(p, 'Actual Minutes Logged') } };
});
const ids = snaps.map(s => s.goal_id).filter(isUuid);
const arr = "'{" + ids.join(',') + "}'::uuid[]";
const q = s => "'" + String(s).replace(/'/g, "''") + "'";
const history_sql = `WITH prev AS (
  SELECT DISTINCT ON (goal_id) goal_id, snapshot_date, taken_at, inputs FROM progress_snapshots
  WHERE user_id = ${q(C.user_id)} AND goal_id = ANY(${arr}) AND snapshot_date < ${q(C.runDate)}::date
  ORDER BY goal_id, snapshot_date DESC)
SELECT
  (SELECT coalesce(json_agg(json_build_object('goal_id', goal_id::text, 'snapshot_date', snapshot_date::text, 'taken_at', taken_at, 'inputs', inputs)), '[]'::json) FROM prev) AS prev,
  (SELECT coalesce(json_agg(json_build_object('event_id', event_id::text, 'kind', kind, 'goal_id', goal_id::text, 'milestone_id', milestone_id::text, 'after', after, 'occurred_at', occurred_at)), '[]'::json)
     FROM planning_events WHERE user_id = ${q(C.user_id)} AND goal_id = ANY(${arr})
       AND occurred_at >= coalesce((SELECT min(taken_at) FROM prev), now())) AS events,
  (SELECT coalesce(json_agg(json_build_object('goal_id', goal_id::text, 'track_hours', track_hours::float8)), '[]'::json)
     FROM goal_display WHERE user_id = ${q(C.user_id)} AND goal_id = ANY(${arr})) AS display`;
return [{ json: { ok: true, goals: snaps.length, snaps, history_sql } }];
