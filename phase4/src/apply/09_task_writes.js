// Node: Task writes — Code. New milestone-1 tasks that do not exist yet. Reused
// existing tasks are linked in "Link writes", not created.
// "Has task writes?" → "Create tasks" (same HTTP settings as "Create milestones").
const S = $('Resolve schema').first().json.S;
const d = $('Decide action').first().json;
const plan = d.plan;

// Milestone ids: existing + created in this run
const mIds = Object.assign({}, d.existingM);
if ($('Create milestones').isExecuted) {
  const asked = $('Milestone writes').all().map(i => i.json);
  $('Create milestones').all().forEach((r, i) => { if (r.json && r.json.object === 'page') mIds[asked[i].ref] = r.json.id; });
}
if (!mIds.M1) return [{ json: { skip: true, mIds, note: 'milestone 1 missing: no tasks created' } }];

const outItems = plan.tasks.filter(t => !t.existing_task_id && !d.existingT['T' + t.seq]).map(t => {
  const P = {
    title: t.title, milestone: [mIds.M1], area: [plan.primary_area_id], status: 'Next', dod: t.dod,
    estMinutes: t.est_minutes, energy: t.energy, createdBy: 'Decomposer', planRef: `${plan.plan_id}#T${t.seq}`,
  };
  if (plan.project) P.project = [plan.project.id];
  if (has(S, 'tasks', 'context') && t.context.length) P.context = t.context;
  return { json: { skip: false, ref: 'T' + t.seq, mIds, body: { parent: { data_source_id: S.tasks.ds }, properties: props(S, 'tasks', P) } } };
});
return outItems.length ? outItems : [{ json: { skip: true, mIds } }];
