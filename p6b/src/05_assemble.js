// Node: Assemble review (07_weekly_review) — Code. The stored review (what the app shows), the numbers kept in
// `facts` (ids and numbers only, no titles), the Notion Reviews row (Type Weekly) and the Postgres parameters.
const ctx = $('Context').first().json;
const F = $('Build facts').first().json;
const V = ($('Validate (retry)').isExecuted ? $('Validate (retry)') : $('Validate')).first().json;
const m = V.review;
const ref = k => (F.refs[k] ? { id: F.refs[k].id, title: F.refs[k].title, url: F.refs[k].url, private: F.refs[k].private } : null);
const QUESTIONS = [['happened', 'What happened?'], ['progressed', 'What progressed?'], ['didnt', 'What didn’t?'], ['why', 'Why?'], ['atRisk', 'Which goals are at risk?'],
  ['stop', 'What should be stopped?'], ['start', 'What should be started?'], ['carryForward', 'What carries forward?'], ['commitments', 'What commitments are outstanding?'],
  ['capacity', 'What does next week have capacity for?']];
const listFor = k => (['stop', 'start', 'carryForward'].includes(k) ? (m[k] || []).map(x => ({ ref: ref(x.key), reason: x.reason })).filter(x => x.ref) : []);
const now = new Date().toISOString();
const h = F.happened, w = F.why;
const review = {
  schemaVersion: '1.0', weekStart: F.weekStart, weekEnd: F.weekEnd, generatedAt: now, source: V.source, promptVersion: ctx.prompt_version,
  lead: m.lead,
  sections: QUESTIONS.map(([k, q], i) => ({ n: i + 1, key: k, question: q, answer: (m.answers || {})[k] || '', items: listFor(k) })),
  recommendations: (m.recommendations || []).slice(0, 3).map(r => ({ text: r.text, refs: (r.keys || []).map(ref).filter(Boolean) })),
  numbers: {
    tasksCompleted: h.tasks, minutesLogged: h.actualMinutes, tasksWithMinutes: h.withMinutes, minutesEstimated: h.estMinutes,
    maintenanceMinutes: h.maintenanceMinutes, advancementMinutes: h.advancementMinutes, milestonesDone: h.milestones.length,
    hoursByArea: h.byArea.map(a => ({ area: a.area, tasks: a.tasks, minutes: a.actualMinutes })),
    planned: F.plannedRows, done: F.doneRows, classes: { failure: w.failure, reprioritisation: w.reprioritisation, badPlanning: w.bad_planning, avoidance: w.avoidance, unreviewed: w.unreviewed, pending: w.pending },
    goals: F.goals.map(g => ({ ref: ref(g.key), status: g.status, health: g.health, variancePp: g.variancePp, progressPct: g.progressNow, progressDeltaPp: g.progressDelta, atRisk: g.atRisk, weeksAtRisk: g.weeksAtRisk })),
    nextWeek: { capacityMinutes: F.capacity.known ? F.capacity.minutes : null, deepMinutes: F.capacity.known ? F.capacity.deepMinutes : null, plannedMinutes: F.nextWeek.minutes,
      carriedMinutes: F.nextWeek.carriedMinutes, overMinutes: F.nextWeek.overMinutes, freeMinutes: F.nextWeek.freeMinutes, unknownEstimates: F.nextWeek.unknownEstimates, commitmentsDue: F.nextWeek.commitmentsDue },
    drift: { enough: F.drift.enough, weeksWithData: F.drift.weeksWithData, note: F.drift.note, trackedMinutes: F.drift.trackedMinutes,
      rows: F.drift.listed.map(r => ({ area: r.area, sharePct: r.sharePct, targetPct: r.targetPct, deviationPp: r.deviationPp, belowMinimum: r.belowMinimum, aboveMaximum: r.aboveMaximum })) },
    calibration: F.calibration, decisionsWaiting: F.decisionsWaiting,
  },
  privateIncluded: F.privateCount, omitted: { sensitivityUnknown: F.omitted }, warnings: F.warnings, errors: V.errors.length ? V.errors.length : 0,
};
// facts: ids and numbers only (no titles, no model text)
const idOf = k => (F.refs[k] ? F.refs[k].id : null);
const facts = {
  atRisk: F.goals.filter(g => g.atRisk).map(g => g.id), goals: F.goals.map(g => ({ id: g.id, status: g.status, variancePp: g.variancePp, progressPct: g.progressNow, progressDeltaPp: g.progressDelta, weeksAtRisk: g.weeksAtRisk })),
  completed: h.completed.map(c => ({ id: idOf(c.key), actualMinutes: c.actualMinutes, estMinutes: c.estMinutes })),
  missed: F.missed.map(x => ({ id: idOf(x.key), days: x.days, classes: x.classes, deferCount: x.deferCount })),
  why: w, planned: F.plannedRows, done: F.doneRows, nextWeek: { ...F.nextWeek, tasks: F.nextWeek.tasks.map(t => ({ id: idOf(t.key), minutes: t.minutes, carried: t.carried })) },
  capacity: { known: F.capacity.known, minutes: F.capacity.minutes, deepMinutes: F.capacity.deepMinutes },
  drift: { ...F.drift, listed: F.drift.listed }, calibration: F.calibration, source: V.source, attempts: V.attempts, validationErrors: V.errors.length,
};

// ---- Notion Reviews row (Type Weekly). Private titles can appear in the model's text, so the row is Private when the
// review included any private record (fail closed).
const rt = s => (s ? (String(s).match(/[\s\S]{1,1900}/g) || []).slice(0, 2).map(c => ({ type: 'text', text: { content: c } })) : []);
const lines = xs => xs.filter(Boolean).join('\n');
const notTitle = k => (F.refs[k] && !F.refs[k].private ? F.refs[k].title : null);
const allocatableHrs = F.capacity.known ? round(F.capacity.minutes / 60, 1) : null;
const props = {
  Title: { title: rt(`Weekly review ${F.weekStart} to ${F.weekEnd}`) }, Type: { select: { name: 'Weekly' } }, Date: { date: { start: F.weekStart, end: F.weekEnd } },
  Planned: { number: F.plannedRows }, Completed: { number: h.tasks }, Deferred: { number: F.missed.length },
  'Count — Failure': { number: w.failure }, 'Count — Reprioritisation': { number: w.reprioritisation }, 'Count — Bad Planning': { number: w.bad_planning }, 'Count — Avoidance': { number: w.avoidance },
  'Tracked Hrs': { number: round(h.actualMinutes / 60, 1) }, 'Allocatable Hrs': { number: allocatableHrs },
  'Hours By Area': { rich_text: rt(h.byArea.map(a => `${a.area}: ${fmtNum(round(a.actualMinutes / 60, 1))} h (${a.tasks} task${a.tasks === 1 ? '' : 's'})`).join('\n')) },
  Wins: { rich_text: rt(lines([`${h.tasks} tasks completed, ${fmtNum(round(h.actualMinutes / 60, 1))} h logged`, ...h.milestones.map(x => x.title ? `Milestone: ${x.title}` : null)])) },
  Misses: { rich_text: rt(lines(F.missed.map(x => notTitle(x.key) ? `- ${notTitle(x.key)} (${x.days} day${x.days === 1 ? '' : 's'})` : null)) + (F.missed.some(x => !notTitle(x.key)) ? `\n- ${F.missed.filter(x => !notTitle(x.key)).length} private task(s)` : '')) },
  'Root Cause': { rich_text: rt((m.answers || {}).why || '') },
  Recommendations: { rich_text: rt(lines((m.recommendations || []).slice(0, 3).map((r, i) => `${i + 1}. ${r.text}`))) },
  'Allocation Drift': { rich_text: rt(F.drift.enough ? F.drift.listed.map(r => `${r.area}: ${r.sharePct} % vs ${r.targetPct} % (${r.deviationPp >= 0 ? '+' : ''}${r.deviationPp})`).join('\n') || 'Within 5 points everywhere' : F.drift.note) },
  'Next Period Priorities': { rich_text: rt(lines([...(m.carryForward || []), ...(m.start || [])].map(x => notTitle(x.key) ? `- ${notTitle(x.key)}` : null))) },
  Escalations: { rich_text: rt(lines(F.goals.filter(g => g.weeksAtRisk >= 3).map(g => notTitle(g.key) ? `${notTitle(g.key)}: at risk ${g.weeksAtRisk} weeks` : 'A private goal: at risk 3+ weeks'))) },
  'Constrained Week': { checkbox: !!F.nextWeek.overMinutes },
  Sensitivity: { select: { name: F.privateCount ? 'Private' : 'Normal' } },
};
const existing = F.existing && F.existing.notion_page_id ? F.existing.notion_page_id : null;
return [{ json: {
  writes_on: ctx.writes_on, writes_blocked: ctx.writes_blocked, source: V.source, attempts: V.attempts, errors: V.errors,
  review, facts,
  params: [ctx.user_id, F.weekStart, F.weekEnd, ctx.run_kind, V.source, V.source === 'model' ? ctx.model.name : '', ctx.prompt_version, JSON.stringify(review), JSON.stringify(facts)],
  notion: existing
    ? { method: 'PATCH', url: `https://api.notion.com/v1/pages/${existing}`, body: { properties: props } }
    : { method: 'POST', url: 'https://api.notion.com/v1/pages', body: { parent: { type: 'data_source_id', data_source_id: ctx.dataSources.reviews }, properties: props } },
  summary: { tasksCompleted: h.tasks, minutesLogged: h.actualMinutes, planned: F.plannedRows, missed: F.missed.length, atRisk: F.goals.filter(g => g.atRisk).length,
    recommendations: review.recommendations.length, driftEnough: F.drift.enough, capacityKnown: F.capacity.known, omitted: F.omitted, privateIncluded: F.privateCount },
} }];
