// Node: Decide action — Code. Both "Has state queries?" branches end here. Output
// { action: none | apply | revise | reject | invalid, ... } for the Switch.
const ctx = $('Context').first().json;
const S = $('Resolve schema').first().json.S;
const pick = $('Pick plan row').first().json.pick;
const today = localDate(new Date(), ctx.timezone);

const rowUpdate = (status, note, applied) => ({
  row_id: pick.row_id,
  patch_body: { properties: props(S, 'dq', Object.assign({ status },
    applied && has(S, 'dq', 'appliedAt') ? { appliedAt: today } : {})) },
  markdown: `\n---\n**${today} — apply workflow:** ${note}`,
});
const out = o => [{ json: Object.assign({ pick: { row_id: pick.row_id, row_url: pick.row_url, decision: pick.decision } }, o) }];

if (pick.action === 'none') return out({ action: 'none' });
if (pick.problem) return out({ action: 'invalid', row_update: rowUpdate('Awaiting You', `Not applied: ${pick.problem}.`) });

const d = lc(pick.decision);
if (d === 'rejected all') return out({ action: 'reject', row_update: rowUpdate('Applied', 'Rejected all — nothing was created.', true) });
if (d === 'modified') {
  if (!pick.reasoning) return out({ action: 'invalid', row_update: rowUpdate('Awaiting You', 'Modified needs the changes written in Your Reasoning. Add them and set Status to Decided again.') });
  return out({ action: 'revise', call: {
    user_id: ctx.user_id, goal_id: pick.plan.goal_id, mode: 'revise', feedback: pick.reasoning,
    previous_plan_json: pick.plan_json, supersedes_dq_id: pick.row_id } });
}
if (d !== 'accepted') return out({ action: 'invalid', row_update: rowUpdate('Awaiting You', d
  ? `"${pick.decision}" doesn't apply to a plan. Choose Accepted, Modified (with your changes in Your Reasoning) or Rejected all.`
  : 'Status is Decided but Your Decision is empty. Choose Accepted, Modified or Rejected all.') });

// ---- Accepted: check the world still matches the plan
const plan = pick.plan;
const asked = $('Pick plan row').all().map(i => i.json);
const got = $('Query state').all().map(i => i.json);
const res = key => {
  const r = got[asked.findIndex(a => a.key === key)];
  if (!r || r.object !== 'list') fail(`state query ${key} failed: ${r && (r.message || r.code)}`);
  if (r.has_more) fail(`state query ${key} has more than 100 rows`);
  return r.results.filter(p => !p.in_trash && !p.archived);
};
const goal = $('Get goal (apply)').first().json;
if (!goal || goal.object !== 'page' || goal.in_trash || goal.archived)
  return out({ action: 'invalid', row_update: rowUpdate('Awaiting You', 'Not applied: the goal no longer exists.') });
const gstatus = rd(S, 'goals', 'status', goal);
if (TERMINAL_GOAL.includes(lc(gstatus)))
  return out({ action: 'invalid', row_update: rowUpdate('Awaiting You', `Not applied: the goal is now ${gstatus}.`) });

const prefix = plan.plan_id + '#';
const milestones = res('goalMilestones');
const foreign = milestones.filter(m => !String(rd(S, 'milestones', 'planRef', m) || '').startsWith(prefix));
if (foreign.length)
  return out({ action: 'invalid', row_update: rowUpdate('Awaiting You',
    `Not applied: the goal now has ${foreign.length} milestone(s) that did not come from this plan. Remove them or choose Modified.`) });

const existingM = {}, existingT = {};
milestones.forEach(m => { existingM[String(rd(S, 'milestones', 'planRef', m)).slice(prefix.length)] = m.id; });
res('planTasks').forEach(t => { existingT[String(rd(S, 'tasks', 'planRef', t)).slice(prefix.length)] = t.id; });
return out({ action: 'apply', plan, existingM, existingT, retry: Object.keys(existingM).length + Object.keys(existingT).length > 0 });
