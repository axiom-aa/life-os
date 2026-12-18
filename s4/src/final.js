// Shared · After record. Adds event ids and history warnings to the result.
const V = $('Has events?').first().json;
const rec = $input.first().json || {};
const r = Object.assign({}, V.result);
r.events = (rec.results || []).map(x => x.eventId).filter(Boolean);
r.history = { recorded: rec.recorded || 0, duplicates: rec.duplicates || 0, failed: rec.failed === undefined ? (V.events || []).length : rec.failed };
const ok = rec.ok === true && r.events.length === (V.events || []).length;
if (r.status === 'recorded') {
  if (ok) { r.verified = true; r.verifiedWhat = V.verifiedWhat || 'Explanation stored beside the original event; the original is unchanged'; }
  else Object.assign(r, { status: 'failed', code: 'upstream_unavailable', verified: false, verifiedWhat: null, warnings: r.warnings.concat(['history_not_recorded']) });
} else if (!ok) r.warnings = r.warnings.concat(['history_not_recorded']);
return [{ json: { result: r } }];
