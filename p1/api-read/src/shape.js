// api-read · Shape (PWA P1). Turns the Notion reads into a contract v1.4.0 response: { status, body }.
// Values come from Notion as read (formulas and rollups included); nothing is recomputed except sums
// of values already shown (done = banked + provisional) and labels. Fails closed on sensitivity (§13).
const C = $('Route').first().json;
const CONTRACT = '1.4.0';
const DS = Object.fromEntries(Object.entries({
  goals: 'e9cce342-1db9-47e9-9c78-ce683dbee867', milestones: 'a857ad40-8a6a-48da-9c80-55402a9e5114',
  tasks: '677c42f7-3830-4a41-ab50-db4cd9d4496f', projects: '003df1d5-0b95-4942-895e-d1e29ff8834b',
  dq: '8cc5c6da-17b9-4c8c-918c-04963f44a4c1', inbox: '0764216a-e243-4b57-9344-4665f6f3433d',
  areas: '94d4a325-d0d7-4c5f-b57c-fa8c881e6dcd'
}).map(([k, id]) => [id.replace(/-/g, ''), k]));
const normId = v => String(v || '').replace(/-/g, '').toLowerCase();
const warnings = [];
const warn = (code, message) => { if (!warnings.some(w => w.code === code && w.message === message)) warnings.push({ code, message }); };
let omitted = 0;

function readProp(p) {
  if (!p || typeof p !== 'object') return undefined;
  switch (p.type) {
    case 'number': return p.number;
    case 'select': return p.select ? p.select.name : null;
    case 'status': return p.status ? p.status.name : null;
    case 'multi_select': return (p.multi_select || []).map(o => o.name);
    case 'date': return p.date ? p.date.start : null;
    case 'checkbox': return p.checkbox === true;
    case 'title': return (p.title || []).map(t => t.plain_text || '').join('');
    case 'rich_text': return (p.rich_text || []).map(t => t.plain_text || '').join('');
    case 'relation': if (p.has_more) warn('partial_rollup', 'A record has more than 25 links; some are not shown'); return (p.relation || []).map(r => r.id);
    case 'formula': { const f = p.formula || {}; const v = f[f.type]; return v === undefined ? null : (f.type === 'date' ? (v ? v.start : null) : v); }
    case 'rollup': { const r = p.rollup || {}; if (r.type === 'number') return r.number; if (r.type === 'date') return r.date ? r.date.start : null; if (r.type === 'array') return (r.array || []).map(readProp); return null; }
    default: return null;
  }
}
const P = page => page.properties || {};
const v = (page, name) => { const x = readProp(P(page)[name]); return x === undefined ? null : x; };
const text = (page, name) => { const x = v(page, name); return typeof x === 'string' && x.trim() ? x.trim() : null; };
const num = (page, name) => { const x = v(page, name); return typeof x === 'number' && isFinite(x) ? x : null; };
const rels = (page, name) => { const x = v(page, name); return Array.isArray(x) ? x : []; };
const round = (x, d = 1) => (x === null || x === undefined ? null : Math.round(x * 10 ** d) / 10 ** d);
const titleOf = page => { for (const k of Object.keys(P(page))) if (P(page)[k] && P(page)[k].type === 'title') return readProp(P(page)[k]) || 'Untitled'; return 'Untitled'; };
const londonDate = iso => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
const day = x => (typeof x !== 'string' || !x ? null : x.length <= 10 ? x : londonDate(x));
const dateOf = (page, name) => day(v(page, name));
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const shortDate = d => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;
const fmtNum = x => (Number.isInteger(x) ? String(x) : String(round(x, 1)));
const fmtH = h => fmtNum(round(h, 1));
const fmtMin = m => { const h = Math.floor(m / 60), r = Math.round(m % 60); return h && r ? `${h} h ${r} min` : h ? `${h} h` : `${r} min`; };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// ---- Responses
function respond(status, body) { return [{ json: { viaWebhook: C.viaWebhook, status, body } }]; }
function failure(status, code, message, extra = {}) { return respond(status, { error: { code, message, retryable: false, ...extra, requestId: C.requestId } }); }
if (!C.ok) return respond(C.status, { error: { ...C.error, requestId: C.requestId } });


// ---- Collect Notion pages by data source. Any failed read fails the whole response (never a partial view).
const by = { goals: new Map(), milestones: new Map(), tasks: new Map(), projects: new Map(), dq: new Map(), inbox: new Map(), areas: new Map() };
let readItems = [];
try { readItems = $('Notion query').all(); } catch (e) { readItems = []; }
const readErrors = [];
for (const it of readItems) {
  const j = it.json || {};
  if (j.error || j.object === 'error' || !Array.isArray(j.results)) { readErrors.push(j.code || j.status || (j.error && (j.error.message || j.error.description)) || 'no results'); continue; }
  for (const page of j.results) {
    if (page.in_trash || page.archived) continue;
    const ds = page.parent && DS[normId(page.parent.data_source_id)];
    if (ds) by[ds].set(normId(page.id), page);
  }
}
if (readErrors.length || readItems.length < C.readCount) {
  return respond(503, { error: { code: 'upstream_unavailable', message: 'Notion could not be read just now', retryable: true, requestId: C.requestId } });
}
const readAt = new Date().toISOString();

// ---- Sensitivity (§13): Private shown and marked; missing or unreadable → record omitted and counted.
function privacyOf(page, ds) {
  if (ds === 'areas') { const s = text(page, 'Default Sensitivity'); return s === 'Private' ? true : s === 'Normal' ? false : null; }
  const s = v(page, 'Effective Sensitivity');
  if (typeof s !== 'string') return null;
  if (/failing closed|unknown|missing/i.test(s)) return null;   // the formula's own fallback ("🔒 Private — failing closed") means unknown
  if (/private/i.test(s)) return true;
  if (/normal/i.test(s)) return false;
  return null;
}
const refOfPage = (page, priv) => ({ id: page.id, title: titleOf(page), url: page.url, private: priv });
// A reference to a related record. Unknown sensitivity → no title, treated as private.
function relRef(ds, id, inheritPrivate) {
  const page = by[ds].get(normId(id));
  if (!page) return null;
  const priv = ds === 'milestones' ? (inheritPrivate === true) : privacyOf(page, ds);
  if (priv === null) return { id: page.id, title: null, url: page.url, private: true };
  return refOfPage(page, priv);
}
const relRefs = (ds, ids) => ids.map(id => relRef(ds, id)).filter(Boolean);
const firstRef = (ds, ids, inherit) => (ids.length ? relRef(ds, ids[0], inherit) : null);
// The records a view lists: drops unknown-sensitivity records and counts them
function visible(ds, pages) {
  const out = [];
  for (const page of pages) { const priv = privacyOf(page, ds); if (priv === null) { omitted += 1; continue; } out.push({ page, priv }); }
  return out;
}

// ---- Session (§5): features, and (1.3) the Areas capture and promote file under; unknown sensitivity → omitted
if (C.kind === 'session') {
  const areas = visible('areas', [...by.areas.values()]).map(({ page, priv }) => ({ id: page.id, title: titleOf(page), private: priv }))
    .sort((x, y) => x.title.localeCompare(y.title));
  return respond(200, {
    schemaVersion: '1.0',
    user: { login: C.user || 'owner', displayName: 'Austin' },
    server: { contract: CONTRACT, gateway: C.gatewayVersion || 'unknown', time: new Date().toISOString(), timezone: 'Europe/London' },
    features: C.features, areas
  });
}

// ---- Formula text → contract values
function healthOf(s) {
  if (typeof s !== 'string' || !s.trim()) return null;
  for (const [re, val] of [[/on track/i, 'On Track'], [/slipping/i, 'Slipping'], [/at risk/i, 'At Risk'], [/failing/i, 'Failing'], [/ahead/i, 'On Track']]) if (re.test(s)) return val;
  warn('formula_unreadable', 'Health could not be read; shown without it');
  return null;
}
function weightsValidOf(goal, count, sum) {
  if (!count) return null;
  const f = v(goal, 'Weights Valid');
  if (typeof f === 'boolean') return f;
  if (typeof f === 'string' && f.trim()) {
    if (/✗|❌|⚠|invalid|not/i.test(f)) return false;
    if (/✓|✅|✔|valid|ok/i.test(f)) return true;
  }
  if (typeof sum === 'number') return sum === 100;
  warn('formula_unreadable', 'Weights Valid could not be read');
  return null;
}
function completionSourceOf(s, td) {
  if (td === null || td < 0) return 'no_tasks';
  if (typeof s !== 'string' || !s.trim()) return 'agrees';
  if (/no (estimated )?task/i.test(s)) return 'no_tasks';
  if (/disagree|differ|mismatch|⚠|≠/i.test(s)) return 'disagrees';
  return 'agrees';
}

// ---- Tasks (§7.1); the same object in /views/tasks and in goal detail openTasks
const OPEN = s => s !== 'Completed' && s !== 'Cancelled';
function taskObj(page, priv) {
  const status = text(page, 'Status') || 'Inbox';
  const actual = num(page, 'Actual Minutes');
  const blockers = rels(page, 'Blocked By').map(id => by.tasks.get(normId(id))).filter(b => b && OPEN(text(b, 'Status')));
  return {
    ref: refOfPage(page, priv), status,
    project: firstRef('projects', rels(page, 'Project')),
    milestone: firstRef('milestones', rels(page, 'Milestone'), priv),
    area: firstRef('areas', rels(page, 'Area')),
    estMinutes: num(page, 'Est. Minutes'), actualMinutes: actual === null ? null : Math.round(actual),
    energy: text(page, 'Energy'), dueDate: dateOf(page, 'Due Date'), scheduledFor: dateOf(page, 'Scheduled For'),
    deferCount: Math.max(0, Math.round(num(page, 'Defer Count') || 0)), createdBy: text(page, 'Created By'),
    blockedBy: blockers.map(b => relRef('tasks', b.id)).filter(Boolean),
    expected: { status, actualMinutes: actual === null ? null : Math.round(actual) }
  };
}
const TASK_ORDER = ['In Progress', 'Next', 'Scheduled', 'Waiting', 'Inbox', 'Deferred', 'Completed', 'Cancelled'];
const byTaskOrder = (a, b) => (TASK_ORDER.indexOf(a.status) - TASK_ORDER.indexOf(b.status))
  || String(a.scheduledFor || '9999').localeCompare(String(b.scheduledFor || '9999'))
  || String(a.dueDate || '9999').localeCompare(String(b.dueDate || '9999'))
  || String(a.ref.title).localeCompare(String(b.ref.title));

// ---- Goals (§6)
const PRIORITY = ['Critical', 'High', 'Medium', 'Low'];
function goalProgress(g, priv) {
  const status = text(g, 'Status');
  const active = status === 'Active';
  const count = num(g, 'Milestone Count') || 0;
  const weightSum = num(g, 'Weight Sum');
  const weightsValid = weightsValidOf(g, count, weightSum);
  if (weightsValid === false) warn('weights_invalid', `Milestone weights sum to ${weightSum === null ? '?' : fmtNum(weightSum)}, not 100`);
  const percent = weightsValid === true ? round(num(g, 'Progress %'), 1) : null;
  // Outcome (Progress Model §4.1): never Current Value
  const metric = text(g, 'Metric'), unit = text(g, 'Unit'), target = num(g, 'Target');
  const ov = num(g, 'Observed Value'), on = dateOf(g, 'Observed On');
  const amount = x => (x === null ? '?' : unit && /^[£$€]$/.test(unit) ? `${unit}${fmtNum(x)}` : `${fmtNum(x)}${unit ? ` ${unit}` : ''}`);
  let outcome;
  if (!metric) outcome = { state: 'no_metric', observed: null, label: 'No metric yet' };
  else if (ov !== null && on) {
    const src = /workflow/i.test(text(g, 'Observation Source') || '') ? 'workflow' : 'you';
    const verified = v(g, 'Observation Verified') === true;
    outcome = { state: 'observed', observed: { value: ov, on, evidence: text(g, 'Observation Evidence'), verified, source: src },
      label: `${metric} ${fmtNum(ov)} of ${amount(target)} (observed ${shortDate(on)}, ${verified ? 'verified' : src === 'you' ? 'you' : 'workflow'})` };
  } else outcome = { state: 'not_measured', observed: null, label: `${metric}: target ${amount(target)}, not measured yet${ov !== null ? ' (observed value has no date)' : ''}` };
  // Milestone measure against the time benchmark: Active goals only
  const expectedPct = num(g, 'Expected %');
  const benchmark = active && dateOf(g, 'Start Date') && expectedPct !== null
    ? { kind: 'time', percent: round(expectedPct, 1), label: `Time benchmark ${fmtNum(round(expectedPct, 1))} % (straight line from start to target date)` } : null;
  const variancePp = benchmark && percent !== null ? round(num(g, 'Variance pp'), 1) : null;
  const health = benchmark && percent !== null ? healthOf(v(g, 'Health')) : null;
  const htr = num(g, 'Hours To Recover');
  const recovery = health && variancePp !== null && variancePp < 0 && htr !== null && htr > 0 ? { hours: round(htr, 1), label: `about ${fmtH(htr)} h, estimated` } : null;
  // Scope (Progress Spec §3.4), hours-equivalent
  let scope = null;
  if (count > 0) {
    const known = v(g, 'Scope Known') === true;
    const banked = round(num(g, 'Scope Banked Hours') || 0, 2), done = round(num(g, 'Scope Done Hours') || 0, 2);
    const unest = Math.round(num(g, 'Scope Unknown Count') || 0);
    const total = known ? round(num(g, 'Scope Total Hours'), 2) : null;
    const remaining = known ? round(num(g, 'Scope Remaining Hours'), 2) : null;
    const more = unest ? ` + ${plural(unest, 'milestone')} not estimated` : '';
    scope = { unit: 'hours-equivalent', banked, provisional: round(Math.max(0, done - banked), 2), obsolete: round(num(g, 'Scope Obsolete Hours') || 0, 2),
      remaining, total, percent: known ? round(num(g, 'Scope Progress %'), 1) : null, unestimatedMilestones: unest,
      label: known ? `${fmtH(done)} h done (estimated) · ${fmtH(remaining || 0)} h to go${more}` : `Scope not estimated (${plural(unest || count, 'milestone')})`,
      note: 'Estimated work completed, not hours worked' };
  }
  const aCount = Math.round(num(g, 'Actual Count Logged') || 0);
  const aMin = aCount > 0 ? Math.round(num(g, 'Actual Minutes Logged') || 0) : null;
  const effort = { actualMinutes: aMin, tasksWithActual: aCount, tasksCompleted: null, label: aMin === null ? 'Nothing logged yet' : `${fmtMin(aMin)} logged` };
  const milestones = { authoritative: true, percent, weightSum: count ? weightSum : null, weightsValid, benchmark, variancePp, health, recovery };
  // Card (§6.1): the same values
  const secondary = !count ? { label: 'No milestones yet', milestonePercent: null, weightsValid: null }
    : weightsValid === false ? { label: `Milestone weights need fixing (sum ${weightSum === null ? '?' : fmtNum(weightSum)})`, milestonePercent: null, weightsValid: false }
    : status === 'Incubating' || status === 'Aspirational' ? { label: `${plural(count, 'milestone')} planned, not started`, milestonePercent: null, weightsValid }
    : { label: `Milestones ${percent === null ? '?' : fmtNum(percent)} %`, milestonePercent: percent, weightsValid };
  const cardHealth = !active ? null : !benchmark ? { value: null, basis: 'none', label: 'Health unknown until the goal has a start date' }
    : percent === null ? { value: null, basis: 'none', label: 'Health unknown until milestone weights sum to 100' }
    : { value: health, basis: 'time_benchmark', label: variancePp >= 0 ? 'Level with or ahead of the time benchmark' : `Behind the straight-line time benchmark by ${fmtNum(-variancePp)} points` };
  let planning = null;
  if (status === 'Incubating' || status === 'Aspirational') {
    const missing = [['Metric', metric], ['Unit', unit], ['Baseline', num(g, 'Baseline')], ['Target', target], ['Target Date', dateOf(g, 'Target Date')]].filter(([, x]) => x === null).map(([k]) => k);
    const ar = v(g, 'Admission Ready');
    planning = { admissionReady: typeof ar === 'boolean' ? ar : (typeof ar === 'string' && /ready/i.test(ar) && !/not|missing|✗/i.test(ar)) || (ar === null && missing.length === 0),
      missing, milestoneCount: count, canPlan: count === 0 };
  }
  return { outcome, milestones, scope, effort, card: { outcome: { state: outcome.state, label: outcome.label }, scope, secondary, health: cardHealth, lastChange: null, planning } };
}
const goalHead = (g, priv) => ({
  ref: refOfPage(g, priv), status: text(g, 'Status'), area: firstRef('areas', rels(g, 'Area')),
  outcomeType: text(g, 'Outcome Type'), priority: text(g, 'Priority'), targetDate: dateOf(g, 'Target Date')
});
const GOAL_ORDER = ['Active', 'Incubating', 'Aspirational', 'Achieved', 'Abandoned', 'Superseded'];

// ---- Decisions (§8.1)
const SEVERITY = ['Blocking', 'High', 'Medium', 'Low'];
function appliedStateOf(page) {
  const s = text(page, 'Status'), d = text(page, 'Your Decision');
  if (s === 'Applied') return 'applied';
  if (s === 'Decided') return 'recorded';
  if (s === 'Awaiting You' && d) return 'apply_failed';   // 04b returns a failed apply to Awaiting You with the decision kept
  return 'awaiting_answer';
}
const VERDICT = { achievable: 'Fits the target date', tight: 'Tight for the target date', unrealistic: 'Does not fit the target date', no_target_date: 'No target date yet', unknown: 'Capacity unknown' };
function planOf(page) {
  const raw = text(page, 'Plan JSON');
  if (!raw) return null;
  let p; try { p = JSON.parse(raw); } catch (e) { warn('formula_unreadable', 'A plan could not be read; open it in Notion'); return null; }
  const ms = Array.isArray(p.milestones) ? p.milestones : [];
  return { planId: String(p.plan_id || text(page, 'Plan ID') || ''), verdict: VERDICT[p.schedule && p.schedule.verdict] || null,
    milestones: ms.map(m => ({ sequence: Number(m.seq), title: String(m.name || ''), estHours: typeof m.est_hours === 'number' ? m.est_hours : null,
      weight: typeof m.weight === 'number' ? m.weight : null, targetDate: typeof m.target_date === 'string' ? m.target_date : null })).sort((a, b) => a.sequence - b.sequence) };
}
function decisionObj(page, priv) {
  const type = text(page, 'Type'), status = text(page, 'Status');
  const lvl = /^3/.test(text(page, 'Authority Level') || '') ? 3 : 2;
  const competing = text(page, 'Competing Items');
  return {
    ref: refOfPage(page, priv), type, severity: text(page, 'Severity'), authorityLevel: lvl, status,
    detected: dateOf(page, 'Detected') || day(page.created_time),
    affected: { goals: relRefs('goals', rels(page, 'Affected Goals')), projects: relRefs('projects', rels(page, 'Affected Projects')), areas: relRefs('areas', rels(page, 'Affected Areas')) },
    recommendation: text(page, 'Recommendation'), rationale: text(page, 'Rationale'), optionsAndCosts: text(page, 'Options & Costs'),
    competingItems: [], competingItemsText: competing,
    allowedAnswers: type === 'Plan Approval' ? ['Accepted', 'Modified', 'Rejected all'] : ['Accepted', 'Modified', 'Rejected all', 'Chose alternative'],
    plan: type === 'Plan Approval' ? planOf(page) : null,
    answer: { decision: text(page, 'Your Decision'), reasoning: text(page, 'Your Reasoning') },
    appliedState: appliedStateOf(page), expected: { status }
  };
}

// ---- Views
const envelope = (resource, data) => respond(200, { schemaVersion: '1.0', resource, generatedAt: new Date().toISOString(), sourceSyncedAt: readAt,
  stale: false, cacheAgeSeconds: 0, data, omitted: { sensitivityUnknown: omitted }, warnings });
const p = C.params || {};

if (C.kind === 'goals') {
  const want = p.status && p.status.length ? p.status : ['Aspirational', 'Incubating', 'Active'];
  const goals = visible('goals', [...by.goals.values()].filter(g => want.includes(text(g, 'Status')) && (!p.area || rels(g, 'Area').some(a => normId(a) === normId(p.area)))))
    .map(({ page, priv }) => ({ ...goalHead(page, priv), card: goalProgress(page, priv).card }))
    .sort((a, b) => (GOAL_ORDER.indexOf(a.status) - GOAL_ORDER.indexOf(b.status)) || ((PRIORITY.indexOf(a.priority) + 5) % 5 - (PRIORITY.indexOf(b.priority) + 5) % 5) || a.ref.title.localeCompare(b.ref.title));
  return envelope('goals', { goals });
}

if (C.kind === 'goalDetail') {
  const g = by.goals.get(normId(C.id));
  if (!g) return failure(404, 'not_found', 'Goal not found');
  const priv = privacyOf(g, 'goals');
  if (priv === null) return failure(404, 'not_found', 'Goal not found');   // fail closed: indistinguishable from absent
  const pr = goalProgress(g, priv);
  const msPages = [...by.milestones.values()].filter(m => rels(m, 'Goal').some(x => normId(x) === normId(g.id)));
  const milestones = msPages.map(m => {
    const status = text(m, 'Status') || 'Not Started';
    const cp = num(m, 'Completion %'), td = num(m, 'Task-Derived %'), est = num(m, 'Est. Hours');
    const bankedHours = num(m, 'Banked Hours'), obsoleteHours = num(m, 'Obsolete Hours');
    const check = text(m, 'Banking Check');
    const size = num(m, 'Scope Size Hours');
    const state = v(m, 'Is Banked') === true ? 'banked' : (check && /reopened/i.test(check)) ? 'reopened' : size === null ? 'unestimated' : 'provisional';
    return {
      ref: refOfPage(m, priv), sequence: num(m, 'Sequence') === null ? null : Math.round(num(m, 'Sequence')), weight: num(m, 'Weight'),
      definitionOfDone: text(m, 'Definition of Done'), status, completionPercent: cp, taskDerivedPercent: td,
      completionSource: completionSourceOf(v(m, 'Completion Source'), td), estHours: est, targetDate: dateOf(m, 'Target Date'),
      rewardWorthy: v(m, 'Reward-worthy') === true,
      banking: { state, bankedHours, bankedOn: dateOf(m, 'Banked On'), obsoleteHours, scopeSizeHours: size, scopeDoneHours: num(m, 'Scope Done Hours'), check },
      expected: { status, completionPercent: cp, estHours: est, bankedHours, obsoleteHours }
    };
  }).sort((a, b) => (a.sequence ?? 999) - (b.sequence ?? 999));
  const projectIds = new Set(rels(g, 'Projects').map(normId));
  const msIds = new Set(msPages.map(m => normId(m.id)));
  const openTasks = visible('tasks', [...by.tasks.values()].filter(t => OPEN(text(t, 'Status'))
    && (rels(t, 'Milestone').some(x => msIds.has(normId(x))) || rels(t, 'Project').some(x => projectIds.has(normId(x))))))
    .map(({ page, priv: tp }) => taskObj(page, tp)).sort(byTaskOrder);
  const dqRows = [...by.dq.values()].filter(r => text(r, 'Type') === 'Plan Approval' && rels(r, 'Affected Goals').some(x => normId(x) === normId(g.id)))
    .sort((a, b) => String(b.created_time).localeCompare(String(a.created_time)));
  let planApproval = null;
  if (dqRows.length) { const rp = privacyOf(dqRows[0], 'dq'); if (rp !== null) planApproval = { ref: refOfPage(dqRows[0], rp), type: 'Plan Approval', appliedState: appliedStateOf(dqRows[0]) }; }
  return envelope(`goals/${g.id}`, {
    goal: { ...goalHead(g, priv), secondaryAreas: relRefs('areas', rels(g, 'Secondary Areas')), metric: text(g, 'Metric'), unit: text(g, 'Unit'),
      baseline: num(g, 'Baseline'), target: num(g, 'Target'), startDate: dateOf(g, 'Start Date'), loadType: text(g, 'Load Type'),
      // For outcome.observe compare-and-set (contract 1.2): the raw observed value and date, whatever the outcome state.
      expected: { observedValue: num(g, 'Observed Value'), observedOn: dateOf(g, 'Observed On') } },
    progress: { outcome: pr.outcome, milestones: pr.milestones, scope: pr.scope, effort: pr.effort, display: null, lastChange: null, historyFrom: null },
    milestones, projects: relRefs('projects', rels(g, 'Projects')), openTasks, planApproval
  });
}

if (C.kind === 'tasks') {
  const want = p.status || [];
  let list = visible('tasks', [...by.tasks.values()]).map(({ page, priv }) => taskObj(page, priv));
  if (want.length) list = list.filter(t => want.includes(t.status));
  else list = list.filter(t => t.status !== 'Cancelled');
  if (p.scheduledFor) list = list.filter(t => t.scheduledFor === p.scheduledFor);
  if (p.project) list = list.filter(t => t.project && normId(t.project.id) === normId(p.project));
  if (p.milestone) list = list.filter(t => t.milestone && normId(t.milestone.id) === normId(p.milestone));
  if (p.area) list = list.filter(t => t.area && normId(t.area.id) === normId(p.area));
  list.sort(byTaskOrder);
  const start = p.cursor || 0, limit = p.limit || 100;
  const pageOut = list.slice(start, start + limit);
  return envelope('tasks', { tasks: pageOut, nextCursor: start + limit < list.length ? String(start + limit) : null });
}

if (C.kind === 'projects') {
  const ORDER = ['Active', 'Blocked', 'Stalled', 'Incubating', 'Paused'];
  const projects = visible('projects', [...by.projects.values()]).map(({ page, priv }) => {
    const on = dateOf(page, 'Last Activity');
    const d = num(page, 'Days Since Activity');
    const daysAgo = on && d !== null ? Math.max(0, Math.round(d)) : null;
    const band = daysAgo === null ? 'unknown' : daysAgo > 21 ? 'stalled' : daysAgo > 10 ? 'going_quiet' : 'recent';
    const doneM = num(page, 'Est. Minutes Done'), totalM = num(page, 'Est. Minutes Total');
    const unest = Math.round(num(page, 'Unestimated Tasks') || 0);
    const hrs = m => fmtNum(round((m || 0) / 60, 1));
    return {
      ref: refOfPage(page, priv), status: text(page, 'Status'), goal: firstRef('goals', rels(page, 'Goal')),
      nextAction: firstRef('tasks', rels(page, 'Next Action')), targetDate: dateOf(page, 'Target Date'),
      lastRecordedActivity: { on, daysAgo, band, label: daysAgo === null ? 'Last recorded activity: none recorded' : `Last recorded activity: ${daysAgo === 0 ? 'today' : daysAgo === 1 ? '1 day ago' : `${daysAgo} days ago`}` },
      plannedWork: { doneMinutes: doneM, totalMinutes: totalM, unestimatedTasks: unest, excludesCancelled: true, openTasks: Math.round(num(page, 'Open Task Count') || 0),
        label: `Planned work so far: ${hrs(doneM)} h of ${hrs(totalM)} h${unest ? ` · ${plural(unest, 'task')} without an estimate` : ''}` }
    };
  }).sort((a, b) => (ORDER.indexOf(a.status) - ORDER.indexOf(b.status)) || a.ref.title.localeCompare(b.ref.title));
  return envelope('projects', { projects });
}

if (C.kind === 'decisions') {
  const decisions = visible('dq', [...by.dq.values()]).map(({ page, priv }) => decisionObj(page, priv))
    .sort((a, b) => ((a.status === 'Awaiting You' ? 0 : 1) - (b.status === 'Awaiting You' ? 0 : 1)) || ((SEVERITY.indexOf(a.severity) + 5) % 5 - (SEVERITY.indexOf(b.severity) + 5) % 5) || String(b.detected).localeCompare(String(a.detected)));
  return envelope('decisions', { decisions });
}

if (C.kind === 'inbox') {
  const NEEDS = ['Ambiguous Match', 'Extraction Failed', 'Unclear'];
  const items = visible('inbox', [...by.inbox.values()]).map(({ page, priv }) => {
    const type = text(page, 'Type'), status = text(page, 'Status');
    const mentions = Math.max(0, Math.round(num(page, 'Mention Count') || 0));
    const signal = v(page, 'Promotion Signal');   // a display formula ("1 mention", "— Handled"); passed on only when it fires (3+)
    return {
      ref: refOfPage(page, priv), type, status, suggestedAction: text(page, 'Suggested Action'), suggestedArea: firstRef('areas', rels(page, 'Suggested Area')),
      mentionCount: mentions, promotionSignal: mentions >= 3 && typeof signal === 'string' && signal.trim() ? signal.trim() : null, confidence: num(page, 'Confidence'),
      detail: text(page, 'Detail'), evidence: text(page, 'Evidence'), sourceConversation: null,
      created: dateOf(page, 'Created') || day(page.created_time), needsYou: status === 'New' && (NEEDS.includes(type) || mentions >= 3), expected: { status }
    };
  }).sort((a, b) => (Number(b.needsYou) - Number(a.needsYou)) || String(b.created).localeCompare(String(a.created)));
  return envelope('inbox', { needsYouCount: items.filter(i => i.needsYou).length, items });
}

return failure(404, 'not_found', 'No such resource');
