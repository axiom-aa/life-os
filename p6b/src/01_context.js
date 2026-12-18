// Node: Context (07_weekly_review) — Code. Constants, the week, and the write switch.
// Started by "Sunday 19:00" (Schedule) or "Manual test" → "Test options" ({ asOf, allowWrites, callModel }).
// The week is the ISO week (Monday–Sunday, Europe/London) that contains today (or asOf).
let opts = {};
let runKind = 'scheduled';
if ($('Test options').isExecuted) { opts = $('Test options').first().json || {}; runKind = 'manual'; }
const now = new Date();
const realToday = londonDate(now);
const today = typeof opts.asOf === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(opts.asOf) ? opts.asOf : realToday;
const asOfOverride = today !== realToday;
const weekStart = mondayOf(today), weekEnd = addDays(weekStart, 6);
const writesOn = !asOfOverride && (runKind === 'scheduled' || opts.allowWrites === true);
return [{ json: {
  user_id: 'owner', run_kind: runKind, started_at: now.toISOString(), today, as_of_override: asOfOverride,
  weekStart, weekEnd, nextWeekStart: addDays(weekEnd, 1), nextWeekEnd: addDays(weekEnd, 7),
  // 5 weeks back for drift and estimate calibration (Prompt Pack §7: drift needs 5 weeks of data)
  historyStart: addDays(weekStart, -28),
  writes_on: writesOn, writes_blocked: writesOn ? null : asOfOverride ? 'as_of_override' : 'manual_run',
  callModel: opts.callModel !== false,
  notionVersion: '2026-03-11', pageSize: 100,
  dataSources: {
    goals: 'e9cce342-1db9-47e9-9c78-ce683dbee867', milestones: 'a857ad40-8a6a-48da-9c80-55402a9e5114',
    projects: '003df1d5-0b95-4942-895e-d1e29ff8834b', tasks: '677c42f7-3830-4a41-ab50-db4cd9d4496f',
    areas: '94d4a325-d0d7-4c5f-b57c-fa8c881e6dcd', capacity: '01412124-b8f7-4daa-b7fe-9f66316f3167',
    dq: '8cc5c6da-17b9-4c8c-918c-04963f44a4c1', commitments: '15a4c97b-e023-47ff-b8ee-f6e1cb4c330c',
    reviews: '74f22c3f-5661-4580-adac-1b493903e845',
  },
  // Weekly Review (Prompt Pack §7): frontier model, the ten questions, at most 3 recommendations
  model: { name: 'claude-opus-5-5', effort: 'medium', maxTokens: 8000 },
  prompt_version: 'weekly-1.0',
  planningTargetFallback: 0.75,
  atRiskVariancePp: -15,          // "Which goals are at risk? Variance worse than −15%"
  driftMinWeeks: 5,                // drift is reported as "not enough data" before 5 weeks of logged minutes
  driftReportPp: 5,                // a deviation of 5 points or more is listed
} }];
