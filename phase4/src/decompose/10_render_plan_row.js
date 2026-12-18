// Node: Render plan row — Code. Builds the Decision Queue row (one Level 2 decision
// that authorises exactly what it lists) and its page body. Feeds "Create plan row"
// (HTTP POST https://api.notion.com/v1/pages, body {{ JSON.stringify($json.create_body) }})
// then "Append plan body" (same node shape as Phase 3's Append to page, content
// {{ $('Render plan row').first().json.markdown }}).
const ctx = $('Context').first().json;
const S = $('Resolve schema').first().json.S;
const plan = $input.first().json.plan;
const sch = plan.schedule;

const na = plan.tasks.find(t => t.seq === plan.next_action_seq);
const fmtH = h => (Math.round(h * 10) / 10) + ' h';

let recommendation;
if (plan.questions.length) recommendation = `Modified: answer the ${plan.questions.length === 1 ? 'question' : plan.questions.length + ' questions'} below in Your Reasoning, one line each. A revised plan replaces this row.`;
else if (sch.verdict === 'unrealistic') recommendation = `Accept. The plan does not fit the current target date, so accepting also moves it to ${sch.finish}.`;
else recommendation = 'Accept the plan.';

// Import mode (P2d): say where the plan came from. Kept out of the Plan JSON, so its hash is unchanged.
const importedFrom = plan.mode === 'import' ? (($('Context').first().json.imported || {}).label || null) : null;
const rationale = [
  importedFrom ? `Imported from ${importedFrom}: your plan from that chat, translated into Life OS milestones (changes listed under Assumptions).` : '',
  `${plan.milestones.length} milestones, about ${fmtH(sch.total_hours)} in total` +
    (sch.weekly_hours ? `; at ${sch.weekly_hours} h/wk that runs to about ${sch.finish}.` : '; weekly hours unknown, so no dates.'),
  `First step: ${na.title} (${na.est_minutes} min).`,
  plan.decisions_applied.length ? `${plan.decisions_applied.length} decision(s) in force shaped it (listed in the page).` : 'No decision in force shaped it.',
  sch.verdict === 'no_target_date' ? 'The goal has no target date yet, so the finish date above becomes it.'
    : sch.verdict === 'unknown' ? sch.recommendation
    : `Against the current target date: ${{ achievable: 'fits', tight: 'tight', unrealistic: 'does not fit' }[sch.verdict]}. ${sch.recommendation}`,
  plan.warnings.length ? `${plan.warnings.length} warning(s) in the page.` : '',
].filter(Boolean).join(' ');

const options = [
  `Accepted — creates ${plan.milestones.length} milestones and ${plan.tasks.filter(t => !t.existing_task_id).length} tasks` +
    (plan.tasks.some(t => t.existing_task_id) ? `, links ${plan.tasks.filter(t => t.existing_task_id).length} existing task(s)` : '') +
    (plan.goal_updates.length ? `, and sets ${plan.goal_updates.map(u => u.label).join(', ')} on the goal` : '') +
    `. The goal stays ${plan.goal_status}: promotion is a separate decision. Cost: none beyond the records.`,
  'Modified — write what to change in Your Reasoning. Cost: one more decomposer run (about a minute); this row is replaced.',
  'Rejected all — nothing is created. Cost: the goal stays without milestones and cannot become Active.',
].join('\n');

const competing = sch.weekly_hours
  ? `Capacity for this goal: ${sch.basis}.`
  : `Capacity unknown: ${sch.basis}.`;

const P = {
  title: `Plan — ${plan.goal_title}`,
  type: 'Plan Approval',
  status: 'Awaiting You',
  recommendation, rationale, options,
  planId: plan.plan_id,
  planJson: JSON.stringify(plan),
};
if (has(S, 'dq', 'severity') && (S.dq.options.severity || []).some(o => lc(o) === 'medium')) P.severity = 'Medium';
if (has(S, 'dq', 'detected')) P.detected = plan.created;
if (has(S, 'dq', 'competing')) P.competing = competing;
if (has(S, 'dq', 'affectedGoals')) P.affectedGoals = [plan.goal_id];   // lets the goal page and the PWA find its plan

const create_body = { parent: { data_source_id: S.dq.ds }, properties: props(S, 'dq', P) };

// ---- Page body
const L = [];
L.push(`## Plan for ${plan.goal_title}`, '',
  `Goal: ${plan.goal_url} · status ${plan.goal_status} · ${plan.primary_area}`,
  ...(importedFrom ? [`Imported from: **${importedFrom}**`] : []),
  `Outcome type: **${plan.outcome_type}**${plan.outcome_type_reason ? ' — ' + plan.outcome_type_reason : ''}`,
  `Metric: ${plan.metric.name ? `${plan.metric.name}, ${plan.metric.baseline ?? '?'} → ${plan.metric.target ?? '?'} ${plan.metric.unit || ''} (${plan.metric.source})` : 'none'}`,
  '', '### Milestones');
for (const ms of plan.milestones) {
  L.push(`${ms.seq}. **${ms.name}** — weight ${ms.weight}, ${fmtH(ms.est_hours)}` +
    (ms.target_date ? `, by ${ms.target_date}` : '') + (ms.reward_worthy ? ' ★ reward-worthy' : '') +
    (ms.depends_on.length ? ` · after M${ms.depends_on.join(', M')}` : ''));
  L.push(`   Done when: ${ms.dod}`);
  if (ms.reward_worthy) L.push(`   Why reward-worthy: ${ms.reward_reason}`);
}
L.push('', `### Milestone 1 tasks (${fmtH(plan.tasks.reduce((s, t) => s + t.est_minutes, 0) / 60)})`);
for (const t of plan.tasks) {
  L.push(`${t.seq}. ${t.seq === plan.next_action_seq ? '**NEXT ACTION** ' : ''}${t.title} — ${t.est_minutes} min, ${t.energy}` +
    (t.context.length ? `, ${t.context.join(' ')}` : '') + (t.blocked_by.length ? ` · after T${t.blocked_by.join(', T')}` : '') +
    (t.existing_task_id ? ' · uses your existing task' : ''));
  L.push(`   Done when: ${t.dod}`);
}
L.push('', '### What Accepted changes');
L.push(`- Creates the milestones above on the goal, Status Not Started, with weights, hours${sch.weekly_hours ? ', target dates' : ''} and the ★ flags`);
L.push(`- Creates the new tasks${plan.project ? ` under ${plan.project.title}` : ''} with Status Next, Created By Decomposer, linked to milestone 1`);
if (plan.tasks.some(t => t.existing_task_id)) L.push('- Links the existing task(s) marked above to milestone 1 (an Inbox task becomes Next)');
if (plan.project) L.push(`- Sets ${plan.project.title} → Next Action to T${plan.next_action_seq}` + (plan.project.next_action_ids.length ? ' (replaces the current one)' : ''));
for (const u of plan.goal_updates) L.push(`- Goal → ${u.label}: ${u.from === null ? '(empty)' : u.from} → ${u.to}`);
L.push(`- Nothing else. The goal stays ${plan.goal_status}.`);
if (plan.decisions_applied.length) {
  L.push('', '### Decisions that shaped this');
  for (const d of plan.decisions_applied) L.push(`- ${d.title}: ${d.effect}`);
}
const section = (h, arr) => { if (arr.length) { L.push('', `### ${h}`); arr.forEach(x => L.push(`- ${x}`)); } };
section('Questions for you', plan.questions);
section('Assumptions', plan.assumptions);
section('Risks', plan.risks);
section('Warnings', plan.warnings);
L.push('', '### How to answer',
  'Set Your Decision (Accepted / Modified / Rejected all), put any changes or answers in Your Reasoning, then set Status to Decided. The apply workflow picks it up within 15 minutes.',
  '', `Plan ${plan.plan_id} · ${plan.prompt_version} · ${plan.created}`);

return [{ json: { create_body, markdown: L.join('\n'), plan } }];
