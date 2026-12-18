// Node: Build facts (07_weekly_review) — Code. Notion reads + "Read week" (Postgres) → every number the weekly review
// states, computed here (never by the model), and the Chief of Staff request (Prompt Pack §7, adapted: weekly-1.0).
const ctx = $('Context').first().json;
const { weekStart, weekEnd, nextWeekStart, nextWeekEnd, today } = ctx;
const warnings = [];
const warn = (code, message) => { if (!warnings.some(w => w.code === code && w.message === message)) warnings.push({ code, message }); };

// ---- Collect pages (every query must have answered, to its last page)
const reads = $('Build reads').all().map(i => i.json);
const byInput = new Map();
$('Query Notion').all().forEach((it, n) => {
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
const doneIds = new Set();
for (const [k, list] of byInput) for (const j of list) for (const page of j.results) {
  if (page.in_trash || page.archived) continue;
  const ds = page.parent && DSKEY[normId(page.parent.data_source_id)];
  if (ds) by[ds].set(normId(page.id), page);
  if (typeof k === 'number' && reads[k].key === 'doneTasks') doneIds.add(normId(page.id));
}
const NEED = {
  tasks: ['Status', 'Area', 'Est. Minutes', 'Actual Minutes', 'Defer Count', 'Due Date', 'Scheduled For', 'Effective Sensitivity', 'Fixed Commitment', 'Allocation Eligible', 'Load Type', 'Project'],
  goals: ['Status', 'Priority', 'Health', 'Variance pp', 'Progress %', 'Target Date', 'Effective Sensitivity', 'Area'],
  milestones: ['Goal', 'Status', 'Banked On', 'Target Date'],
  capacity: ['Deep Hrs — Weekday', 'Shallow Hrs — Weekday', 'Deep Hrs — Weekend Day', 'Shallow Hrs — Weekend Day', 'Planning Capacity Target %', 'Effective From'],
  commitments: ['Due Date', 'Type', 'Effective Sensitivity', 'To Whom'],
  areas: ['Target Allocation %', 'Minimum Allocation %', 'Maximum Allocation %', 'Default Sensitivity', 'Maintenance Floor Hrs/Wk'],
};
for (const [ds, names] of Object.entries(NEED)) {
  const first = by[ds].values().next().value;
  if (!first) continue;
  const missing = names.filter(nm => !hasProp(first, nm));
  if (missing.length) fail(`${ds} is missing ${missing.map(nm => `"${nm}"`).join(', ')} (renamed?)`);
}

// ---- Postgres: this week's review answers, last week's goal snapshots, earlier weekly reviews
const W = ($('Read week').first() || {}).json || {};
if (W.error) fail(`Read week failed: ${String(W.error.message || W.error).slice(0, 200)}`);
const arr = x => (Array.isArray(x) ? x : typeof x === 'string' ? JSON.parse(x) : []);
const items = arr(W.items), before = arr(W.before), previous = arr(W.previous);
const beforeBy = new Map(before.map(s => [normId(s.goal_id), s]));

// ---- References. Unknown sensitivity → left out and counted (fail closed); private → marked
let omitted = 0;
const keyOf = new Map(); const refs = {};
const counters = { g: 0, t: 0, c: 0 };
function refFor(kind, page, ds) {
  const id = normId(page.id);
  if (keyOf.has(id)) return refs[keyOf.get(id)];
  const priv = ds === 'tasks' ? privacyOf(page, 'tasks') : privacyOf(page, ds);
  if (priv === null) return null;
  const key = kind + (++counters[kind]);
  keyOf.set(id, key);
  refs[key] = { key, id: page.id, title: titleOf(page), url: page.url, private: priv };
  return refs[key];
}
const omit = () => { omitted += 1; return null; };
const areaOf = t => { const a = rels(t, 'Area')[0]; return a ? normId(a) : null; };
const areas = new Map([...by.areas.values()].map(a => [normId(a.id), { id: a.id, name: titleOf(a), private: text(a, 'Default Sensitivity') === 'Private',
  target: num(a, 'Target Allocation %'), min: num(a, 'Minimum Allocation %'), max: num(a, 'Maximum Allocation %'), floorHrs: num(a, 'Maintenance Floor Hrs/Wk') }]));
const areaName = id => (id && areas.get(id) ? areas.get(id).name : 'No Area');
const lastEditDay = p => day(p.last_edited_time);
const inWeek = d => d && d >= weekStart && d <= weekEnd;
const mins = (p, name) => { const x = num(p, name); return x === null ? null : Math.round(x); };

// ---- 1. What happened: tasks completed this week (last edit as completion date), minutes logged, milestones done
const doneWeek = [...doneIds].map(id => by.tasks.get(id)).filter(p => p && inWeek(lastEditDay(p)));
for (const r of items) if (r.completed) { const p = by.tasks.get(normId(r.task_id)); if (p && text(p, 'Status') === 'Completed' && !doneWeek.includes(p)) doneWeek.push(p); }
const byArea = new Map();
const happened = { tasks: doneWeek.length, withMinutes: 0, actualMinutes: 0, estMinutes: 0, maintenanceMinutes: 0, advancementMinutes: 0, otherMinutes: 0, byArea: [], milestones: [], completed: [] };
for (const p of doneWeek) {
  const a = areaOf(p), act = mins(p, 'Actual Minutes'), est = mins(p, 'Est. Minutes');
  const e = byArea.get(a) || { areaId: a, area: areaName(a), tasks: 0, actualMinutes: 0, withMinutes: 0 };
  e.tasks += 1;
  if (act !== null) { e.actualMinutes += act; e.withMinutes += 1; happened.withMinutes += 1; happened.actualMinutes += act;
    const lt = text(p, 'Load Type'); if (lt === 'Maintenance') happened.maintenanceMinutes += act; else if (lt === 'Advancement') happened.advancementMinutes += act; else happened.otherMinutes += act; }
  if (est !== null) happened.estMinutes += est;
  byArea.set(a, e);
  const ref = refFor('t', p, 'tasks');
  if (ref) happened.completed.push({ key: ref.key, actualMinutes: act, estMinutes: est, area: areaName(a) }); else omit();
}
happened.byArea = [...byArea.values()].sort((x, y) => y.actualMinutes - x.actualMinutes || y.tasks - x.tasks);
const goalsById = new Map([...by.goals.values()].map(g => [normId(g.id), g]));
for (const m of by.milestones.values()) {
  if (text(m, 'Status') !== 'Done') continue;
  const on = dateOf(m, 'Banked On') || lastEditDay(m);
  if (!inWeek(on)) continue;
  const g = goalsById.get(normId(rels(m, 'Goal')[0] || ''));
  const gref = g ? refFor('g', g, 'goals') : null;
  happened.milestones.push({ title: gref && !gref.private ? titleOf(m) : null, goal: gref ? gref.key : null, on, private: !gref || gref.private });
}

// ---- 2. What progressed: Active goals, now vs the last snapshot before the week
const goalFacts = [];
for (const g of by.goals.values()) {
  const status = text(g, 'Status');
  const ref = refFor('g', g, 'goals'); if (!ref) { omit(); continue; }
  const nowPct = round(num(g, 'Progress %'), 1), b = beforeBy.get(normId(g.id));
  const beforePct = b && b.notion_values && typeof b.notion_values.progressPct === 'number' ? round(b.notion_values.progressPct, 1) : null;
  const nowScope = hasProp(g, 'Scope Done Hours') ? round(num(g, 'Scope Done Hours'), 1) : null;
  const beforeScope = b && b.notion_values && typeof b.notion_values.scopeDoneHours === 'number' ? round(b.notion_values.scopeDoneHours, 1) : null;
  const variancePp = round(num(g, 'Variance pp'), 1);
  const atRisk = status === 'Active' && variancePp !== null && variancePp < ctx.atRiskVariancePp;
  let weeksAtRisk = 0;
  if (atRisk) { weeksAtRisk = 1; for (const pw of previous) { const ids = arr(pw.at_risk).map(normId); if (ids.includes(normId(g.id))) weeksAtRisk += 1; else break; } }
  goalFacts.push({ key: ref.key, id: g.id, status, priority: text(g, 'Priority'), health: healthOf(v(g, 'Health')), variancePp,
    progressNow: nowPct, progressBefore: beforePct, progressDelta: nowPct !== null && beforePct !== null ? round(nowPct - beforePct, 1) : null,
    scopeDoneNow: nowScope, scopeDoneDelta: nowScope !== null && beforeScope !== null ? round(nowScope - beforeScope, 1) : null,
    targetDate: dateOf(g, 'Target Date'), atRisk, weeksAtRisk, area: areaName(normId(rels(g, 'Area')[0] || '')) });
}
goalFacts.sort((a, b) => (a.status === 'Active' ? 0 : 1) - (b.status === 'Active' ? 0 : 1) || (a.variancePp ?? 0) - (b.variancePp ?? 0));

// ---- 3–4. What didn't, and why: the week's evening-review rows, read against Notion now
const why = Object.fromEntries(CLASS_KEYS.map(k => [k, 0])); why.pending = 0;
const ANSWER_CLASS = { more_important: 'reprioritisation', bigger: 'bad_planning', avoiding: 'avoidance' };
const missed = new Map();
let plannedRows = 0, doneRows = 0;
for (const r of items) {
  plannedRows += 1;
  const p = by.tasks.get(normId(r.task_id)) || null;
  const doneNow = r.completed || (p && text(p, 'Status') === 'Completed');
  if (doneNow) { doneRows += 1; continue; }
  if (p && text(p, 'Status') === 'Cancelled') continue;
  let cls = r.classification;
  if (!r.closed) cls = r.answer ? (r.answer === 'out_of_time' ? (r.day_over_capacity === false ? 'failure' : 'bad_planning') : ANSWER_CLASS[r.answer] || null) : null;
  if (cls && why[cls] !== undefined) why[cls] += 1; else why.pending += 1;
  if (!p) continue;
  const ref = refFor('t', p, 'tasks'); if (!ref) { omit(); continue; }
  const m = missed.get(ref.key) || { key: ref.key, days: 0, classes: [], deferCount: Math.max(0, Math.round(num(p, 'Defer Count') || 0)), estMinutes: mins(p, 'Est. Minutes'), area: areaName(areaOf(p)) };
  m.days += 1; if (cls) m.classes.push(cls);
  missed.set(ref.key, m);
}
// Open tasks due this week and not done, that no evening review covered
const openTasks = [...by.tasks.values()].filter(p => !doneIds.has(normId(p.id)) && !['Completed', 'Cancelled'].includes(text(p, 'Status')));
const overdue = [];
for (const p of openTasks) {
  const due = dateOf(p, 'Due Date');
  if (!due || due > weekEnd) continue;
  const ref = refFor('t', p, 'tasks'); if (!ref) { omit(); continue; }
  if (!missed.has(ref.key)) overdue.push({ key: ref.key, due, deferCount: Math.max(0, Math.round(num(p, 'Defer Count') || 0)), area: areaName(areaOf(p)) });
}
const repeatedDeferrals = [];
for (const p of openTasks) {
  const dc = Math.max(0, Math.round(num(p, 'Defer Count') || 0));
  if (dc < 3) continue;
  const ref = refFor('t', p, 'tasks'); if (!ref) { omit(); continue; }
  repeatedDeferrals.push({ key: ref.key, deferCount: dc, area: areaName(areaOf(p)) });
}
repeatedDeferrals.sort((a, b) => b.deferCount - a.deferCount);

// ---- 9. Commitments outstanding
const commitments = [];
for (const c of by.commitments.values()) {
  const ref = refFor('c', c, 'commitments'); if (!ref) { omit(); continue; }
  const due = dateOf(c, 'Due Date');
  commitments.push({ key: ref.key, due, daysToDue: due ? daysBetween(today, due) : null, type: text(c, 'Type'), owedToSomeone: !!text(c, 'To Whom') });
}
commitments.sort((a, b) => String(a.due || '9999').localeCompare(String(b.due || '9999')));

// ---- 10. Next week's capacity (profile × planning target, no calendar) and what is already on it
const profiles = [...by.capacity.values()].filter(p => { const from = dateOf(p, 'Effective From'); return !from || from <= nextWeekStart; })
  .sort((a, b) => String(dateOf(b, 'Effective From') || '').localeCompare(String(dateOf(a, 'Effective From') || '')));
const prof = profiles[0] || null;
const capacity = { known: false, minutes: null, deepMinutes: null, weekdayMinutes: null, weekendDayMinutes: null, basis: 'No Active capacity profile' };
const weekMinutes = (p, target) => {
  const dW = num(p, 'Deep Hrs — Weekday'), sW = num(p, 'Shallow Hrs — Weekday'), dE = num(p, 'Deep Hrs — Weekend Day'), sE = num(p, 'Shallow Hrs — Weekend Day');
  if ([dW, sW, dE, sE].some(x => x === null)) return null;
  return { total: Math.round(((dW + sW) * 5 + (dE + sE) * 2) * 60 * target), deep: Math.round((dW * 5 + dE * 2) * 60 * target),
    weekday: Math.round((dW + sW) * 60 * target), weekend: Math.round((dE + sE) * 60 * target) };
};
if (prof) {
  let target = num(prof, 'Planning Capacity Target %');
  target = target === null || target <= 0 || target > 100 ? ctx.planningTargetFallback : target / 100;
  const wm = weekMinutes(prof, target);
  if (wm) Object.assign(capacity, { known: true, minutes: wm.total, deepMinutes: wm.deep, weekdayMinutes: wm.weekday, weekendDayMinutes: wm.weekend,
    basis: `Profile "${titleOf(prof)}": 5 weekdays and 2 weekend days × planning target ${fmtNum(round(target * 100, 0))} %. No calendar connected` });
  else capacity.basis = `Profile "${titleOf(prof)}" is missing some daily hours`;
}
// This week's allocatable minutes on the same basis (for the Reviews row)
const UNKNOWN_EST = 60;
const nextWeek = { tasks: [], minutes: 0, unknownEstimates: 0, carriedMinutes: 0, commitmentsDue: 0 };
for (const p of openTasks) {
  const sch = dateOf(p, 'Scheduled For'), due = dateOf(p, 'Due Date');
  const onNext = (sch && sch >= nextWeekStart && sch <= nextWeekEnd) || (due && due >= nextWeekStart && due <= nextWeekEnd);
  const carried = !onNext && ((due && due <= weekEnd) || (sch && sch <= weekEnd && sch >= weekStart));
  if (!onNext && !carried) continue;
  if (v(p, 'Fixed Commitment') === true) continue;
  const est = mins(p, 'Est. Minutes');
  const m = est === null ? UNKNOWN_EST : est;
  if (est === null) nextWeek.unknownEstimates += 1;
  if (onNext) nextWeek.minutes += m; else nextWeek.carriedMinutes += m;
  const ref = refFor('t', p, 'tasks'); if (!ref) { omit(); continue; }
  nextWeek.tasks.push({ key: ref.key, minutes: m, estimated: est !== null, carried, due, scheduled: sch });
}
nextWeek.commitmentsDue = commitments.filter(c => c.due && c.due >= nextWeekStart && c.due <= nextWeekEnd).length;
nextWeek.totalMinutes = nextWeek.minutes + nextWeek.carriedMinutes;
nextWeek.overMinutes = capacity.known ? Math.max(0, nextWeek.totalMinutes - capacity.minutes) : null;
nextWeek.freeMinutes = capacity.known ? Math.max(0, capacity.minutes - nextWeek.totalMinutes) : null;

// ---- Drift (report only, W4): logged minutes by Area over the last 5 weeks vs Target Allocation %. Evidence, never a verdict
const eligible = [...doneIds].map(id => by.tasks.get(id)).filter(p => p && v(p, 'Fixed Commitment') !== true && v(p, 'Allocation Eligible') !== false && mins(p, 'Actual Minutes') !== null);
const weeksSeen = new Set(eligible.map(p => mondayOf(lastEditDay(p))));
const dMin = new Map(); let dTotal = 0;
for (const p of eligible) { const a = areaOf(p); const m = mins(p, 'Actual Minutes'); dMin.set(a, (dMin.get(a) || 0) + m); dTotal += m; }
const driftRows = [...areas.values()].map(a => {
  const m = dMin.get(normId(a.id)) || 0, share = pct1(m, dTotal);
  return { area: a.name, minutes: m, sharePct: share, targetPct: a.target, deviationPp: share !== null && a.target !== null ? round(share - a.target, 1) : null,
    belowMinimum: a.min !== null && share !== null && share < a.min, aboveMaximum: a.max !== null && share !== null && share > a.max };
}).sort((x, y) => Math.abs(y.deviationPp || 0) - Math.abs(x.deviationPp || 0));
const drift = { weeksWithData: weeksSeen.size, enough: weeksSeen.size >= ctx.driftMinWeeks, trackedMinutes: dTotal, tasks: eligible.length,
  listed: driftRows.filter(r => r.deviationPp !== null && Math.abs(r.deviationPp) >= ctx.driftReportPp),
  note: weeksSeen.size >= ctx.driftMinWeeks ? null : `Not enough data: ${plural(weeksSeen.size, 'week')} of logged minutes (drift needs ${ctx.driftMinWeeks})` };

// ---- Estimate calibration (report only): actual ÷ estimate by Area, tasks done in the last 5 weeks
const calib = new Map();
for (const id of doneIds) {
  const p = by.tasks.get(id); if (!p) continue;
  const est = mins(p, 'Est. Minutes'), act = mins(p, 'Actual Minutes');
  if (!est || act === null) continue;
  const a = areaName(areaOf(p)); const c = calib.get(a) || { area: a, tasks: 0, over2x: 0, ratios: [] };
  c.tasks += 1; c.ratios.push(act / est); if (act > 2 * est) c.over2x += 1; calib.set(a, c);
}
const calibration = [...calib.values()].map(c => { const r = c.ratios.sort((x, y) => x - y); const med = r[Math.floor((r.length - 1) / 2)];
  return { area: c.area, tasks: c.tasks, over2x: c.over2x, medianRatio: round(med, 1), flagged: c.over2x >= 3 }; }).sort((a, b) => b.tasks - a.tasks);

const decisionsWaiting = by.dq.size;
const privateCount = Object.values(refs).filter(r => r.private).length;
if (omitted) warn('sensitivity_unknown', `${plural(omitted, 'record')} left out: sensitivity unknown`);

// ---- The Chief of Staff request (Prompt Pack §7, adapted)
const SYSTEM = [
  "You are Austin's Chief of Staff conducting the weekly review for the Life OS.",
  '',
  'Answer all ten questions in order, each in one to three sentences. Every number is computed in code; use only numbers that appear in the input, exactly as given, and never compute new ones.',
  ' 1. happened: what happened (hours by Area, tasks completed, milestones hit)',
  ' 2. progressed: goal progress this week, with the numbers',
  ' 3. didnt: what did not get done',
  ' 4. why: the reasons from the evening reviews, using the four classes (failure, reprioritisation, bad planning, avoidance) and unreviewed; never merge them',
  ' 5. atRisk: goals with variance worse than ' + ctx.atRiskVariancePp + ' points, and for how many weeks',
  ' 6. stop: what should be stopped (or formally reduced)',
  ' 7. start: what should be started',
  ' 8. carryForward: what carries into next week',
  ' 9. commitments: commitments outstanding, owed-to-someone first',
  '10. capacity: what next week actually has capacity for, against what is already on it',
  '',
  'DRIFT: allocation drift is evidence, never a verdict. Report it as given; if the input says there is not enough data, say so in one clause and draw no conclusion from it.',
  '',
  'RULES',
  '1. lead: the single most important observation of the week, not a statistic summary. At most 300 characters.',
  '2. At most 3 recommendations for next week, each specific and actionable, each naming the keys it concerns.',
  '3. If a goal has been at risk for 3 or more weeks, recommend stopping it or formally reducing it rather than carrying it forward again.',
  '4. A task deferred 3 or more times: ask whether the priority is wrong or it is being avoided; do not just carry it forward.',
  '5. stop, start and carryForward list keys from the input; carryForward only open tasks. Each with one short reason.',
  '6. Be direct. Do not motivate or praise. No exclamation marks. Never invent a date, number, person or fact. Do not write task keys in sentences; name the record.',
  '7. A review that finds nothing wrong is a review that wasn\'t looking.',
].join('\n');

const L = [];
const fmtM = m => (m === null || m === undefined ? 'unknown' : `${m} min`);
const nm = key => { const r = refs[key]; return r ? `${r.title}${r.private ? ' [private]' : ''}` : key; };
L.push(`WEEK: ${shortDate(weekStart)} to ${shortDate(weekEnd)} (review made ${shortDate(today)})`);
L.push('', '=== 1. HAPPENED ===');
L.push(`Tasks completed: ${happened.tasks} (${happened.withMinutes} with minutes logged: ${happened.actualMinutes} min logged against ${happened.estMinutes} min estimated)`);
L.push(`Maintenance ${happened.maintenanceMinutes} min, advancement ${happened.advancementMinutes} min, unclassified ${happened.otherMinutes} min`);
L.push('By Area: ' + (happened.byArea.length ? happened.byArea.map(a => `${a.area} ${a.tasks} task(s), ${a.actualMinutes} min logged`).join('; ') : 'none'));
happened.completed.forEach(c => L.push(`- ${c.key}: ${nm(c.key)} | ${c.area} | logged ${fmtM(c.actualMinutes)} | estimate ${fmtM(c.estMinutes)}`));
L.push('Milestones done: ' + (happened.milestones.length ? happened.milestones.map(m => `${m.title || '(private milestone)'} on ${shortDate(m.on)}`).join('; ') : 'none'));
L.push('', '=== 2. GOALS (key | status | priority | health | variance vs time benchmark | progress | scope done | target) ===');
goalFacts.forEach(g => L.push(`${g.key}: ${nm(g.key)} | ${g.status} | ${g.priority || 'no priority'} | ${g.health || 'unknown'} | ${g.variancePp === null ? 'unknown' : `${g.variancePp} points`} | ` +
  `${g.progressNow === null ? 'unknown' : `${g.progressNow} %`}${g.progressDelta === null ? ' (no snapshot from before the week)' : ` (${g.progressDelta >= 0 ? '+' : ''}${g.progressDelta} points this week)`} | ` +
  `${g.scopeDoneNow === null ? 'unknown' : `${g.scopeDoneNow} h`}${g.scopeDoneDelta === null ? '' : ` (${g.scopeDoneDelta >= 0 ? '+' : ''}${g.scopeDoneDelta} h this week)`} | ${g.targetDate ? shortDate(g.targetDate) : 'no target'}` +
  (g.atRisk ? ` | AT RISK for ${g.weeksAtRisk} week(s)` : '')));
L.push('', '=== 3–4. PLANNED AND NOT DONE (evening reviews) ===');
L.push(`Planned in evening reviews: ${plannedRows} task-days; done ${doneRows}. Reasons: failure ${why.failure}, reprioritisation ${why.reprioritisation}, bad planning ${why.bad_planning}, avoidance ${why.avoidance}, unreviewed ${why.unreviewed}, not yet answered ${why.pending}`);
[...missed.values()].forEach(m => L.push(`- ${m.key}: ${nm(m.key)} | ${m.area} | planned and not done on ${m.days} day(s) | reasons: ${m.classes.length ? m.classes.map(c => CLASS_LABELS[c]).join(', ') : 'none given'} | deferred ${m.deferCount} times`));
L.push('Due by the end of the week and still open (not in an evening review): ' + (overdue.length ? overdue.map(o => `${o.key} ${nm(o.key)} due ${shortDate(o.due)}`).join('; ') : 'none'));
L.push('Deferred 3 or more times: ' + (repeatedDeferrals.length ? repeatedDeferrals.map(r => `${r.key} ${nm(r.key)} (${r.deferCount} times)`).join('; ') : 'none'));
L.push('', '=== 9. COMMITMENTS OUTSTANDING ===');
if (!commitments.length) L.push('(none)');
commitments.forEach(c => L.push(`${c.key}: ${nm(c.key)} | ${c.type || 'no type'} | ${c.due ? `due ${shortDate(c.due)} (${inDays(c.daysToDue)})` : 'no due date'} | ${c.owedToSomeone ? 'owed to someone' : 'self-imposed'}`));
L.push('', '=== 10. NEXT WEEK ===');
L.push(capacity.known ? `Capacity: ${capacity.minutes} min (${capacity.deepMinutes} min deep). ${capacity.basis}` : `Capacity unknown: ${capacity.basis}`);
L.push(`Already on it: ${nextWeek.minutes} min scheduled or due next week, plus ${nextWeek.carriedMinutes} min carried over (due or scheduled this week, not done); ${nextWeek.unknownEstimates} without an estimate counted as ${UNKNOWN_EST} min. Commitments due next week: ${nextWeek.commitmentsDue}.` +
  (capacity.known ? (nextWeek.overMinutes ? ` Over capacity by ${nextWeek.overMinutes} min.` : ` Free: ${nextWeek.freeMinutes} min.`) : ''));
nextWeek.tasks.forEach(t => L.push(`- ${t.key}: ${nm(t.key)} | ${t.minutes} min${t.estimated ? '' : ' (no estimate)'} | ${t.carried ? 'carried over' : 'next week'}`));
L.push('', '=== DRIFT (logged minutes by Area, last 5 weeks, against target allocation) ===');
L.push(drift.enough ? `${drift.trackedMinutes} min logged on ${drift.tasks} task(s) over ${drift.weeksWithData} weeks.` : drift.note + `. So far: ${drift.trackedMinutes} min on ${drift.tasks} task(s).`);
drift.listed.forEach(r => L.push(`- ${r.area}: ${r.sharePct} % of logged time vs target ${r.targetPct} % (${r.deviationPp >= 0 ? '+' : ''}${r.deviationPp} points)${r.belowMinimum ? ', below its minimum' : ''}${r.aboveMaximum ? ', above its maximum' : ''}`));
L.push('', '=== ESTIMATES (actual ÷ estimate, last 5 weeks) ===');
L.push(calibration.length ? calibration.map(c => `${c.area}: ${c.tasks} task(s), median ${c.medianRatio}×, ${c.over2x} over 2×${c.flagged ? ' (flag: 3 or more over 2×)' : ''}`).join('; ') : 'No task with both an estimate and logged minutes yet.');
L.push('', `Decisions waiting in the Decision Queue: ${decisionsWaiting}`);
L.push('', 'Return the JSON object only.');

const goalKeys = goalFacts.map(g => g.key);
const taskKeys = Object.keys(refs).filter(k => k[0] === 't');
const openTaskKeys = [...new Set([...missed.keys(), ...overdue.map(o => o.key), ...repeatedDeferrals.map(r => r.key), ...nextWeek.tasks.map(t => t.key)])];
const allKeys = [...goalKeys, ...taskKeys, ...Object.keys(refs).filter(k => k[0] === 'c')];
const enumOr = ks => ({ type: 'string', enum: ks.length ? ks : ['none'] });
const ANSWER_KEYS = ['happened', 'progressed', 'didnt', 'why', 'atRisk', 'stop', 'start', 'carryForward', 'commitments', 'capacity'];
const SCHEMA = { type: 'object', additionalProperties: false, required: ['lead', 'answers', 'stop', 'start', 'carryForward', 'recommendations'], properties: {
  lead: { type: 'string' },
  answers: { type: 'object', additionalProperties: false, required: ANSWER_KEYS, properties: Object.fromEntries(ANSWER_KEYS.map(k => [k, { type: 'string' }])) },
  stop: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['key', 'reason'], properties: { key: enumOr([...goalKeys, ...taskKeys]), reason: { type: 'string' } } } },
  start: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['key', 'reason'], properties: { key: enumOr([...goalKeys, ...taskKeys]), reason: { type: 'string' } } } },
  carryForward: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['key', 'reason'], properties: { key: enumOr(openTaskKeys), reason: { type: 'string' } } } },
  recommendations: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['text', 'keys'], properties: { text: { type: 'string' }, keys: { type: 'array', items: enumOr(allKeys) } } } },
} };
const userText = L.join('\n');
const request = { model: ctx.model.name, max_tokens: ctx.model.maxTokens, system: SYSTEM,
  messages: [{ role: 'user', content: userText }],
  output_config: { effort: ctx.model.effort, format: { type: 'json_schema', schema: SCHEMA } } };

return [{ json: {
  callModel: ctx.callModel, request, attempt: 1, inputText: userText,
  weekStart, weekEnd, today, refs, openTaskKeys, goalKeys,
  happened, goals: goalFacts, missed: [...missed.values()], overdue, repeatedDeferrals, why, plannedRows, doneRows,
  commitments, capacity, nextWeek, drift, calibration, decisionsWaiting, privateCount, omitted,
  existing: W.existing ? (typeof W.existing === 'string' ? JSON.parse(W.existing) : W.existing) : null,
  warnings,
} }];
