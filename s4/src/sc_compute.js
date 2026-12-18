// sub_scope_command · Compute write. Read → compare expected → preconditions → write plan → event (Progress Spec §6.3).
const C = $('Route').first().json;
const isGoal = C.command === 'outcome.observe';
const chk = checkPage($input.first().json, isGoal ? DS.goals : DS.milestones, C.request_id, isGoal ? 'goal' : 'milestone');
const stop = res => [{ json: { write: false, result: Object.assign(res, { warnings: (C.warnings || []).concat(res.warnings || []) }) } }];
if (chk.error) return stop(chk.error);
const page = chk.page;
const r = baseResult(C.request_id);
r.entity = { id: page.id, title: titleOf(page.properties), url: page.url };
const NEED = isGoal ? GS : { status: MS.status, estHours: MS.estHours, completionPct: MS.completionPct, bankedHours: MS.bankedHours,
  obsoleteHours: MS.obsoleteHours, scopeNote: MS.scopeNote, goal: MS.goal, ...(C.command === 'milestone.useTaskDerived' ? { taskDerived: MS.taskDerived } : {}) };
const { cur, missing } = readFields(page, NEED);
if (missing.length) return stop(Object.assign(r, { status: 'failed', code: 'schema_mismatch', warnings: ['missing: ' + missing.join(', ')] }));
const EXP = isGoal ? { observedValue: 'observedValue', observedOn: 'observedOn' }
  : { status: 'status', estHours: 'estHours', bankedHours: 'bankedHours', completionPercent: 'completionPct', obsoleteHours: 'obsoleteHours' };
if (C.expected) {
  const diff = Object.keys(C.expected).filter(k => !same(cur[EXP[k]], C.expected[k]));
  if (diff.length) {
    const current = {}; for (const k of Object.keys(C.expected)) current[k] = cur[EXP[k]] === undefined ? null : cur[EXP[k]];
    return stop(Object.assign(r, { status: 'conflict', code: 'stale', current, warnings: ['changed since read: ' + diff.join(', ')] }));
  }
}
const a = C.args, reason = C.reason, d = shortDate(C.today);
const refuse = why => stop(Object.assign(r, { status: 'rejected', code: 'validation_failed', warnings: [why] }));
const banked = cur.bankedHours !== null && cur.bankedHours !== undefined;
const obsoleteValue = cur.obsoleteHours === null || cur.obsoleteHours === undefined ? 0 : cur.obsoleteHours;
const isBanked = cur.status === 'Done' && banked;
let values, kind, field = null, note = null;
switch (C.command) {
  case 'milestone.reopen':
    if (cur.status !== 'Done') return refuse('milestone is not Done');
    values = { status: 'In Progress', completionPct: a.completionPercent }; kind = 'reopened'; break;
  case 'milestone.setCompletion':
    if (cur.status === 'Done') return refuse('milestone is Done: reopen it instead');
    if (cur.completionPct !== null && a.percent < cur.completionPct && !reason)
      return stop(Object.assign(r, { status: 'rejected', code: 'reason_required', warnings: ['a reason is required when lowering Completion %'] }));
    values = { completionPct: a.percent }; kind = 'completion_changed'; field = 'completionPct'; break;
  case 'milestone.useTaskDerived':
    if (cur.status === 'Done') return refuse('milestone is Done');
    if (!isNum(cur.taskDerived) || cur.taskDerived < 0 || cur.taskDerived > 100) return refuse('Task-Derived % is not available for this milestone (no estimated tasks)');
    values = { completionPct: Math.round(cur.taskDerived * 10) / 10 }; kind = 'completion_changed'; field = 'completionPct';
    note = 'Accepted task-derived %'; break;
  case 'milestone.reviseEstimate':
    values = { estHours: a.estHours }; kind = 'estimate_revised'; field = 'estHours';
    if (banked) note = 'Banked hours unchanged'; break;
  case 'scope.markObsolete':
    if (!isBanked) return refuse('only a banked milestone can have obsolete hours');
    if (obsoleteValue + a.hours > cur.bankedHours + 1e-9)
      return refuse(`obsolete would be ${fmtH(obsoleteValue + a.hours)} h, more than the ${fmtH(cur.bankedHours)} h banked`);
    values = { obsoleteHours: Math.round((obsoleteValue + a.hours) * 100) / 100,
               scopeNote: `Obsolete ${fmtH(obsoleteValue + a.hours)} h of ${fmtH(cur.bankedHours)} h banked (${d})` };
    kind = 'obsolete_adjusted'; field = 'obsoleteHours'; break;
  case 'scope.correctBanked':
    if (!banked) return refuse('milestone has no banked hours');
    if (a.bankedHours + 1e-9 < obsoleteValue) return refuse(`banked hours cannot be below the ${fmtH(obsoleteValue)} h already obsolete`);
    values = { bankedHours: a.bankedHours, scopeNote: `Banked hours corrected ${fmtH(cur.bankedHours)} → ${fmtH(a.bankedHours)} h (${d})` };
    kind = 'banked_corrected'; field = 'bankedHours'; break;
  case 'outcome.observe':
    values = { observedValue: a.value, observedOn: a.observedOn, evidence: a.evidence, obsSource: 'You', obsVerified: false };
    kind = 'outcome_observed'; break;
}
const map = isGoal ? GS : MS;
// Nothing to change: report the current state as verified, write nothing, record nothing
const changing = Object.keys(values).filter(k => k !== 'scopeNote' && !same(cur[k], values[k]));
if (!changing.length) {
  const w0 = buildWrite(map, values, null);
  return stop(Object.assign(r, { status: 'applied', verified: true, verifiedWhat: describeWritten(isGoal ? 'Goal' : 'Milestone', w0.written), warnings: ['no_change'] }));
}
const fault = C.test_fault === 'write_property' ? Object.keys(values)[0] : null;
const w = buildWrite(map, values, fault);
const before = {}, after = {};
for (const x of w.written) if (x.key !== 'scopeNote') { before[x.key] = cur[x.key] === undefined ? null : cur[x.key]; after[x.key] = x.value; }
const ev = { kind, source: C.source, actor: 'owner', goal_id: isGoal ? page.id : ((cur.goal || [])[0] || null), milestone_id: isGoal ? null : page.id,
  field, before, after, reason, note, request_id: C.request_id, is_test: C.is_test };
r.warnings = C.warnings || [];
return [{ json: { write: true, page_id: page.id, body: { properties: w.properties }, written: w.written, event: ev, label: isGoal ? 'Goal' : 'Milestone', result: r } }];
