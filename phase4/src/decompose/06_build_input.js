// Node: Build decomposer input — Code. Assembles everything the decomposer sees and
// runs the pre-checks. Output: { skip, input, result }. "Skip?" (If {{ $json.skip }})
// true → Result.
const ctx = $('Context').first().json;
const S = $('Resolve schema').first().json.S;
const schemaNotes = $('Resolve schema').first().json.schemaNotes || [];
const goal = $('Get goal').first().json;
const asked = $('Build queries').all().map(i => i.json);
const got = $('Query data sources').all().map(i => i.json);
const warnings = [];

function rows(key) {
  const i = asked.findIndex(a => a.key === key);
  const r = got[i];
  if (!r || r.object !== 'list') fail(`query ${key} failed: ${r && (r.message || r.code)}`);
  if (r.has_more) fail(`query ${key} returned more than 100 rows; add pagination before relying on it`);
  return r.results.filter(p => !p.in_trash && !p.archived);
}
let taskRows = [];
if ($('Query tasks').isExecuted) {
  const r = $('Query tasks').first().json;
  if (!r || r.object !== 'list') fail(`query tasks failed: ${r && (r.message || r.code)}`);
  if (r.has_more) fail('query tasks returned more than 100 rows; add pagination');
  taskRows = r.results.filter(p => !p.in_trash && !p.archived);
}

const today = localDate(new Date(), ctx.timezone);
const result = (outcome, reason, extra = {}) => Object.assign({
  user_id: ctx.user_id, goal_id: ctx.goal_id, ok: outcome !== 'failed', outcome,
  dq_id: null, url: null, plan_id: null, verdict: null, reason, warnings,
}, extra);

// ---- Areas
const areas = rows('areas').map(p => ({ id: p.id, name: rd(S, 'areas', 'title', p), targetPct: rd(S, 'areas', 'targetPct', p) }));
if (areas.length !== 12) fail(`expected 12 Areas, found ${areas.length}`);
const areaName = id => (areas.find(a => sameId(a.id, id)) || {}).name || null;

// ---- Goal
const g = {
  id: goal.id, url: goal.url,
  title: rd(S, 'goals', 'title', goal),
  status: rd(S, 'goals', 'status', goal),
  primary_area_id: (rd(S, 'goals', 'area', goal) || [])[0],
  secondary_area_ids: rd(S, 'goals', 'secondaryAreas', goal) || [],
  outcome_type: rd(S, 'goals', 'outcomeType', goal) || null,
  metric: rd(S, 'goals', 'metric', goal) || null,
  baseline: rd(S, 'goals', 'baseline', goal),
  target: rd(S, 'goals', 'target', goal),
  unit: rd(S, 'goals', 'unit', goal) || null,
  start_date: dateOnly(rd(S, 'goals', 'startDate', goal) || null),
  target_date: dateOnly(rd(S, 'goals', 'targetDate', goal)),
  why: rd(S, 'goals', 'why', goal) || null,
  priority: rd(S, 'goals', 'priority', goal) || null,
  time_horizon: rd(S, 'goals', 'timeHorizon', goal) || null,
};
g.primary_area = areaName(g.primary_area_id);
g.secondary_areas = g.secondary_area_ids.map(areaName).filter(Boolean);
if (g.baseline === undefined) g.baseline = null;
if (g.target === undefined) g.target = null;

if (TERMINAL_GOAL.includes(lc(g.status))) {
  return [{ json: { skip: true, result: result('skipped', `goal is ${g.status}`) } }];
}

// ---- Existing milestones
const milestones = rows('milestones');
if (milestones.length > 0) {
  return [{ json: { skip: true, result: result('skipped',
    `goal already has ${milestones.length} milestone(s); initial and revise plans need none (next-milestone mode is 4D)`) } }];
}

// ---- An open plan for this goal already waiting?
const openPlans = rows('dqOpen').filter(p => !sameId(p.id, ctx.supersedes_dq_id)).filter(p => {
  try { return sameId(JSON.parse(rd(S, 'dq', 'planJson', p) || '{}').goal_id, g.id); }
  catch (e) { warnings.push(`unreadable Plan JSON on ${p.url}`); return false; }
});
if (openPlans.length > 0) {
  return [{ json: { skip: true, result: result('skipped', `a plan for this goal is already open: ${openPlans[0].url}`,
    { dq_id: openPlans[0].id, url: openPlans[0].url }) } }];
}

// ---- Projects and open tasks
const projects = rows('projects').map(p => ({
  id: p.id, url: p.url, title: rd(S, 'projects', 'title', p), status: rd(S, 'projects', 'status', p),
  next_action_ids: rd(S, 'projects', 'nextAction', p) || [],
})).filter(p => !TERMINAL_PROJECT.includes(lc(p.status)));
const tasks = taskRows.slice(0, ctx.limits.tasks).map(p => ({
  id: p.id, title: rd(S, 'tasks', 'title', p), status: rd(S, 'tasks', 'status', p),
  project_ids: rd(S, 'tasks', 'project', p) || [], milestone_ids: rd(S, 'tasks', 'milestone', p) || [],
  est_minutes: rd(S, 'tasks', 'estMinutes', p), blocked_by_ids: rd(S, 'tasks', 'blockedBy', p) || [],
  dod: rd(S, 'tasks', 'dod', p) || null,
}));
if (taskRows.length > ctx.limits.tasks) warnings.push(`only the first ${ctx.limits.tasks} open tasks were shown to the decomposer`);

// ---- Decisions in force that touch this goal (area overlap or wording overlap). No age
// limit: a decision in force shapes the plan however old it is.
const goalAreaIds = [g.primary_area_id, ...g.secondary_area_ids];
const STOP = new Set(['with', 'from', 'that', 'this', 'into', 'well', 'enough', 'running', 'build', 'get', 'make']);
const words = s => lc(s).split(/[^a-z0-9]+/).filter(w => w.length >= 4 && !STOP.has(w));
const keywords = new Set([...words(g.title), ...projects.flatMap(p => words(p.title))]);
const phrases = [g.title, ...projects.map(p => p.title)].map(lc).filter(Boolean);
const decisions = rows('decisions').map(p => ({
  id: p.id, title: rd(S, 'decisions', 'title', p), status: rd(S, 'decisions', 'status', p),
  date: dateOnly(rd(S, 'decisions', 'date', p) || null),
  area_ids: rd(S, 'decisions', 'area', p) || [],
  reason: rd(S, 'decisions', 'reason', p) || null, chosen: rd(S, 'decisions', 'chosen', p) || null,
  alternatives: rd(S, 'decisions', 'alternatives', p) || null,
  related_goal_ids: rd(S, 'decisions', 'relatedGoal', p) || [],
  related_project_ids: rd(S, 'decisions', 'relatedProject', p) || [],
})).map(d => {
  const text = lc([d.title, d.reason, d.chosen].join(' '));
  const areaHit = d.area_ids.some(a => goalAreaIds.some(b => sameId(a, b)));
  const phraseHit = phrases.some(ph => text.includes(ph));
  const kwHits = [...keywords].filter(k => text.includes(k)).length;
  // A decision linked to this goal or one of its projects is the strongest signal.
  const linked = d.related_goal_ids.some(x => sameId(x, g.id)) ||
    d.related_project_ids.some(x => projects.some(pr => sameId(pr.id, x)));
  return Object.assign(d, { areas: d.area_ids.map(areaName).filter(Boolean),
    relevance: linked ? 4 : phraseHit ? 3 : kwHits >= 2 ? 2 : areaHit ? 1 : 0 });
}).filter(d => d.relevance > 0)
  .sort((a, b) => (b.relevance - a.relevance) || String(b.date || '').localeCompare(String(a.date || '')));
if (decisions.length > ctx.limits.decisions) warnings.push(`${decisions.length - ctx.limits.decisions} lower-relevance decisions not shown to the decomposer`);
const shownDecisions = decisions.slice(0, ctx.limits.decisions).map(d => {
  delete d.area_ids; delete d.related_goal_ids; delete d.related_project_ids; return d; });

// ---- Capacity → weekly hours for this goal (arithmetic in code, never the model)
const num = (p, k) => { const v = rd(S, 'capacity', k, p); return typeof v === 'number' ? v : null; };
const profiles = rows('capacity').map(p => {
  // Phase 1 formula, recomputed in code: (deep + shallow weekday) × 5 + (deep + shallow weekend day) × 2
  const parts = ['deepWeekday', 'shallowWeekday', 'deepWeekend', 'shallowWeekend'].map(k => num(p, k));
  const recomputed = parts.every(x => x !== null) ? (parts[0] + parts[1]) * 5 + (parts[2] + parts[3]) * 2 : null;
  return { title: rd(S, 'capacity', 'title', p), allocatable: num(p, 'allocatable'), recomputed,
    planning: num(p, 'planningTarget'), from: dateOnly(rd(S, 'capacity', 'effectiveFrom', p) || null) };
}).sort((a, b) => String(b.from || '').localeCompare(String(a.from || '')));
if (profiles.length > 1) warnings.push(`${profiles.length} Active capacity profiles; using "${profiles[0].title}"`);
const prof = profiles[0] || null;
let allocatable = null, allocSource = prof ? `profile "${prof.title}"` : 'no Active profile';
if (prof && prof.allocatable !== null) allocatable = prof.allocatable;
else if (prof && prof.recomputed !== null) { allocatable = prof.recomputed; allocSource += ', recomputed from its daily hours'; }
if (allocatable === null && ctx.capacityFallback.allocatableHrsWk !== null) {
  allocatable = ctx.capacityFallback.allocatableHrsWk; allocSource = 'Context fallback';
}
const planning = prof && typeof prof.planning === 'number' ? prof.planning / 100 : ctx.capacityFallback.planningTarget;
const area = areas.find(a => sameId(a.id, g.primary_area_id));
const pct = area && typeof area.targetPct === 'number' ? area.targetPct : null;
const otherActive = rows('goalsSameArea').filter(p => !sameId(p.id, g.id)).length;
let weekly = null;
if (allocatable !== null && pct !== null) weekly = Math.round((allocatable * pct / 100 * planning / (1 + otherActive)) * 10) / 10;
const capacity = {
  weekly_hours_for_goal: weekly,
  basis: weekly === null
    ? `unknown: allocatable hours ${allocatable === null ? 'not readable' : allocatable} (${allocSource}), ${g.primary_area} target ${pct === null ? 'not set' : pct + '%'}`
    : `${allocatable} allocatable h/wk (${allocSource}) × ${g.primary_area} ${pct}% × planning target ${Math.round(planning * 100)}%` +
      (otherActive ? ` ÷ ${1 + otherActive} Active goals in ${g.primary_area}` : '') + ` = ${weekly} h/wk`,
  other_active_goals_in_area: otherActive,
};
if (weekly === null) warnings.push('weekly hours unknown: dates and feasibility will not be proposed');
// Schema notes are worth showing, except the expected one: Allocatable Hrs/Wk is a formula
// and was recomputed.
schemaNotes.filter(n => !(n.startsWith('capacity.') && allocSource.includes('recomputed'))).forEach(n => warnings.push(n));

// ---- Revise mode: previous plan, summarised
let previous = null;
if (ctx.mode === 'revise') {
  try { previous = JSON.parse(ctx.previous_plan_json); } catch (e) { fail('previous_plan_json is not valid JSON'); }
}

return [{ json: { skip: false, input: {
  mode: ctx.mode, today, goal: g, projects, tasks, decisions: shownDecisions, capacity,
  previous, feedback: ctx.feedback, supersedes_dq_id: ctx.supersedes_dq_id, warnings,
} } }];
