// Node: Verify page ids — Code. The goal, and the project if the plan has one.
const plan = $('Decide action').first().json.plan;
const out = [{ json: { key: 'goal', page_id: plan.goal_id } }];
if (plan.project) out.push({ json: { key: 'project', page_id: plan.project.id } });
return out;
