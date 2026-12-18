// import_chat · Plans. A goal that came with a plan gets it translated by the planner (import mode) into a Plan
// Approval row. The planner's own checks skip a goal that already has milestones or a plan waiting.
const all = allResults();
const calls = [];
for (const r of all) {
  if (r.res.db !== 'goals' || !r.res.target_id || !['created', 'matched', 'updated', 'queued'].includes(r.res.outcome)) continue;
  const g = JOB.goals.find(x => x.key === r.key);
  if (!g || !g.plan) continue;
  calls.push({ key: r.key, user_id: IN.user_id, goal_id: r.res.target_id, mode: 'import', imported: g.plan });
}
return calls.length ? calls.map(c => ({ json: c })) : [{ json: { skip: true } }];
