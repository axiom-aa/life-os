// Node: Result (06_end_of_day_review) — Code. Counts only (no titles), for the execution list and healthchecks.
const B = $('Build items').first().json;
const ran = n => { try { return $(n).isExecuted; } catch (e) { return false; } };
const stored = ran('Store items') ? $('Store items').all().filter(i => i.json && i.json.task_id).length : 0;
let message_status = null, failed = false, message = null;
if (B.writes_on && B.items.length && stored !== B.items.length) { failed = true; message = `stored ${stored} of ${B.items.length} review items`; }
if (ran('Send review')) {
  const o = $('Send review').first().json || {};
  message_status = o.status || (o.error ? 'error' : 'unknown');
  if (!['sent', 'partial', 'held_quiet', 'held_budget', 'suppressed_dedupe'].includes(message_status)) { failed = true; message = message || `review message ${message_status}`; }
}
return [{ json: { review_date: B.review_date, writes_on: B.writes_on, writes_blocked: B.writes_blocked, ...B.summary,
  stored, weekly: B.weeklyReady === true, message_status, failed, message, suffix: failed ? '/fail' : '' } }];
