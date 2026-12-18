// Node: Milestone writes — Code. Creates only the plan's milestones that do not exist
// yet (Plan Ref = <plan_id>#M<n>), so a re-run after a partial failure never duplicates.
// "Has milestone writes?" (If {{ $json.skip }} false) → "Create milestones" (HTTP POST
// /v1/pages, body {{ JSON.stringify($json.body) }}, Batching 1 / 400 ms,
// On Error: Continue) → "Task writes". The false branch goes straight to "Task writes".
const S = $('Resolve schema').first().json.S;
const d = $('Decide action').first().json;
const plan = d.plan;
const outItems = plan.milestones.filter(m => !d.existingM['M' + m.seq]).map(m => {
  const P = {
    title: m.name, goal: [plan.goal_id], sequence: m.seq, weight: m.weight, dod: m.dod,
    status: 'Not Started', estHours: m.est_hours, rewardWorthy: m.reward_worthy,
    planRef: `${plan.plan_id}#M${m.seq}`,
  };
  if (m.target_date) P.targetDate = m.target_date;
  return { json: { skip: false, ref: 'M' + m.seq, body: { parent: { data_source_id: S.milestones.ds }, properties: props(S, 'milestones', P) } } };
});
return outItems.length ? outItems : [{ json: { skip: true } }];
