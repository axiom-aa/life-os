// Node: Verify & report — Code. Write, read back, then confirm. Applied only when every
// record reads back as planned; otherwise the row goes back to Awaiting You with the
// list of problems (a re-run reuses whatever was created).
const ctx = $('Context').first().json;
const S = $('Resolve schema').first().json.S;
const d = $('Decide action').first().json;
const plan = d.plan;
const today = localDate(new Date(), ctx.timezone);
const problems = [];

// Write errors reported by the HTTP nodes (On Error: Continue)
for (const [writes, http] of [['Milestone writes', 'Create milestones'], ['Task writes', 'Create tasks'], ['Link writes', 'Patch links']]) {
  if (!$(http).isExecuted) continue;
  const asked = $(writes).all().map(i => i.json);
  $(http).all().forEach((r, i) => { if (!r.json || r.json.object !== 'page')
    problems.push(`${asked[i] && asked[i].ref}: write failed (${r.json && (r.json.message || (r.json.error && (r.json.error.message || r.json.error)) || r.json.code)})`); });
}

const vAsked = $('Verify reads').all().map(i => i.json);
const vGot = $('Query verify').all().map(i => i.json);
const list = key => { const r = vGot[vAsked.findIndex(a => a.key === key)]; if (!r || r.object !== 'list') { problems.push(`could not re-read ${key}`); return []; } return r.results.filter(p => !p.in_trash && !p.archived); };
const pAsked = $('Verify page ids').all().map(i => i.json);
const pGot = $('Get pages (verify)').all().map(i => i.json);
const pageOf = key => pGot[pAsked.findIndex(a => a.key === key)];

const prefix = plan.plan_id + '#';
const byRef = (db, rows) => { const o = {}; rows.forEach(p => { o[String(rd(S, db, 'planRef', p)).slice(prefix.length)] = p; }); return o; };
const M = byRef('milestones', list('milestones'));
const T = byRef('tasks', list('tasks'));
const eq = (a, b) => (a === null || a === undefined ? null : a) === (b === null || b === undefined ? null : b);

for (const m of plan.milestones) {
  const p = M['M' + m.seq];
  if (!p) { problems.push(`M${m.seq} not found`); continue; }
  const chk = [['title', m.name], ['sequence', m.seq], ['weight', m.weight], ['dod', m.dod], ['estHours', m.est_hours], ['rewardWorthy', m.reward_worthy]];
  chk.forEach(([k, v]) => { if (!eq(rd(S, 'milestones', k, p), v)) problems.push(`M${m.seq} ${k} reads back as ${JSON.stringify(rd(S, 'milestones', k, p))}`); });
  if (m.target_date && dateOnly(rd(S, 'milestones', 'targetDate', p)) !== m.target_date) problems.push(`M${m.seq} target date differs`);
  if (!(rd(S, 'milestones', 'goal', p) || []).some(id => sameId(id, plan.goal_id))) problems.push(`M${m.seq} not linked to the goal`);
  if (has(S, 'milestones', 'blockedBy') && (rd(S, 'milestones', 'blockedBy', p) || []).length !== m.depends_on.length) problems.push(`M${m.seq} Blocked By has ${(rd(S, 'milestones', 'blockedBy', p) || []).length} links, expected ${m.depends_on.length}`);
}
const m1 = M.M1 && M.M1.id;
for (const t of plan.tasks) {
  const p = T['T' + t.seq];
  if (!p) { problems.push(`T${t.seq} not found${t.existing_task_id ? ' (existing task not linked)' : ''}`); continue; }
  if (!t.existing_task_id) {
    [['title', t.title], ['estMinutes', t.est_minutes], ['energy', t.energy], ['status', 'Next'], ['createdBy', 'Decomposer']]
      .forEach(([k, v]) => { if (!eq(rd(S, 'tasks', k, p), v)) problems.push(`T${t.seq} ${k} reads back as ${JSON.stringify(rd(S, 'tasks', k, p))}`); });
    if (plan.project && !(rd(S, 'tasks', 'project', p) || []).some(id => sameId(id, plan.project.id))) problems.push(`T${t.seq} not linked to the project`);
  }
  if (m1 && !(rd(S, 'tasks', 'milestone', p) || []).some(id => sameId(id, m1))) problems.push(`T${t.seq} not linked to milestone 1`);
  const blockers = (rd(S, 'tasks', 'blockedBy', p) || []);
  for (const s of t.blocked_by) { const b = T['T' + s]; if (!b || !blockers.some(id => sameId(id, b.id))) problems.push(`T${t.seq} is missing blocker T${s}`); }
}
const goal = pageOf('goal');
if (!goal || goal.object !== 'page') problems.push('could not re-read the goal');
else for (const u of plan.goal_updates) {
  const v = rd(S, 'goals', u.key, goal);
  const ok = u.key === 'targetDate' ? dateOnly(v) === u.to : eq(v, u.to);
  if (!ok) problems.push(`goal ${u.label} reads back as ${JSON.stringify(v)}`);
}
if (plan.project) {
  const proj = pageOf('project');
  const na = T['T' + plan.next_action_seq];
  if (!proj || proj.object !== 'page') problems.push('could not re-read the project');
  else if (!na || !(rd(S, 'projects', 'nextAction', proj) || []).some(id => sameId(id, na.id))) problems.push('project Next Action is not the planned next action');
}

const ok = problems.length === 0;
const created = Object.keys(M).length, tasks = Object.keys(T).length;
const note = ok
  ? `Applied ✓ ${created} milestones and ${tasks} tasks read back as planned` +
    (plan.goal_updates.length ? `; goal ${plan.goal_updates.map(u => u.label).join(', ')} set` : '') +
    (plan.project ? `; Next Action set on ${plan.project.title}` : '') + `. The goal is still ${plan.goal_status}.`
  : `Apply incomplete. Problems:\n- ${problems.join('\n- ')}\n\nSet Status to Decided to retry: records already created are reused, not duplicated.`;
return [{ json: { ok, problems, row_update: {
  row_id: d.pick.row_id,
  patch_body: { properties: props(S, 'dq', Object.assign({ status: ok ? 'Applied' : 'Awaiting You' },
    ok && has(S, 'dq', 'appliedAt') ? { appliedAt: today } : {})) },
  markdown: `\n---\n**${today} — apply workflow:** ${note}`,
} } }];
