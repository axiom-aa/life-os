// Node: Result (07_weekly_review) — Code. Counts only, for the execution list and healthchecks.
const A = $('Assemble review').first().json;
const ran = n => { try { return $(n).isExecuted; } catch (e) { return false; } };
let failed = false, message = null;
const stored = ran('Store review') ? ($('Store review').first().json || {}) : null;
if (A.writes_on && (!stored || !stored.id)) { failed = true; message = 'the weekly review was not stored'; }
let notion = null;
if (ran('Write Reviews row')) {
  const n = $('Write Reviews row').first().json || {};
  notion = n.object === 'page' ? 'written' : `failed: ${String(n.code || n.message || (n.error && n.error.message) || 'no answer').slice(0, 120)}`;
  if (n.object !== 'page') { failed = true; message = message || `the Notion Reviews row was not written (${notion})`; }
}
return [{ json: { ...A.summary, writes_on: A.writes_on, writes_blocked: A.writes_blocked, source: A.source, attempts: A.attempts, validationErrors: A.errors.length,
  stored: stored ? { id: stored.id, replaced: stored.replaced_count } : null, notion, failed, message, suffix: failed ? '/fail' : '' } }];
