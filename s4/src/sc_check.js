// sub_scope_command · Check command. Validates the call (Progress Spec §6.3, contract §11) and picks a route.
// Input { user_id, command, args, expected?, reason?, request_id, source?, is_test?, test_fault?, today? }
const inp = $input.first().json;
const isTest = inp.is_test === true;
const today = (isTest && isDate(inp.today)) ? inp.today : londonToday();
const requestId = isUuid(inp.request_id) ? inp.request_id : null;
const out = { user_id: inp.user_id, command: inp.command, args: inp.args || {}, expected: inp.expected || null,
  reason: typeof inp.reason === 'string' ? inp.reason : null, request_id: requestId,
  source: inp.source || 'pwa', is_test: isTest, test_fault: isTest ? (inp.test_fault || null) : null, today,
  route: null, page_id: null, result: null,
  replay_sql: 'SELECT NULL::text AS event_id, NULL::text AS kind WHERE false', find_sql: null };
const reject = (code, why) => { out.route = 'reject'; out.result = Object.assign(baseResult(requestId), { status: 'rejected', code, warnings: [why] }); return [{ json: out }]; };
if (typeof inp.user_id !== 'string' || !inp.user_id.trim()) throw new Error('sub_scope_command: user_id is required');
if (!requestId) return reject('invalid_args', 'request_id must be a uuid');
if (!['pwa', 'manual_test'].includes(out.source)) return reject('invalid_args', 'source not allowed');
const a = out.args;
if (typeof a !== 'object' || Array.isArray(a)) return reject('invalid_args', 'args must be an object');
if (inp.reason != null && typeof inp.reason !== 'string') return reject('invalid_args', 'reason must be text');
if (out.reason !== null && out.reason.length > 500) return reject('invalid_args', 'reason is over 500 characters');
const hasReason = out.reason !== null && out.reason.trim().length > 0;
if (!hasReason) out.reason = null;
const MCMD = ['milestone.complete', 'milestone.reopen', 'milestone.setCompletion', 'milestone.useTaskDerived', 'milestone.reviseEstimate', 'scope.markObsolete', 'scope.correctBanked'];
const ALL = MCMD.concat(['outcome.observe', 'change.explain']);
if (!ALL.includes(inp.command)) return reject('command_unavailable', 'unknown command ' + inp.command);
const NEEDS_REASON = ['milestone.reopen', 'milestone.reviseEstimate', 'scope.markObsolete', 'scope.correctBanked', 'change.explain'];
const pct = v => isNum(v) && v >= 0 && v <= 99;
if (MCMD.includes(inp.command) && !isUuid(a.milestoneId)) return reject('invalid_args', 'args.milestoneId must be a uuid');
switch (inp.command) {
  case 'milestone.reopen': if (!pct(a.completionPercent)) return reject('invalid_args', 'args.completionPercent must be 0-99'); break;
  case 'milestone.setCompletion': if (!pct(a.percent)) return reject('invalid_args', 'args.percent must be 0-99'); break;
  case 'milestone.reviseEstimate': if (!isNum(a.estHours) || a.estHours <= 0 || a.estHours > 1000) return reject('invalid_args', 'args.estHours must be above 0'); break;
  case 'scope.markObsolete': if (!isNum(a.hours) || a.hours <= 0) return reject('invalid_args', 'args.hours must be above 0'); break;
  case 'scope.correctBanked': if (!isNum(a.bankedHours) || a.bankedHours < 0) return reject('invalid_args', 'args.bankedHours must be 0 or more'); break;
  case 'outcome.observe':
    if (!isUuid(a.goalId)) return reject('invalid_args', 'args.goalId must be a uuid');
    if (!isNum(a.value) || a.value < 0) return reject('invalid_args', 'args.value must be 0 or more');
    if (!isDate(a.observedOn) || a.observedOn > today) return reject('invalid_args', 'args.observedOn must be a date no later than today');
    if (typeof a.evidence !== 'string' || !a.evidence.trim() || a.evidence.length > 2000) return reject('invalid_args', 'args.evidence is required');
    break;
  case 'change.explain': if (!isUuid(a.eventId)) return reject('invalid_args', 'args.eventId must be a uuid'); break;
}
if (NEEDS_REASON.includes(inp.command) && !hasReason) return reject('reason_required', 'a reason is required for ' + inp.command);
if (out.expected !== null) {
  if (typeof out.expected !== 'object' || Array.isArray(out.expected)) return reject('invalid_args', 'expected must be an object');
  const allowed = inp.command === 'outcome.observe' ? ['observedValue', 'observedOn'] : (inp.command === 'change.explain' ? [] : ['status', 'estHours', 'bankedHours', 'completionPercent', 'obsoleteHours']);
  const unknown = Object.keys(out.expected).filter(k => !allowed.includes(k));
  if (unknown.length) return reject('invalid_args', 'unknown expected field: ' + unknown.join(', '));
}
const q = s => "'" + String(s).replace(/'/g, "''") + "'";
out.replay_sql = `SELECT event_id::text AS event_id, kind FROM planning_events WHERE user_id = ${q(inp.user_id)} AND request_id = ${q(requestId)} ORDER BY occurred_at`;
if (inp.command === 'milestone.complete') { out.route = 'complete'; out.page_id = a.milestoneId; }
else if (inp.command === 'change.explain') {
  out.route = 'explain';
  out.find_sql = `SELECT event_id::text AS event_id, user_id, kind, reason, goal_id::text AS goal_id, milestone_id::text AS milestone_id, is_test FROM planning_events WHERE event_id = ${q(a.eventId)}`;
} else { out.route = 'page'; out.page_id = inp.command === 'outcome.observe' ? a.goalId : a.milestoneId; }
return [{ json: out }];
