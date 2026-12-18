// Node: Context (05_daily_briefing) — Code, Run Once for All Items.
// Constants, the run's date, and the switches that keep 5A read-only until the briefings table exists.
// Started by "06:30 daily" (Schedule) or "Manual test" → "Test options".
let opts = {};
let runKind = 'scheduled';
if ($('Test options').isExecuted) { opts = $('Test options').first().json || {}; runKind = 'manual'; }

const now = new Date();
const today = typeof opts.asOf === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(opts.asOf) ? opts.asOf : londonDate(now);
const asOfOverride = today !== londonDate(now);

// Master switch for the write path (on since 15 Dec, 5A accepted). The 06:30 run writes once published; manual runs only with allowWrites.
const WRITES_ENABLED = true;
const writesOn = WRITES_ENABLED && !asOfOverride && (runKind === 'scheduled' || opts.allowWrites === true);

return [{ json: {
  user_id: 'owner',
  run_kind: runKind,
  started_at: now.toISOString(),
  today,
  as_of_override: asOfOverride,
  timezone: 'Europe/London',
  notionVersion: '2026-03-11',
  dataSources: {
    goals: 'e9cce342-1db9-47e9-9c78-ce683dbee867',
    milestones: 'a857ad40-8a6a-48da-9c80-55402a9e5114',
    projects: '003df1d5-0b95-4942-895e-d1e29ff8834b',
    tasks: '677c42f7-3830-4a41-ab50-db4cd9d4496f',
    areas: '94d4a325-d0d7-4c5f-b57c-fa8c881e6dcd',
    capacity: '01412124-b8f7-4daa-b7fe-9f66316f3167',   // Capacity Profiles
    dq: '8cc5c6da-17b9-4c8c-918c-04963f44a4c1',         // Decision Queue
    commitments: '15a4c97b-e023-47ff-b8ee-f6e1cb4c330c',
    rewardPlans: 'b539e31c-2614-4b15-b6ab-522b4d173aaa',
  },
  // Chief of Staff (P5-4): Opus 5.5, effort medium, structured JSON, one retry
  model: { name: 'claude-opus-5-5', effort: 'medium', maxTokens: 8000 },
  prompt_version: 'cos-daily-1.0',
  // Priority score weights (Build Guide §6.3; strategic importance and consequence from goal
  // priority, horizon and commitments in code, never from the model)
  weights: { strategic: 0.30, urgency: 0.20, consequence: 0.15, dependency: 0.15, momentum: 0.10, personal: 0.10, deferral: 0.05 },
  healthMultiplier: { Failing: 1.3, 'At Risk': 1.15 },
  pool: { size: 10, max: 25 },          // tasks shown to the model: everything marked for today, then the best-scoring to 10
  unknownEstimateMinutes: 60,           // a task without an estimate counts as this much against capacity
  planningTargetFallback: 0.75,
  pageSize: Number.isInteger(opts.pageSize) && opts.pageSize > 0 && opts.pageSize <= 100 ? opts.pageSize : 100,
  // Writes (P5-3): store the briefing row and set Scheduled For on the top 3. Only when WRITES_ENABLED, never for a
  // run planned "as of" another day, and on manual runs only when Test options says allowWrites: true.
  writes: { storeBriefing: writesOn, setScheduledFor: writesOn },
  writes_blocked: writesOn ? null : !WRITES_ENABLED ? 'writes_disabled' : asOfOverride ? 'as_of_override' : 'manual_run',
  lib: LIB_VERSION,
} }];
