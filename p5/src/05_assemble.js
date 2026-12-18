// Node: Assemble briefing — Code. The /views/today payload (contract 1.5) as it will be stored in
// lifeos.briefings, the inputs snapshot (ids, scores, capacity; no titles), the tasks that would get
// Scheduled For = today, and a summary without any record text (what Claude reads on test runs).
const ctx = $('Context').first().json;
const C = $('Build candidates').first().json;
const V = $input.first().json;
if (!V || V.final !== true || !V.choice) fail('no final choice reached Assemble (wiring)');
const byKey = new Map(C.pool.map(c => [c.key, c]));
const goalOf = new Map(C.goals.map(g => [g.key, g]));
const clean = s => String(s || '').replace(/\s+/g, ' ').replace(/!/g, '.').trim().slice(0, 240);

const goalBrief = c => { const g = c.goalKey ? goalOf.get(c.goalKey) : null; return g ? { ref: g.ref, health: g.health } : null; };
const topPicked = V.choice.top.map(t => ({ t, c: byKey.get(t.key) })).filter(x => x.c);
const top = topPicked.map(({ t, c }, i) => ({ rank: i + 1, task: c.task, goal: goalBrief(c), reason: clean(t.reason), score: c.score }));
const topIds = new Set(top.map(t => normId(t.task.ref.id)));
const ORDER = Object.keys(REASONS);
const deferred = V.choice.deferred.map(d => ({ d, c: byKey.get(d.key) })).filter(x => x.c && !topIds.has(normId(x.c.id)))
  .sort((a, b) => ORDER.indexOf(a.d.reason_code) - ORDER.indexOf(b.d.reason_code) || b.c.score - a.c.score)
  .map(({ d, c }) => ({ task: c.task, goal: goalBrief(c), reasonCode: d.reason_code, reasonLabel: REASONS[d.reason_code], reason: clean(d.reason), score: c.score }));
const topMin = topPicked.reduce((s, x) => s + x.c.fitMinutes, 0);

const cap = C.capacity;
const generatedAt = new Date().toISOString();
const briefing = {
  schemaVersion: '1.0',
  date: C.today,
  generatedAt,
  title: `${longDate(C.today)}`,
  capacity: { availableMinutes: cap.availableMinutes, deepMinutes: cap.deepMinutes, known: cap.known, basis: cap.basis, label: cap.label },
  load: { plannedMinutes: C.load.plannedMinutes, overMinutes: C.load.overMinutes, markedTasks: C.load.markedTasks,
    consideredTasks: C.load.consideredTasks, consideredMinutes: C.load.consideredMinutes, liveTasks: C.load.liveTasks,
    topMinutes: topMin, label: C.load.label },
  top, deferred,
  observation: V.choice.observation && V.choice.observation.trim() ? clean(V.choice.observation) : null,
  goals: C.goalLines,
  commitmentsDue: C.commitmentsDue,
  decisionsWaiting: C.decisionsWaiting,
  reward: C.reward,
  privateOmitted: C.counts.privateCount,   // what an email (outside the PWA) leaves out: shown there as a count
  source: V.source,                         // 'model' or 'code' (fallback / nothing to decide)
  omitted: { sensitivityUnknown: C.counts.omittedUnknown + C.counts.goalsOmitted + C.counts.commitmentsOmitted },
  warnings: C.warnings,
};

const inputs = {
  lib: ctx.lib, prompt_version: ctx.prompt_version, run_kind: ctx.run_kind, as_of_override: ctx.as_of_override,
  capacity: { profile: cap.profile, dayType: cap.dayType, availableMinutes: cap.availableMinutes, deepMinutes: cap.deepMinutes },
  pool: C.pool.map(c => ({ key: c.key, id: c.id, score: c.score, components: c.components, fitMinutes: c.fitMinutes, blocked: c.blocked, markedToday: c.markedToday })),
  counts: C.counts, model: { attempts: V.attempts, errors: V.errors },
};

const deferredBy = {}; deferred.forEach(d => { deferredBy[d.reasonCode] = (deferredBy[d.reasonCode] || 0) + 1; });
const summary = {
  date: C.today, weekday: C.weekday, run_kind: ctx.run_kind, as_of_override: ctx.as_of_override,
  capacity: { known: cap.known, availableMinutes: cap.availableMinutes, deepMinutes: cap.deepMinutes, dayType: cap.dayType },
  load: { markedTasks: C.load.markedTasks, plannedMinutes: C.load.plannedMinutes, overMinutes: C.load.overMinutes },
  pool: { tasks: C.pool.length, minutes: C.load.consideredMinutes, blocked: C.pool.filter(c => c.blocked).length,
    unknownEstimates: C.pool.filter(c => c.task.estMinutes === null).length, exceedsCapacity: cap.known ? C.load.consideredMinutes > cap.availableMinutes : null },
  top: { count: top.length, minutes: topMin, keys: V.choice.top.map(t => t.key), scores: top.map(t => t.score) },
  deferred: { count: deferred.length, byReason: deferredBy, everyOneHasReason: deferred.every(d => d.reasonCode && d.reason.length >= 10) },
  source: V.source, attempts: V.attempts, validationErrors: V.errors.length, firstErrors: V.errors.slice(0, 6),
  counts: C.counts, goals: C.goalLines.length, commitmentsDue: C.commitmentsDue.length, decisionsWaiting: C.decisionsWaiting.count,
  reward: C.reward !== null, observation: briefing.observation !== null, warnings: C.warnings.map(w => w.code),
  writes: ctx.writes, writesBlocked: ctx.writes_blocked,
};

return [{ json: {
  user_id: ctx.user_id, briefing_date: C.today, run_kind: ctx.run_kind,
  model: V.source === 'model' ? ctx.model.name : null, prompt_version: ctx.prompt_version,
  briefing, inputs, scheduled_ids: top.map(t => t.task.ref.id), summary,
  writes_on: ctx.writes.storeBriefing === true, set_scheduled_for: ctx.writes.setScheduledFor === true,
} }];
