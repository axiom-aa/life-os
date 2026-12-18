// sub_scope_command · After bank. sub_bank_milestone returns the result object itself.
const C = $('Route').first().json;
const got = $input.first().json || {};
if (got.error || !got.status) return [{ json: { result: Object.assign(baseResult(C.request_id), { status: 'failed', code: 'upstream_unavailable',
  warnings: (C.warnings || []).concat(['banking step failed: ' + errLine(got.error)]) }) } }];
const r = Object.assign({}, got);
r.warnings = (C.warnings || []).concat(r.warnings || []);
return [{ json: { result: r } }];
