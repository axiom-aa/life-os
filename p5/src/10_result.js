// Node: Result — Code, Run Once for All Items. The run's outcome without record text. Reached when writes are off
// ("Writes?" false) or after "Store briefing". Doesn't throw: "Failed?" → "Stop and Error" does, after the
// healthchecks ping (scheduled runs ping /fail instead), so "Server error alerts" tells you and the briefing is kept.
const A = $('Assemble briefing').first().json;
const ran = n => { try { return $(n).isExecuted; } catch (e) { return false; } };
const stored = ran('Store briefing') ? $('Store briefing').first().json : null;
const W = ran('Collect writes') ? $('Collect writes').first().json : null;
const problems = [];
if (A.writes_on && (!stored || stored.replaced_count === undefined || stored.replaced_count === null)) problems.push('the briefing was not stored (Store briefing returned no row; a test row for today?)');
const S = ran('Send briefing') ? $('Send briefing').first().json : null;
if (S && (S.error || ['failed', 'partial', 'not_found'].includes(S.status))) problems.push(`briefing message: ${S.error ? 'sub_send_message failed' : S.status}`);
if (W && W.failures.length) problems.push(`Scheduled For: ${W.failures.length} task(s) not as intended (${W.failures.map(f => `${f.want} ${f.outcome}`).join(', ')}); the briefing is stored`);
return [{ json: {
  briefing_date: A.briefing_date, summary: A.summary,
  stored: !!(stored && stored.replaced_count !== undefined && stored.replaced_count !== null), replaced_count: stored ? stored.replaced_count ?? null : null,
  writes: W ? W.writes : null, scheduled_ids: W ? W.scheduled_ids : A.scheduled_ids,
  writes_blocked: A.summary.writesBlocked, message_status: S ? (S.status || (S.error ? 'error' : null)) : null,
  failed: problems.length > 0, message: problems.length ? '[05_daily_briefing] ' + problems.join(' | ') : null,
  ping: A.run_kind === 'scheduled', suffix: problems.length ? '/fail' : '',
} }];
