// Node: Pick plan row — Code. Takes the oldest Decided plan row (one per run; the next
// run takes the next). For an Accepted, intact plan it emits the state queries
// ("Has state queries?" If {{ $json.skip }} is false → "Query state" → "Get goal (apply)",
// Execute Once). Otherwise one skip item.
const S = $('Resolve schema').first().json.S;
const r = $input.first().json;
if (!r || r.object !== 'list') fail(`decided-plan query failed: ${r && (r.message || r.code)}`);
const rows = (r.results || []).filter(p => !p.in_trash && !p.archived);
if (!rows.length) return [{ json: { skip: true, pick: { action: 'none' } } }];

const row = rows[0];
const pick = {
  action: 'pending', row_id: row.id, row_url: row.url,
  decision: rd(S, 'dq', 'yourDecision', row) || null,
  reasoning: (rd(S, 'dq', 'yourReasoning', row) || '').trim(),
  plan_id: rd(S, 'dq', 'planId', row) || null,
  plan_json: rd(S, 'dq', 'planJson', row) || null,
  plan: null, problem: null, more_waiting: rows.length - 1,
};
try { pick.plan = JSON.parse(pick.plan_json); } catch (e) { pick.problem = 'Plan JSON is not readable'; }
if (pick.plan && planIdOf(pick.plan) !== pick.plan_id) {
  pick.problem = 'Plan JSON no longer matches its Plan ID (it was edited). To change a plan, choose Modified and say what to change in Your Reasoning';
  pick.plan = null;
}
if (pick.plan && pick.plan.schema !== 'lifeos.plan.v1') { pick.problem = `unknown plan schema ${pick.plan.schema}`; pick.plan = null; }

if (lc(pick.decision) !== 'accepted' || !pick.plan) return [{ json: { skip: true, pick } }];

const p = pick.plan;
return [
  { json: { skip: false, key: 'goalMilestones', ds: S.milestones.ds, body: { filter: fEq(S, 'milestones', 'goal', p.goal_id), page_size: 100 }, pick } },
  { json: { skip: false, key: 'planTasks', ds: S.tasks.ds, body: { filter: fStarts(S, 'tasks', 'planRef', p.plan_id + '#'), page_size: 100 }, pick } },
];
