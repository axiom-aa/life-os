// Node: Validate plan — Code. Used twice, as "Validate plan" and "Validate plan (retry)",
// with identical code. Nothing unvalidated passes. Errors → retry once with the errors
// appended; warnings are kept on the plan and shown on the Decision Queue row.
// Dates, hours and the feasibility verdict are computed here, never by the model.
const ctx = $('Context').first().json;
const inp = $('Build decomposer input').first().json.input;
const contexts = $('Build decomposer request').first().json.contexts;
const attempt = $('Build retry request').isExecuted ? 2 : 1;
const resp = $input.first().json;

const errors = [];
const warnings = [...inp.warnings];
const out = (o) => [{ json: o }];
const failed = (why, raw) => out({ ok: false, attempt, errors: why, raw_text: raw || null,
  result: { user_id: ctx.user_id, goal_id: ctx.goal_id, ok: false, outcome: 'failed', dq_id: null, url: null,
    plan_id: null, verdict: null, reason: `decomposer output invalid after attempt ${attempt}: ${why.join('; ')}`, warnings } });

// ---- Parse the API response
if (resp.type === 'error' || resp.error) return failed([`API error: ${JSON.stringify(resp.error || resp).slice(0, 300)}`]);
if (resp.stop_reason === 'max_tokens') return failed(['stop_reason max_tokens: raise Context.model.maxTokens']);
if (resp.stop_reason !== 'end_turn') return failed([`stop_reason ${resp.stop_reason}`]);
const textBlocks = (resp.content || []).filter(b => b.type === 'text');
if (!textBlocks.length) return failed(['no text block in response']);
const raw = textBlocks[textBlocks.length - 1].text;
let m;
try { m = JSON.parse(raw); } catch (e) { return failed([`not JSON: ${e.message}`], raw); }

const VAGUE = ['research options', 'look into', 'explore', 'think about', 'figure out', 'work on', 'continue', 'make progress', 'progressing'];
const vague = s => VAGUE.find(v => lc(s).includes(v));
const intIn = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;

// ---- Milestones
const ms = [...(m.milestones || [])].sort((a, b) => a.sequence - b.sequence);
if (ms.length < 3 || ms.length > 7) errors.push(`${ms.length} milestones; need 3–7`);
ms.forEach((x, i) => {
  const tag = `M${x.sequence}`;
  if (x.sequence !== i + 1) errors.push(`milestone sequences must be 1..${ms.length} with no gaps`);
  if (!intIn(x.weight, 5, 100)) errors.push(`${tag} weight ${x.weight}: integer 5–100`);
  if (!(typeof x.estimated_hours === 'number' && x.estimated_hours > 0 && x.estimated_hours <= 400)) errors.push(`${tag} estimated_hours ${x.estimated_hours}: must be >0 and ≤400`);
  if (!x.name || !x.name.trim()) errors.push(`${tag} has no name`);
  if (!x.definition_of_done || x.definition_of_done.trim().length < 30) errors.push(`${tag} definition_of_done is too short to be observable`);
  const v = vague(x.definition_of_done); if (v) errors.push(`${tag} definition_of_done uses "${v}"`);
  (x.depends_on || []).forEach(d => { if (!(Number.isInteger(d) && d >= 1 && d < x.sequence)) errors.push(`${tag} depends_on ${d}: earlier milestones only`); });
  if (x.reward_worthy && !(x.reward_reason || '').trim()) errors.push(`${tag} is reward-worthy with no reason`);
});
const wsum = ms.reduce((s, x) => s + (x.weight || 0), 0);
if (wsum !== 100) errors.push(`weights sum to ${wsum}, not 100`);
if (ms.filter(x => x.reward_worthy).length > 2) errors.push('more than 2 reward-worthy milestones');

// ---- Tasks for milestone 1
const ts = [...(m.milestone_1_tasks || [])].sort((a, b) => a.sequence - b.sequence);
if (ts.length < 3 || ts.length > 8) errors.push(`${ts.length} milestone-1 tasks; need 3–8`);
const reusedIds = new Set();
ts.forEach((t, i) => {
  const tag = `T${t.sequence}`;
  if (t.sequence !== i + 1) errors.push(`task sequences must be 1..${ts.length} with no gaps`);
  if (!intIn(t.estimated_minutes, 15, 90)) errors.push(`${tag} estimated_minutes ${t.estimated_minutes}: integer 15–90`);
  if (!t.title || t.title.trim().length < 8) errors.push(`${tag} title too short`);
  const v = vague(t.title) || vague(t.definition_of_done); if (v) errors.push(`${tag} uses "${v}"`);
  if (!t.definition_of_done || t.definition_of_done.trim().length < 15) errors.push(`${tag} has no checkable done-state`);
  (t.blocked_by || []).forEach(d => { if (!(Number.isInteger(d) && d >= 1 && d < t.sequence)) errors.push(`${tag} blocked_by ${d}: earlier tasks only`); });
  t.energy = mapEnum(t.energy, ['Deep', 'Shallow', 'Admin']);
  if (!t.energy) errors.push(`${tag} energy not Deep/Shallow/Admin`);
  t.context = (t.context || []).map(c => mapEnum(c, contexts)).filter(Boolean);
  if (t.reuses_existing_task) {
    const hit = inp.tasks.find(x => sameId(x.id, t.existing_task_id));
    if (!hit) { warnings.push(`${tag} claimed to reuse unknown task "${t.existing_task_id}"; it will be created new`); t.reuses_existing_task = false; t.existing_task_id = ''; }
    else if (reusedIds.has(normId(hit.id))) errors.push(`${tag} reuses a task already reused by another step`);
    else { reusedIds.add(normId(hit.id)); t._existing = hit; }
  }
});
const na = ts.find(t => t.sequence === m.next_action_sequence);
if (!na) errors.push(`next_action_sequence ${m.next_action_sequence} is not a task`);
else if ((na.blocked_by || []).length) errors.push(`next action T${na.sequence} is blocked`);

if (errors.length) return failed(errors, raw);

// ---- Grounding: decision ids must be ones we supplied
const knownDecision = id => inp.decisions.find(d => sameId(d.id, id));
const decisionsApplied = (m.decisions_applied || []).filter(d => {
  if (knownDecision(d.decision_id)) return true;
  warnings.push(`dropped citation of unknown decision "${d.decision_id}"`); return false;
}).map(d => ({ id: knownDecision(d.decision_id).id, title: knownDecision(d.decision_id).title, effect: d.effect }));
ms.forEach(x => { x.decision_ids = (x.decision_ids || []).filter(knownDecision).map(id => knownDecision(id).id); });

// ---- Hours, dates, feasibility (code, not model)
const g = inp.goal;
const weekly = inp.capacity.weekly_hours_for_goal;
const start = addDays(inp.today, 1);
const total = Math.round(ms.reduce((s, x) => s + x.estimated_hours, 0) * 10) / 10;
let cum = 0;
const milestones = ms.map(x => {
  cum += x.estimated_hours;
  return { seq: x.sequence, name: x.name.trim(), dod: x.definition_of_done.trim(), weight: x.weight,
    est_hours: x.estimated_hours, depends_on: x.depends_on || [], reward_worthy: x.reward_worthy === true,
    reward_reason: x.reward_worthy ? x.reward_reason.trim() : '', decision_ids: x.decision_ids,
    target_date: weekly ? addDays(start, Math.ceil(cum / weekly * 7)) : null };
});
const finish = weekly ? milestones[milestones.length - 1].target_date : null;
let verdict, recommendation;
if (!weekly) { verdict = 'unknown'; recommendation = 'Weekly hours unknown, so no dates are proposed. Set Allocatable Hrs/Wk (or Context.capacityFallback) and re-run, or accept without dates.'; }
else if (!g.target_date) { verdict = 'no_target_date'; recommendation = `No target date set. At ${weekly} h/wk the plan finishes about ${finish}; that becomes the target date.`; }
else {
  const avail = daysBetween(start, g.target_date);
  const need = total / weekly * 7;
  const ratio = avail > 0 ? need / avail : Infinity;
  verdict = ratio <= 0.85 ? 'achievable' : ratio <= 1 ? 'tight' : 'unrealistic';
  recommendation = verdict === 'unrealistic'
    ? `Needs about ${Math.ceil(need / 7)} weeks at ${weekly} h/wk; the target date ${g.target_date} allows ${Math.max(0, Math.floor(avail / 7))}. Move the target date to ${finish}, or reply Modified with scope to cut.`
    : `Fits before ${g.target_date} (${Math.round(ratio * 100)}% of the available time).`;
}
const m1Hours = milestones[0].est_hours;
const taskHours = ts.reduce((s, t) => s + t.estimated_minutes, 0) / 60;
if (taskHours < m1Hours * 0.5 || taskHours > m1Hours * 1.5)
  warnings.push(`milestone 1 is ${m1Hours} h but its tasks total ${Math.round(taskHours * 10) / 10} h`);

// ---- Project the tasks go under
const projs = inp.projects;
let project = null;
if (projs.length === 1) project = projs[0];
else if (projs.length > 1) {
  // The project already holding most of the tasks this plan reuses, so new tasks join their siblings and the
  // Next Action lands on the project that holds it. Ties and no reuse: the Active project, then the first listed.
  const held = p => ts.filter(t => t.reuses_existing_task && t._existing && (t._existing.project_ids || []).some(x => normId(x) === normId(p.id))).length;
  const ranked = projs.map((p, i) => ({ p, i, n: held(p), active: lc(p.status) === 'active' }))
    .sort((a, b) => b.n - a.n || Number(b.active) - Number(a.active) || a.i - b.i);
  const top = ranked[0];
  project = top.p;
  const why = top.n > 0 ? `it already holds ${top.n} of the tasks this plan reuses`
    : top.active ? 'it is the Active one' : 'none is Active or holds a reused task, so the first listed';
  warnings.push(`goal has ${projs.length} open projects; tasks go under "${project.title}" (${why}). Move them in Notion after accepting if another fits better`);
}
else warnings.push('goal has no open project: tasks get no Project and no Next Action is set');

const tasks = ts.map(t => ({
  seq: t.sequence, title: t.title.trim(), dod: t.definition_of_done.trim(), est_minutes: t.estimated_minutes,
  energy: t.energy, context: t.context, blocked_by: t.blocked_by || [],
  existing_task_id: t.reuses_existing_task ? t._existing.id : null,
  existing_status: t.reuses_existing_task ? t._existing.status : null,
  existing_blocked_by_ids: t.reuses_existing_task ? t._existing.blocked_by_ids : [],
}));

// ---- Goal field updates: fill empties only; never overwrite a value the user set,
// except the target date when the plan cannot fit it (shown as a change).
const updates = [];
const otype = mapEnum(m.outcome_type, ['Milestone', 'Creation', 'Practice', 'Competitive', 'Ongoing']);
if (g.outcome_type && lc(g.outcome_type) !== lc(otype)) warnings.push(`decomposer suggested Outcome Type ${otype}; keeping ${g.outcome_type}`);
if (!g.outcome_type && otype) updates.push({ key: 'outcomeType', label: 'Outcome Type', from: null, to: otype });
let metric = { name: g.metric, unit: g.unit, baseline: g.baseline, target: g.target, source: 'goal' };
if (!g.metric) {
  const mm = m.metric || {};
  if ((mm.name || '').trim()) {
    metric = { name: mm.name.trim(), unit: (mm.unit || '').trim() || null,
      baseline: mm.baseline_known ? mm.baseline : null, target: mm.target_known ? mm.target : null, source: 'decomposer' };
  } else if (['Milestone', 'Creation'].includes(g.outcome_type || otype)) {
    metric = { name: 'Weighted milestone progress', unit: '%', baseline: 0, target: 100, source: 'default for ' + (g.outcome_type || otype) };
  } else {
    metric = { name: null, unit: null, baseline: null, target: null, source: 'none' };
    warnings.push('no metric proposed: the admission rule for Active needs one');
  }
  if (metric.name) updates.push({ key: 'metric', label: 'Metric', from: null, to: metric.name });
  if (metric.unit && !g.unit) updates.push({ key: 'unit', label: 'Unit', from: null, to: metric.unit });
  if (metric.baseline !== null && g.baseline === null) updates.push({ key: 'baseline', label: 'Baseline', from: null, to: metric.baseline });
  if (metric.target !== null && g.target === null) updates.push({ key: 'target', label: 'Target', from: null, to: metric.target });
}
if (finish && (!g.target_date || verdict === 'unrealistic'))
  updates.push({ key: 'targetDate', label: 'Target Date', from: g.target_date, to: finish });

const plan = {
  schema: 'lifeos.plan.v1', prompt_version: $('Build decomposer request').first().json.prompt_version,
  user_id: ctx.user_id, mode: inp.mode, created: inp.today,
  goal_id: g.id, goal_title: g.title, goal_url: g.url, goal_status: g.status,
  primary_area_id: g.primary_area_id, primary_area: g.primary_area,
  outcome_type: g.outcome_type || otype, outcome_type_reason: m.outcome_type_reason || '',
  metric, metric_reason: (m.metric && m.metric.reason) || '',
  project: project ? { id: project.id, title: project.title, url: project.url, next_action_ids: project.next_action_ids } : null,
  milestones, tasks, next_action_seq: m.next_action_sequence,
  goal_updates: updates,
  schedule: { weekly_hours: weekly, basis: inp.capacity.basis, start, total_hours: total,
    finish, existing_target_date: g.target_date, verdict, recommendation },
  decisions_applied: decisionsApplied,
  assumptions: m.assumptions || [], risks: m.risks || [], questions: (m.questions || []).slice(0, 3),
  supersedes_dq_id: inp.supersedes_dq_id || null,
  warnings,
};
plan.plan_id = planIdOf(plan);
return out({ ok: true, attempt, plan });
