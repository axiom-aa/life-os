// Node: Build candidates (05_daily_briefing) — Code, Run Once for All Items.
// Notion reads → capacity, live work, priority scores (all arithmetic here, never in the model),
// the candidate pool, the facts the briefing shows, and the Chief of Staff request.
const ctx = $('Context').first().json;
const today = ctx.today;
const warnings = [];
const warn = (code, message) => { if (!warnings.some(w => w.code === code && w.message === message)) warnings.push({ code, message }); };

// ---- Collect pages. Every query must have answered, to its last page (never a partial briefing).
const reads = $('Build reads').all().map(i => i.json);
const resp = $('Query Notion').all();
const byInput = new Map();
resp.forEach((it, n) => {
  const j = it.json || {};
  if (j.object === 'error' || j.error || !Array.isArray(j.results)) fail(`a Notion query failed: ${String(j.code || j.message || (j.error && j.error.message) || 'no results').slice(0, 200)}`);
  const idx = it.pairedItem && typeof it.pairedItem.item === 'number' ? it.pairedItem.item : null;
  const k = idx === null ? `unpaired-${n}` : idx;
  if (!byInput.has(k)) byInput.set(k, []);
  byInput.get(k).push(j);
});
const paired = [...byInput.keys()].filter(k => typeof k === 'number');
if (paired.length && paired.length < reads.length) fail(`only ${paired.length} of ${reads.length} Notion queries answered`);
for (const [k, list] of byInput) if (list[list.length - 1].has_more === true) fail(`query ${typeof k === 'number' ? reads[k].key : k} stopped before its last page (pagination)`);

const DSKEY = Object.fromEntries(Object.entries(ctx.dataSources).map(([k, id]) => [normId(id), k]));
const by = {}; Object.keys(ctx.dataSources).forEach(k => { by[k] = new Map(); });
for (const list of byInput.values()) for (const j of list) for (const page of j.results) {
  if (page.in_trash || page.archived) continue;
  const ds = page.parent && DSKEY[normId(page.parent.data_source_id)];
  if (ds) by[ds].set(normId(page.id), page);
}
const pageOf = (ds, id) => by[ds].get(normId(id)) || null;

// Properties this node depends on. A rename must fail loudly, not read as empty.
const NEED = {
  tasks: ['Status', 'Project', 'Milestone', 'Area', 'Est. Minutes', 'Energy', 'Due Date', 'Scheduled For', 'Blocked By', 'Defer Count', 'Created By', 'Effective Sensitivity', 'Fixed Commitment', 'Actual Minutes', 'Plan Ref'],
  goals: ['Status', 'Priority', 'Health', 'Variance pp', 'Hours To Recover', 'Target Date', 'Effective Sensitivity', 'Area'],
  projects: ['Status', 'Goal', 'Next Action', 'Effective Sensitivity'],
  milestones: ['Goal', 'Target Date', 'Status'],
  capacity: ['Deep Hrs — Weekday', 'Shallow Hrs — Weekday', 'Deep Hrs — Weekend Day', 'Shallow Hrs — Weekend Day', 'Planning Capacity Target %', 'Effective From'],
  commitments: ['Due Date', 'Type', 'Related Project', 'Effective Sensitivity', 'To Whom'],
  dq: ['Severity'],
  rewardPlans: ['Goal', 'Project', 'Milestone', 'Task', 'Effective Sensitivity'],
};
for (const [ds, names] of Object.entries(NEED)) {
  const first = by[ds].values().next().value;
  if (!first) continue;
  const missing = names.filter(n => !hasProp(first, n));
  if (missing.length) fail(`${ds} is missing ${missing.map(n => `"${n}"`).join(', ')} (renamed?)`);
}

// ---- Refs (contract §3). Unknown sensitivity → no title, treated as private.
const refOf = (page, priv) => ({ id: page.id, title: priv === null ? null : titleOf(page), url: page.url, private: priv !== false });
function relRef(ds, id, inheritPrivate) {
  const page = pageOf(ds, id);
  if (!page) return null;
  const priv = ds === 'milestones' ? (inheritPrivate === true) : privacyOf(page, ds);
  return refOf(page, priv);
}
const firstRef = (ds, ids, inherit) => (ids.length ? relRef(ds, ids[0], inherit) : null);

// ---- Capacity (P5-1: no calendar). Today's hours from the Active profile × planning target.
const weekend = isWeekend(today);
const profiles = [...by.capacity.values()].filter(p => {
  const from = dateOf(p, 'Effective From'), to = hasProp(p, 'Effective To') ? dateOf(p, 'Effective To') : null;
  return (!from || from <= today) && (!to || to >= today);
}).sort((a, b) => String(dateOf(b, 'Effective From') || '').localeCompare(String(dateOf(a, 'Effective From') || '')));
if (profiles.length > 1) warn('capacity_profiles', `${profiles.length} Active capacity profiles; using "${titleOf(profiles[0])}"`);
const prof = profiles[0] || null;
const capacity = { known: false, availableMinutes: null, deepMinutes: null, basis: null, label: null, profile: prof ? titleOf(prof) : null,
  dayType: weekend ? 'weekend' : 'weekday', noDeepWorkAfter: prof && hasProp(prof, 'No Deep Work After') ? text(prof, 'No Deep Work After') : null,
  peakWindow: prof && hasProp(prof, 'Peak Window') ? text(prof, 'Peak Window') : null };
if (!prof) {
  capacity.basis = 'No Active capacity profile covers today'; capacity.label = 'Capacity unknown: no Active capacity profile covers today';
  warn('capacity_unknown', capacity.label);
} else {
  const deep = num(prof, weekend ? 'Deep Hrs — Weekend Day' : 'Deep Hrs — Weekday');
  const shallow = num(prof, weekend ? 'Shallow Hrs — Weekend Day' : 'Shallow Hrs — Weekday');
  let target = num(prof, 'Planning Capacity Target %');
  let targetNote = '';
  if (target === null || target <= 0 || target > 100) { target = ctx.planningTargetFallback * 100; targetNote = ' (profile has none; default)'; warn('planning_target_default', `The profile has no Planning Capacity Target %; ${fmtNum(target)} % used`); }
  if (deep === null || shallow === null) {
    capacity.basis = `Profile "${titleOf(prof)}" has no ${weekend ? 'weekend' : 'weekday'} ${deep === null ? 'deep' : 'shallow'} hours`;
    capacity.label = `Capacity unknown: ${capacity.basis}`;
    warn('capacity_unknown', capacity.label);
  } else {
    capacity.known = true;
    capacity.availableMinutes = Math.round((deep + shallow) * 60 * target / 100);
    capacity.deepMinutes = Math.round(deep * 60 * target / 100);
    capacity.basis = `${fmtNum(deep + shallow)} h on a ${weekend ? 'weekend day' : 'weekday'} (${fmtNum(deep)} h deep + ${fmtNum(shallow)} h shallow, profile "${titleOf(prof)}") × planning target ${fmtNum(target)} %${targetNote}. No calendar connected`;
    capacity.label = `${fmtMin(capacity.availableMinutes)} available, ${fmtMin(capacity.deepMinutes)} of it deep work`;
  }
}

// ---- Goals and projects that make work live (P5-5)
const goals = new Map();
for (const g of by.goals.values()) {
  if (text(g, 'Status') !== 'Active') continue;
  const priv = privacyOf(g, 'goals');
  const health = healthOf(v(g, 'Health'));
  const variancePp = round(num(g, 'Variance pp'), 1);
  const htr = num(g, 'Hours To Recover');
  goals.set(normId(g.id), { page: g, priv, ref: refOf(g, priv), priority: text(g, 'Priority'),
    horizon: hasProp(g, 'Time Horizon') ? text(g, 'Time Horizon') : null, health, variancePp,
    recovery: health && variancePp !== null && variancePp < 0 && htr !== null && htr > 0 ? { hours: round(htr, 1), label: `about ${fmtNum(round(htr, 1))} h, estimated` } : null,
    targetDate: dateOf(g, 'Target Date') });
}
const projects = new Map();
for (const p of by.projects.values()) {
  if (text(p, 'Status') !== 'Active') continue;
  projects.set(normId(p.id), { page: p, priv: privacyOf(p, 'projects'), goalIds: rels(p, 'Goal').map(normId), nextAction: rels(p, 'Next Action').map(normId) });
}
const nextActions = new Set([...projects.values()].flatMap(p => p.nextAction));
const milestoneGoal = id => { const m = pageOf('milestones', id); return m ? rels(m, 'Goal').map(normId)[0] || null : null; };
function goalIdOfTask(t) {
  for (const m of rels(t, 'Milestone')) { const g = milestoneGoal(m); if (g) return g; }
  for (const pid of rels(t, 'Project')) {
    const pp = projects.get(normId(pid)) || null;
    const raw = pp ? pp.page : pageOf('projects', pid);
    const g = raw ? rels(raw, 'Goal').map(normId)[0] : null;
    if (g) return g;
  }
  return null;
}
// A task is live when: its goal is Active and its project (if any) is Active; or it has no goal and its
// project is Active; or it has no goal and no project and was created by you.
function liveness(t) {
  const goalId = goalIdOfTask(t);
  const projIds = rels(t, 'Project').map(normId);
  const projActive = projIds.length ? projIds.some(id => projects.has(id)) : null;
  if (goalId) return goals.has(goalId) && projActive !== false ? goalId : false;
  if (projIds.length) return projActive ? 'none' : false;
  return text(t, 'Created By') === 'Human' ? 'none' : false;
}

// ---- Open tasks, blockers, dependents, momentum
const OPEN = s => s !== 'Completed' && s !== 'Cancelled';
const open = new Map(), done = [];
for (const t of by.tasks.values()) (OPEN(text(t, 'Status')) ? open.set(normId(t.id), t) : done.push(t));
const dependents = new Map();
for (const t of open.values()) for (const b of rels(t, 'Blocked By')) if (open.has(normId(b))) dependents.set(normId(b), (dependents.get(normId(b)) || 0) + 1);
const doneByProject = new Map(), doneByGoal = new Map();
for (const t of done) {
  for (const p of rels(t, 'Project')) doneByProject.set(normId(p), (doneByProject.get(normId(p)) || 0) + 1);
  const g = goalIdOfTask(t); if (g) doneByGoal.set(g, (doneByGoal.get(g) || 0) + 1);
}

// ---- Commitments due within 7 days (and overdue), by project
const commitmentsDue = [];
const commitByProject = new Map();
const TYPE_WEIGHT = { External: 1, Contractual: 1, Social: 0.7, Internal: 0.4 };
let commitmentsOmitted = 0;
for (const c of by.commitments.values()) {
  const due = dateOf(c, 'Due Date'); if (!due) continue;
  const priv = privacyOf(c, 'commitments');
  if (priv === null) { commitmentsOmitted += 1; continue; }
  const type = text(c, 'Type'); const d = daysBetween(today, due);
  const owed = rels(c, 'To Whom').length > 0 || type === 'External' || type === 'Contractual';
  commitmentsDue.push({ ref: refOf(c, priv), type, dueDate: due, daysToDue: d, owedToSomeone: owed,
    label: `Due ${shortDate(due)} (${inDays(d)})${type ? ` · ${type}` : ''}${owed ? ' · owed to someone' : ''}` });
  for (const p of rels(c, 'Related Project')) {
    const w = TYPE_WEIGHT[type] || 0.4;
    const prev = commitByProject.get(normId(p));
    if (!prev || w / (Math.max(d, 0) + 1) > prev.w / (Math.max(prev.d, 0) + 1)) commitByProject.set(normId(p), { w, d, type });
  }
}
commitmentsDue.sort((a, b) => a.dueDate.localeCompare(b.dueDate));

// ---- Priority score (Build Guide §6.3), every input kept
const PRIO = { Critical: 1, High: 0.75, Medium: 0.5, Low: 0.25 };
const HORIZON = { Quarter: 1, Annual: 0.85, '3-Year': 0.7, Life: 0.6 };
const CONSEQ = { Critical: 0.8, High: 0.6, Medium: 0.4, Low: 0.2 };
const W = ctx.weights;
function scoreOf(t, goal, blocked) {
  const due = dateOf(t, 'Due Date');
  const msTarget = rels(t, 'Milestone').map(id => pageOf('milestones', id)).filter(Boolean).map(m => dateOf(m, 'Target Date')).filter(Boolean).sort()[0] || null;
  const commit = rels(t, 'Project').map(p => commitByProject.get(normId(p))).filter(Boolean)
    .sort((a, b) => b.w / (Math.max(b.d, 0) + 1) - a.w / (Math.max(a.d, 0) + 1))[0] || null;
  const strategic = goal ? round((PRIO[goal.priority] || 0.5) * (HORIZON[goal.horizon] || 0.85), 3) : 0.4;
  const urgencies = [];
  if (due) urgencies.push(Math.min(1, 1 / (Math.max(daysBetween(today, due), 0) + 1)));
  if (msTarget) urgencies.push(0.5 / (Math.max(daysBetween(today, msTarget), 0) + 1));
  if (commit) urgencies.push(commit.w / (Math.max(commit.d, 0) + 1));
  const urgency = round(urgencies.length ? Math.max(...urgencies) : 0, 3);
  const consequence = commit ? commit.w : goal ? (CONSEQ[goal.priority] || 0.3) : 0.3;
  const deps = dependents.get(normId(t.id)) || 0;
  const dependency = round(Math.min(deps / 3, 1), 3);
  const projDone = rels(t, 'Project').reduce((s, p) => s + (doneByProject.get(normId(p)) || 0), 0);
  const recent = projDone || (goal ? doneByGoal.get(normId(goal.page.id)) || 0 : 0);
  const momentum = round(Math.min(1, recent / 3 + (text(t, 'Status') === 'In Progress' ? 0.5 : 0)), 3);
  const personal = 0.5;   // no manual override field yet
  const deferCount = Math.max(0, Math.round(num(t, 'Defer Count') || 0));
  const deferral = round(Math.min(deferCount, 3) / 3, 3);
  const base = W.strategic * strategic + W.urgency * urgency + W.consequence * consequence + W.dependency * dependency
    + W.momentum * momentum + W.personal * personal + W.deferral * deferral;
  const multiplier = goal && ctx.healthMultiplier[goal.health] ? ctx.healthMultiplier[goal.health] : 1;
  // Plan order: the step a decomposer plan gave the task ("<plan id>#T3" → 3). Breaks ties between equal scores.
  const step = /#T(\d+)$/.exec(text(t, 'Plan Ref') || '');
  return { score: round(base * multiplier, 3), components: { strategic, urgency, consequence, dependency, momentum, personal, deferral, multiplier },
    facts: { due, milestoneTarget: msTarget, commitment: commit ? { type: commit.type, daysToDue: commit.d } : null, dependents: deps, completedLast7Days: recent, deferCount, blocked,
      planStep: step ? Number(step[1]) : null } };
}

// ---- Live candidates
const ELIGIBLE = ['Inbox', 'Next', 'Scheduled', 'In Progress', 'Deferred', 'Waiting'];
let omittedUnknown = 0, notLive = 0, fixed = 0;
const live = [];
for (const t of open.values()) {
  const status = text(t, 'Status');
  if (!ELIGIBLE.includes(status)) continue;
  const lv = liveness(t);
  if (lv === false) { notLive += 1; continue; }
  if (v(t, 'Fixed Commitment') === true) { fixed += 1; continue; }   // fixed commitments are outside allocatable capacity
  const priv = privacyOf(t, 'tasks');
  if (priv === null) { omittedUnknown += 1; continue; }
  const goal = lv === 'none' ? null : goals.get(lv);
  const blockers = rels(t, 'Blocked By').map(normId).filter(id => open.has(id));
  const blocked = blockers.length > 0 || status === 'Waiting';
  const est = num(t, 'Est. Minutes');
  const actual = num(t, 'Actual Minutes');
  const s = scoreOf(t, goal, blocked);
  const scheduledFor = dateOf(t, 'Scheduled For'), dueDate = dateOf(t, 'Due Date');
  live.push({
    id: t.id, priv, status, goalKey: goal ? normId(goal.page.id) : null,
    task: {   // the §7.1 TaskSummary, as api-read builds it
      ref: refOf(t, priv), status,
      project: firstRef('projects', rels(t, 'Project')), milestone: firstRef('milestones', rels(t, 'Milestone'), priv), area: firstRef('areas', rels(t, 'Area')),
      estMinutes: est, actualMinutes: actual === null ? null : Math.round(actual), energy: text(t, 'Energy'), dueDate, scheduledFor,
      deferCount: s.facts.deferCount, createdBy: text(t, 'Created By'),
      blockedBy: blockers.map(b => relRef('tasks', b)).filter(Boolean),
      expected: { status, actualMinutes: actual === null ? null : Math.round(actual) },
    },
    fitMinutes: est === null ? ctx.unknownEstimateMinutes : est,
    markedToday: (scheduledFor !== null && scheduledFor <= today) || (dueDate !== null && dueDate <= today),
    nextAction: nextActions.has(normId(t.id)),
    blocked, score: s.score, components: s.components, facts: s.facts,
  });
}
// Equal scores: earlier plan step first (tasks without one after), then title
const byRank = (a, b) => b.score - a.score || (a.facts.planStep ?? 999) - (b.facts.planStep ?? 999) || String(a.task.ref.title).localeCompare(String(b.task.ref.title));
live.sort(byRank);

// ---- The pool the model sees: everything marked for today, in progress or a Next Action, then the best to 10
const must = live.filter(c => c.markedToday || c.status === 'In Progress' || c.nextAction);
const rest = live.filter(c => !must.includes(c) && !c.blocked);
let pool = must.slice(0, ctx.pool.max);
const poolDropped = must.length - pool.length;
if (poolDropped) warn('pool_capped', `${poolDropped} tasks marked for today were left out of the briefing (over ${ctx.pool.max})`);
for (const c of rest) { if (pool.length >= ctx.pool.size) break; pool.push(c); }
pool.sort(byRank);
pool.forEach((c, i) => { c.key = 't' + String(i + 1).padStart(2, '0'); });

// ---- Load: work marked for today (scheduled or due today, or overdue)
const marked = live.filter(c => c.markedToday);
const markedMin = marked.reduce((s, c) => s + c.fitMinutes, 0);
const markedUnknown = marked.filter(c => c.task.estMinutes === null).length;
const poolMin = pool.reduce((s, c) => s + c.fitMinutes, 0);
const load = {
  plannedMinutes: marked.length ? markedMin : 0, markedTasks: marked.length, unestimated: markedUnknown,
  overMinutes: capacity.known && marked.length ? Math.max(0, markedMin - capacity.availableMinutes) : null,
  consideredTasks: pool.length, consideredMinutes: poolMin, liveTasks: live.length,
  label: null,
};
const unk = n => (n ? ` (${plural(n, 'task')} without an estimate, counted as ${ctx.unknownEstimateMinutes} min each)` : '');
if (marked.length) {
  load.label = `${fmtMin(markedMin)} of work is marked for today${unk(markedUnknown)}` +
    (load.overMinutes ? `: ${fmtMin(load.overMinutes)} over` : capacity.known ? ': it fits' : '');
} else load.label = `Nothing is marked for today. ${plural(pool.length, 'task')} considered from ${plural(live.length, 'live task')}`;

// ---- Facts the briefing shows
const dqRows = [...by.dq.values()];
const decisionsWaiting = { count: dqRows.length, blocking: dqRows.filter(r => text(r, 'Severity') === 'Blocking').length };
decisionsWaiting.label = dqRows.length ? `${plural(dqRows.length, 'decision')} waiting${decisionsWaiting.blocking ? `, ${decisionsWaiting.blocking} blocking` : ''}` : 'No decisions waiting';
const goalLines = [...goals.values()].filter(g => g.priv !== null).map(g => ({
  ref: g.ref, health: g.health, variancePp: g.variancePp, recovery: g.recovery, targetDate: g.targetDate,
  label: g.health === null ? 'Health unknown' : g.variancePp !== null && g.variancePp < 0
    ? `${g.health}: ${fmtNum(-g.variancePp)} points behind the time benchmark${g.recovery ? `; ${g.recovery.label}, to catch up` : ''}`
    : `${g.health}: level with or ahead of the time benchmark` }));
const goalsOmitted = [...goals.values()].filter(g => g.priv === null).length;

// Reward line: the Approved reward plan nearest today's work
let reward = null;
const linkedTitle = rp => { for (const [ds, prop] of [['milestones', 'Milestone'], ['goals', 'Goal'], ['projects', 'Project'], ['tasks', 'Task']]) { const id = rels(rp, prop)[0]; const pg = id ? pageOf(ds === 'tasks' ? 'tasks' : ds, id) : null; if (pg) return { ds, page: pg }; } return null; };
const rewardCands = [...by.rewardPlans.values()].map(rp => ({ rp, priv: privacyOf(rp, 'rewardPlans'), link: linkedTitle(rp) }))
  .filter(x => x.priv !== null && x.link && (
    (x.link.ds === 'goals' && goals.has(normId(x.link.page.id))) ||
    (x.link.ds === 'milestones' && goals.has(milestoneGoal(x.link.page.id))) ||
    (x.link.ds === 'projects' && projects.has(normId(x.link.page.id))) ||
    (x.link.ds === 'tasks' && live.some(c => normId(c.id) === normId(x.link.page.id)))));
if (rewardCands.length) {
  const poolGoals = new Set(pool.slice(0, 3).map(c => c.goalKey).filter(Boolean));
  rewardCands.sort((a, b) => {
    const ga = a.link.ds === 'milestones' ? milestoneGoal(a.link.page.id) : normId(a.link.page.id);
    const gb = b.link.ds === 'milestones' ? milestoneGoal(b.link.page.id) : normId(b.link.page.id);
    return (poolGoals.has(gb) ? 1 : 0) - (poolGoals.has(ga) ? 1 : 0) || ['tasks', 'milestones', 'projects', 'goals'].indexOf(a.link.ds) - ['tasks', 'milestones', 'projects', 'goals'].indexOf(b.link.ds);
  });
  const r = rewardCands[0];
  const linkPriv = r.link.ds === 'milestones' ? r.priv : privacyOf(r.link.page, r.link.ds);
  const linkTitle = linkPriv === null ? 'its target' : titleOf(r.link.page);
  reward = { ref: refOf(r.rp, r.priv), private: r.priv || linkPriv !== false, label: `Next reward: ${titleOf(r.rp)}, when "${linkTitle}" is done` };
}

const privateCount = pool.filter(c => c.priv).length + commitmentsDue.filter(c => c.ref.private).length;

// ---- The Chief of Staff request (P5-4)
const goalKeys = new Map(); [...goals.values()].forEach((g, i) => goalKeys.set(normId(g.page.id), 'g' + (i + 1)));
const fm = m => (m === null ? 'unknown' : `${m} min`);
const SYSTEM = [
  "You are Austin's Chief of Staff, writing today's daily briefing for the Life OS.",
  '',
  'Your job is NOT to maximise tasks completed. It is to maximise meaningful progress toward his highest-value goals while protecting realistic capacity.',
  '',
  'You receive: today\'s capacity (computed in code; treat it as fact), a pool of candidate tasks ranked by a priority score computed in code (with its components), the Active goals with their health against the time benchmark, commitments due, and decisions waiting.',
  '',
  'CONSIDER, in this order',
  ' 1. Hard external deadlines and commitments to other people',
  ' 2. Goals behind their time benchmark',
  ' 3. Momentum: a project in flight is cheaper to advance than to restart',
  ' 4. Dependency value: tasks that unblock other tasks',
  ' 5. Repeatedly deferred items (defer count 3 or more is a signal, not a scheduling problem)',
  ' 6. Recently neglected Areas',
  ' 7. Cognitive energy against the task\'s demands (Deep work needs the deep minutes)',
  ' 8. Long-term strategic importance',
  '',
  'RULES',
  '1. Never assume unlimited capacity. The top 3 together must fit the available minutes, and its Deep tasks must fit the deep minutes. A task with an unknown estimate counts as ' + ctx.unknownEstimateMinutes + ' minutes. Do not compress estimates to make things fit.',
  '2. Recommend at most 3 tasks, using only keys from the pool. Never put a blocked task in the top 3. If nothing fits, return an empty top list.',
  '3. Every other task in the pool is deferred, with exactly one reason code and one specific sentence:',
  '   blocked: an open task blocks it, or it is Waiting',
  '   no_capacity: adding it to the top 3 would exceed today\'s available minutes',
  '   needs_peak_hours: it is Deep work and today\'s deep minutes are already used',
  '   deadline_later: its deadline, or its goal\'s, lets it wait',
  '   repeated_deferral: deferred 3 or more times; ask whether it is being avoided or the priority is wrong',
  '   low_value: lower value than today\'s choices',
  '4. The score is guidance, not a verdict. You may choose differently when the inputs justify it; say why in the reason.',
  '5. For each top task, the reason connects it to the goal it advances and that goal\'s health, in one sentence.',
  '6. If you notice work piling up in one Area while another Area\'s goal is behind, or a pattern worth naming, say it in observation (one or two sentences). Otherwise observation is an empty string.',
  '7. Be direct. Do not motivate. No exclamation marks. Never invent a date, number, person or fact that is not in the input. Do not mention task keys in sentences. State facts at their exact size: say how many tasks it unblocks (not "the rest"), and say overdue or scheduled as the "marked for today" column does.',
  '8. Every sentence is at most 200 characters.',
].join('\n');

const lines = [];
lines.push(`TODAY: ${longDate(today)} (${weekend ? 'weekend day' : 'weekday'})`);
lines.push('', '=== CAPACITY (computed in code) ===');
if (capacity.known) {
  lines.push(`Available: ${capacity.availableMinutes} min, of which deep: ${capacity.deepMinutes} min`);
  lines.push(`Basis: ${capacity.basis}`);
  if (capacity.peakWindow) lines.push(`Peak window: ${capacity.peakWindow}`);
  if (capacity.noDeepWorkAfter) lines.push(`No deep work after: ${capacity.noDeepWorkAfter}`);
} else lines.push(`Unknown (${capacity.basis}). Pick the top 3 on value; say in observation that capacity is unknown.`);
lines.push(`Marked for today: ${load.label}`);
lines.push(`Pool: ${pool.length} tasks totalling ${poolMin} min (estimates, unknowns counted as ${ctx.unknownEstimateMinutes}). ${live.length - pool.length} other live tasks are not in today's pool.`);
lines.push('', '=== ACTIVE GOALS ===');
if (!goals.size) lines.push('(none)');
for (const g of goals.values()) {
  const k = goalKeys.get(normId(g.page.id));
  lines.push(`${k}: ${g.priv === null ? '(title withheld)' : g.ref.title}${g.priv ? ' [private]' : ''} | priority ${g.priority || 'not set'} | horizon ${g.horizon || 'not set'} | health ${g.health || 'unknown'}` +
    (g.variancePp !== null ? ` | ${g.variancePp >= 0 ? '+' : ''}${fmtNum(g.variancePp)} points vs time benchmark` : '') +
    (g.recovery ? ` | about ${fmtNum(g.recovery.hours)} h to recover, estimated` : '') + (g.targetDate ? ` | target ${g.targetDate}` : ''));
}
lines.push('', '=== CANDIDATE POOL (highest score first) ===');
lines.push('key | task | goal | project | status | est | energy | due | scheduled | defers | blocked | marked for today | score (components)');
for (const c of pool) {
  const t = c.task, f = c.facts, k = c.components;
  lines.push([c.key, `${t.ref.title}${c.priv ? ' [private]' : ''}`, c.goalKey ? goalKeys.get(c.goalKey) : 'no goal',
    t.project ? (t.project.title || '(withheld)') : 'no project', t.status, fm(t.estMinutes), t.energy || 'unknown',
    t.dueDate || '-', t.scheduledFor || '-', String(f.deferCount),
    c.blocked ? (t.status === 'Waiting' ? 'yes (Waiting)' : `yes, by ${t.blockedBy.length} open task(s)`) : 'no',
    c.markedToday ? (t.scheduledFor !== null && t.scheduledFor <= today ? (t.scheduledFor === today ? 'yes, scheduled today' : `yes, scheduled ${t.scheduledFor} and not done`) : (t.dueDate === today ? 'yes, due today' : `yes, overdue since ${t.dueDate}`)) : (c.nextAction ? 'next action' : 'no'),
    `${c.score} (strategic ${k.strategic}, urgency ${k.urgency}, consequence ${k.consequence}, unblocks ${f.dependents}, momentum ${k.momentum}, ×${k.multiplier})` +
      (f.commitment ? ` | ${f.commitment.type || ''} commitment due ${inDays(f.commitment.daysToDue)}` : '') +
      (f.milestoneTarget ? ` | milestone target ${f.milestoneTarget}` : '') + (f.planStep !== null ? ` | plan step ${f.planStep}` : '')].join(' | '));
}
lines.push('', '=== COMMITMENTS DUE (7 days) ===');
if (!commitmentsDue.length) lines.push('(none)');
commitmentsDue.forEach(c => lines.push(`- ${c.ref.title}${c.ref.private ? ' [private]' : ''}: ${c.label}`));
lines.push('', `=== DECISIONS WAITING === ${decisionsWaiting.label}`);
lines.push('', 'Return the JSON object only.');

const keys = pool.map(c => c.key);
const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['top', 'deferred', 'observation'],
  properties: {
    top: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['key', 'reason'],
      properties: { key: { type: 'string', enum: keys.length ? keys : ['none'] }, reason: { type: 'string' } } } },
    deferred: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['key', 'reason_code', 'reason'],
      properties: { key: { type: 'string', enum: keys.length ? keys : ['none'] }, reason_code: { type: 'string', enum: Object.keys(REASONS) }, reason: { type: 'string' } } } },
    observation: { type: 'string' },
  },
};
const request = { model: ctx.model.name, max_tokens: ctx.model.maxTokens, system: SYSTEM,
  messages: [{ role: 'user', content: lines.join('\n') }],
  output_config: { effort: ctx.model.effort, format: { type: 'json_schema', schema: SCHEMA } } };

if (omittedUnknown) warn('sensitivity_unknown', `${plural(omittedUnknown, 'live task')} left out: sensitivity unknown`);
const callModel = pool.some(c => !c.blocked);

return [{ json: {
  callModel, request, attempt: 1,
  today, weekday: weekdayOf(today), capacity, load,
  pool: pool.map(c => ({ key: c.key, id: c.id, priv: c.priv, status: c.status, goalKey: c.goalKey, task: c.task, fitMinutes: c.fitMinutes,
    energy: c.task.energy, blocked: c.blocked, markedToday: c.markedToday, nextAction: c.nextAction, score: c.score, components: c.components, facts: c.facts })),
  goals: [...goals.values()].map(g => ({ key: normId(g.page.id), ref: g.ref, health: g.health, priv: g.priv })),
  goalLines, commitmentsDue, decisionsWaiting, reward,
  counts: { live: live.length, notLive, fixedCommitments: fixed, omittedUnknown, goalsOmitted, commitmentsOmitted, poolDropped, privateCount,
    reads: Object.fromEntries(Object.entries(by).map(([k, m]) => [k, m.size])) },
  warnings,
} }];
