// Node: Check plan row — Code. Runs after "Read plan row" (HTTP GET
// https://api.notion.com/v1/pages/{{ $('Create plan row').first().json.id }}).
// Write, read back, then confirm: a mismatch is reported, never confirmed.
const ctx = $('Context').first().json;
const S = $('Resolve schema').first().json.S;
const plan = $('Render plan row').first().json.plan;
const created = $('Create plan row').first().json;
const page = $input.first().json;

const problems = [];
if (!created || created.object !== 'page') problems.push(`create failed: ${created && (created.message || created.code)}`);
if (!page || page.object !== 'page') problems.push(`read-back failed: ${page && (page.message || page.code)}`);
else {
  if (rd(S, 'dq', 'planId', page) !== plan.plan_id) problems.push('Plan ID differs on read-back');
  const json = rd(S, 'dq', 'planJson', page);
  let back = null; try { back = JSON.parse(json); } catch (e) { problems.push('Plan JSON unreadable on read-back'); }
  if (back && planIdOf(back) !== plan.plan_id) problems.push('Plan JSON hash differs on read-back');
  if (lc(rd(S, 'dq', 'status', page)) !== 'awaiting you') problems.push('Status is not Awaiting You');
  if (lc(rd(S, 'dq', 'type', page)) !== 'plan approval') problems.push('Type is not Plan Approval');
}
const appended = $('Append plan body').first().json;
if (appended && (appended.object === 'error' || appended.status >= 400)) problems.push(`page body not written: ${appended.message || appended.code}`);

return [{ json: { result: {
  user_id: ctx.user_id, goal_id: ctx.goal_id, ok: problems.length === 0,
  outcome: problems.length ? 'failed' : 'queued',
  dq_id: created && created.id || null, url: created && created.url || null,
  plan_id: plan.plan_id, verdict: plan.schedule.verdict,
  reason: problems.length ? problems.join('; ') : `plan queued for approval (${plan.milestones.length} milestones, ${plan.tasks.length} tasks)`,
  warnings: plan.warnings,
} } }];
