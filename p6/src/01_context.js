// Node: Context (06_end_of_day_review) — Code. Constants and the run's date.
// Started by "20:30 daily" (Schedule) or "Manual test" → "Test options" ({ asOf, allowWrites }).
let opts = {};
let runKind = 'scheduled';
if ($('Test options').isExecuted) { opts = $('Test options').first().json || {}; runKind = 'manual'; }
const now = new Date();
const today = typeof opts.asOf === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(opts.asOf) ? opts.asOf : londonDate(now);
const asOfOverride = today !== londonDate(now);
const writesOn = !asOfOverride && (runKind === 'scheduled' || opts.allowWrites === true);
return [{ json: {
  user_id: 'owner', run_kind: runKind, started_at: now.toISOString(), today, as_of_override: asOfOverride,
  writes_on: writesOn, writes_blocked: writesOn ? null : asOfOverride ? 'as_of_override' : 'manual_run',
  notionVersion: '2026-03-11',
  tasksDs: '677c42f7-3830-4a41-ab50-db4cd9d4496f',
  // Planned for the day = Scheduled For or Due Date on it (the briefing sets Scheduled For on its top 3)
  query: { page_size: 100, filter: { or: [
    { property: 'Scheduled For', date: { equals: today } },
    { property: 'Due Date', date: { equals: today } },
  ] } },
} }];
