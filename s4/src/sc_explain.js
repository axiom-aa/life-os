// sub_scope_command · Explain build. change.explain: the target must exist, be yours, and have no reason (contract §9).
const C = $('Route').first().json;
const rows = $input.all().map(i => i.json || {});
const r = Object.assign(baseResult(C.request_id), { warnings: C.warnings || [] });
if (rows.some(x => x.error)) return [{ json: { hasEvents: false, result: Object.assign(r, { status: 'failed', code: 'upstream_unavailable', warnings: r.warnings.concat(['history_unavailable']) }) } }];
const t = rows.find(x => x.event_id);
if (!t || t.user_id !== C.user_id) return [{ json: { hasEvents: false, result: Object.assign(r, { status: 'rejected', code: 'not_found', warnings: r.warnings.concat(['no such event']) }) } }];
if (t.kind === 'explanation_added') return [{ json: { hasEvents: false, result: Object.assign(r, { status: 'rejected', code: 'validation_failed', warnings: r.warnings.concat(['an explanation cannot itself be explained']) }) } }];
if (t.reason !== null && t.reason !== undefined) return [{ json: { hasEvents: false, result: Object.assign(r, { status: 'rejected', code: 'validation_failed', warnings: r.warnings.concat(['this change already has its reason']) }) } }];
r.status = 'recorded';
r.entity = { id: t.event_id, title: null, url: null };
const ev = { kind: 'explanation_added', source: C.source, actor: 'owner', goal_id: t.goal_id || null, milestone_id: t.milestone_id || null,
  explains_event_id: t.event_id, reason: C.reason, request_id: C.request_id, is_test: C.is_test || t.is_test === true };
return [{ json: { hasEvents: true, user_id: C.user_id, events: [ev], result: r } }];
