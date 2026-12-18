// sub_scope_command · Route. A request_id already in planning_events means this command was applied: replay, write nothing.
const C = $('Check command').first().json;
if (C.route === 'reject') return [{ json: { route: 'reject', result: C.result } }];
const rows = $input.all().map(i => i.json || {});
const failed = rows.some(r => r.error);
const hits = rows.filter(r => r.event_id);
if (hits.length) return [{ json: { route: 'replay', result: Object.assign(baseResult(C.request_id), {
  status: hits.some(h => h.kind === 'explanation_added') ? 'recorded' : 'applied', replayed: true,
  events: hits.map(h => h.event_id), warnings: ['replayed: this request was already applied; nothing written'] }) } }];
return [{ json: Object.assign({}, C, { warnings: failed ? ['replay_check_unavailable'] : [] }) }];
