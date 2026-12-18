// Node: Link writes — Code. Everything that needs ids from the earlier stages: milestone
// and task Blocked By, reused tasks, the project's Next Action, and the goal fields the
// plan listed. All PATCHes are idempotent, so a re-run is safe.
// "Has link writes?" → "Patch links" (HTTP PATCH https://api.notion.com/v1/pages/{{ $json.page_id }},
// body {{ JSON.stringify($json.body) }}, Batching 1 / 400 ms, On Error: Continue).
const S = $('Resolve schema').first().json.S;
const d = $('Decide action').first().json;
const plan = d.plan;
const first = $('Task writes').first().json;
const mIds = first.mIds || {};

const tIds = Object.assign({}, d.existingT);
plan.tasks.forEach(t => { if (t.existing_task_id) tIds['T' + t.seq] = t.existing_task_id; });
if ($('Create tasks').isExecuted) {
  const asked = $('Task writes').all().map(i => i.json);
  $('Create tasks').all().forEach((r, i) => { if (r.json && r.json.object === 'page') tIds[asked[i].ref] = r.json.id; });
}
const outItems = [];
const patch = (page_id, ref, P) => outItems.push({ json: { skip: false, ref, page_id, body: { properties: P } } });
const ids = (map, prefix, seqs) => { const out = seqs.map(s => map[prefix + s]); return out.every(Boolean) ? out : null; };

for (const m of plan.milestones) {
  if (!has(S, 'milestones', 'blockedBy')) break;   // live schema has none: order = Sequence + Target Date
  if (!m.depends_on.length || !mIds['M' + m.seq]) continue;
  const b = ids(mIds, 'M', m.depends_on);
  if (b) patch(mIds['M' + m.seq], `M${m.seq} blocked by`, props(S, 'milestones', { blockedBy: b }));
}
for (const t of plan.tasks) {
  const id = tIds['T' + t.seq];
  if (!id) continue;
  const b = ids(tIds, 'T', t.blocked_by) || [];
  if (t.existing_task_id) {
    const keep = (t.existing_blocked_by_ids || []).filter(x => !b.some(y => sameId(x, y)));
    const P = { blockedBy: [...keep, ...b], planRef: `${plan.plan_id}#T${t.seq}` };
    if (mIds.M1) P.milestone = [mIds.M1];
    if (lc(t.existing_status) === 'inbox') P.status = 'Next';
    patch(id, `T${t.seq} (existing) linked`, props(S, 'tasks', P));
  } else if (b.length) {
    patch(id, `T${t.seq} blocked by`, props(S, 'tasks', { blockedBy: b }));
  }
}
const na = tIds['T' + plan.next_action_seq];
if (plan.project && na) patch(plan.project.id, 'project Next Action', props(S, 'projects', { nextAction: [na] }));
if (plan.goal_updates.length) {
  const P = {};
  plan.goal_updates.forEach(u => { P[u.key] = u.to; });
  patch(plan.goal_id, 'goal fields', props(S, 'goals', P));
}
return outItems.length ? outItems.map(i => (i.json.mIds = mIds, i.json.tIds = tIds, i)) : [{ json: { skip: true, mIds, tIds } }];
