// sub_bank_milestone · Bank verify. Read back every written value; the event is recorded only when all match.
const C = $('Context').first().json;
const D = $('Bank decide').first().json;
const patch = $('Patch milestone').first().json;
const page = $input.first().json;
const r = Object.assign({}, D.result);
// A write error (a timeout above all) does not prove nothing was written: the read-back decides.
const writeErr = (!patch || patch.error || patch.object !== 'page') ? 'notion_write_failed: ' + errLine(patch && patch.error) : null;
if (!page || page.error || page.object !== 'page') return [{ json: { hasEvents: false, result: Object.assign(r, writeErr
  ? { status: 'unverified', code: 'upstream_unavailable', warnings: r.warnings.concat([writeErr, 'read_back_failed: the write may or may not have landed']) }
  : { status: 'unverified', warnings: r.warnings.concat(['read_back_failed']) }) } }];
const bad = compareWritten(page, D.written);
if (bad.length) {
  const landed = D.written.length - bad.length;
  if (writeErr && landed === 0) return [{ json: { hasEvents: false, result: Object.assign(r, { status: 'failed', code: 'upstream_unavailable', warnings: r.warnings.concat([writeErr]) }) } }];
  return [{ json: { hasEvents: false, result: Object.assign(r, { status: 'unverified', warnings: r.warnings.concat(writeErr ? [writeErr] : [], bad) }) } }];
}
if (writeErr) r.warnings = r.warnings.concat([writeErr + '; read-back shows the write landed']);
Object.assign(r, { status: 'applied', verified: true, verifiedWhat: describeWritten('Milestone', D.written) });
return [{ json: { hasEvents: true, user_id: C.user_id, events: [D.event], result: r } }];
