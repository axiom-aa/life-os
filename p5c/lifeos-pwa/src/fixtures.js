/**
 * Synthetic contract-shaped data (contract v1.1.0). Used by demo mode and by the mock gateway in tests.
 * Every name, number and id here is invented. Never put real Life OS records in this file.
 */
const U = n => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ref = (n, title, priv = false) => ({ id: U(n), title, url: `https://example.invalid/${U(n)}`, private: priv });

export const IDS = {
  goalApp: U(101), goalRun: U(102), goalBake: U(103), goalLoan: U(104),
  projApp: U(201), projRun: U(202),
  decPlan: U(301), decCap: U(302), decDone: U(303),
  inbox1: U(401), inbox2: U(402), inbox3: U(403)
};

const AREAS = { tech: ref(901, 'Technology'), health: ref(902, 'Health & Fitness'), craft: ref(903, 'Craft & Mastery'), finance: ref(904, 'Finance & Wealth') };

function addDays(iso, n) {
  const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function makeSession({ demo = false, user = 'owner@example.com', features = {} } = {}) {
  return {
    schemaVersion: '1.0',
    user: { login: user, displayName: demo ? 'Demo owner' : 'Owner' },
    server: { contract: '1.7.0', gateway: demo ? 'demo' : '0.0.0-mock', time: new Date().toISOString(), timezone: 'Europe/London' },
    // Contract 1.3: the Areas capture and promote file things under (sensitivity known; unknown ones omitted)
    areas: [AREAS.craft, AREAS.finance, AREAS.health, AREAS.tech].map(a => ({ id: a.id, title: a.title, private: a.private })),
    features: {
      views: { goals: true, goalDetail: true, goalHistory: false, tasks: true, projects: true, decisions: true, inbox: true, today: true, notifications: true, reviews: true, rewards: false, ...(features.views || {}) },
      progress: { scope: true, banking: true, outcome: true, plannedWorkExcludesCancelled: true, history: false, ...(features.progress || {}) },
      commands: features.commands || ['task.complete', 'task.reopen', 'decision.answer', 'decision.revise', 'capture.item', 'goal.plan', 'inbox.promote', 'inbox.discard', 'inbox.defer',
        'inbox.clarify', 'inbox.restore', 'milestone.useTaskDerived', 'milestone.setCompletion', 'milestone.complete', 'milestone.reopen', 'outcome.observe', 'import.preview', 'import.start', 'notifications.markRead',
        'review.answer', 'task.logMinutes'],
      push: false, companion: false
    }
  };
}

function task(n, title, o = {}) {
  const t = {
    ref: ref(n, title, o.private === true), status: o.status || 'Next',
    project: o.project ?? null, milestone: o.milestone ?? null, area: o.area ?? null,
    estMinutes: o.estMinutes === undefined ? 60 : o.estMinutes, actualMinutes: o.actualMinutes === undefined ? null : o.actualMinutes,
    energy: o.energy === undefined ? 'Deep' : o.energy, dueDate: o.dueDate ?? null, scheduledFor: o.scheduledFor ?? null,
    deferCount: o.deferCount ?? 0, createdBy: o.createdBy ?? 'Decomposer', blockedBy: o.blockedBy || []
  };
  t.expected = { status: t.status, actualMinutes: t.actualMinutes };
  return t;
}

export function makeData(today) {
  const appRef = ref(101, 'Ship the plant-watering reminder app');
  const runRef = ref(102, 'Run 10 km comfortably');
  const bakeRef = ref(103, 'Bake a reliable sourdough loaf');
  const loanRef = ref(104, 'Clear the car loan early', true);
  const projApp = ref(201, 'Plant reminder app build');
  const projRun = ref(202, 'Running plan');
  const msA = [ref(111, 'Paper prototype tested with 3 people'), ref(112, 'Working reminder engine'), ref(113, 'Beta build with 10 testers'), ref(114, 'Store listing live')];

  const tasks = [
    task(501, 'Write the reminder scheduling rules', { project: projApp, milestone: msA[1], area: AREAS.tech, scheduledFor: today, estMinutes: 90 }),
    task(502, 'Record three test users watering', { project: projApp, milestone: msA[0], area: AREAS.tech, status: 'Completed', estMinutes: 45, actualMinutes: 0, createdBy: 'You' }),
    task(503, 'Easy 5 km run', { project: projRun, area: AREAS.health, scheduledFor: today, energy: 'Shallow', estMinutes: 40 }),
    task(504, 'Choose a notification library', { project: projApp, milestone: msA[1], area: AREAS.tech, status: 'In Progress', estMinutes: null, blockedBy: [ref(501, 'Write the reminder scheduling rules')] }),
    task(505, 'Look up beta-testing options', { area: AREAS.tech, status: 'Inbox', estMinutes: null, createdBy: 'Extractor', energy: null }),
    task(506, 'Stretching routine', { project: projRun, area: AREAS.health, status: 'Deferred', deferCount: 2, estMinutes: 20, energy: 'Admin' }),
    task(507, 'Compare refinancing quotes', { area: AREAS.finance, status: 'Next', scheduledFor: addDays(today, 2), private: true, estMinutes: 30, energy: 'Admin' }),
    task(508, 'Sketch the settings screen', { project: projApp, milestone: msA[1], area: AREAS.tech, status: 'Completed', estMinutes: 60, actualMinutes: 75 })
  ];

  const milestones = [
    { ref: msA[0], sequence: 1, weight: 20, definitionOfDone: 'Three people complete the paper flow unaided', status: 'Done', completionPercent: 100, taskDerivedPercent: 100, completionSource: 'agrees', estHours: 12, targetDate: addDays(today, -20), rewardWorthy: false,
      banking: { state: 'banked', bankedHours: 12, bankedOn: addDays(today, -21), obsoleteHours: null, scopeSizeHours: 12, scopeDoneHours: 12, check: null } },
    { ref: msA[1], sequence: 2, weight: 30, definitionOfDone: 'Reminders fire on time for a week on two phones', status: 'In Progress', completionPercent: 25, taskDerivedPercent: 40, completionSource: 'disagrees', estHours: 12, targetDate: addDays(today, 10), rewardWorthy: true,
      banking: { state: 'provisional', bankedHours: null, bankedOn: null, obsoleteHours: null, scopeSizeHours: 12, scopeDoneHours: 3, check: null } },
    { ref: msA[2], sequence: 3, weight: 30, definitionOfDone: 'Ten testers have used it for a fortnight', status: 'Not Started', completionPercent: null, taskDerivedPercent: -1, completionSource: 'no_tasks', estHours: 10, targetDate: addDays(today, 30), rewardWorthy: false,
      banking: { state: 'provisional', bankedHours: null, bankedOn: null, obsoleteHours: null, scopeSizeHours: 10, scopeDoneHours: 0, check: null } },
    { ref: msA[3], sequence: 4, weight: 20, definitionOfDone: 'Listing approved and public', status: 'Not Started', completionPercent: null, taskDerivedPercent: -1, completionSource: 'no_tasks', estHours: null, targetDate: addDays(today, 45), rewardWorthy: true,
      banking: { state: 'unestimated', bankedHours: null, bankedOn: null, obsoleteHours: null, scopeSizeHours: null, scopeDoneHours: null, check: '⚠ No estimate' } }
  ].map(m => ({ ...m, expected: { status: m.status, completionPercent: m.completionPercent, estHours: m.estHours, bankedHours: m.banking.bankedHours, obsoleteHours: m.banking.obsoleteHours } }));

  const scopeApp = { unit: 'hours-equivalent', banked: 12, provisional: 3, obsolete: 0, remaining: 19, total: 34, percent: 44.1, unestimatedMilestones: 1,
    label: '15 h done (estimated) · 19 h to go + 1 milestone not estimated', note: 'Estimated work completed, not hours worked' };

  const goalsList = [
    { ref: appRef, status: 'Active', area: AREAS.tech, outcomeType: 'Countable', priority: 'High', targetDate: addDays(today, 45),
      card: { outcome: { state: 'observed', label: 'Beta testers 3 of 10 (observed 20 Nov, you)' }, scope: scopeApp,
        secondary: { label: 'Milestones 27.5 %', milestonePercent: 27.5, weightsValid: true },
        health: { value: 'Slipping', basis: 'time_benchmark', label: 'Behind the straight-line time benchmark by 12 points' },
        lastChange: { eventId: U(701), kind: 'unexplained_change', occurredAt: `${addDays(today, -1)}T02:20:00Z`, summary: 'Completion % 20 → 25', reason: null, explained: false,
          label: 'Changed directly in Notion; no reason recorded: Completion % 20 → 25' }, planning: null } },
    { ref: runRef, status: 'Active', area: AREAS.health, outcomeType: 'Practice', priority: 'Medium', targetDate: addDays(today, 60),
      card: { outcome: { state: 'not_measured', label: 'Longest comfortable run: target 10 km, not measured yet' }, scope: null,
        secondary: { label: 'Milestone weights need fixing (sum 90)', milestonePercent: null, weightsValid: false },
        health: { value: null, basis: 'none', label: 'Health unknown until milestone weights sum to 100' }, lastChange: null, planning: null } },
    { ref: bakeRef, status: 'Incubating', area: AREAS.craft, outcomeType: null, priority: null, targetDate: null,
      card: { outcome: { state: 'no_metric', label: 'No metric yet' }, scope: null, secondary: { label: 'No milestones yet', milestonePercent: null, weightsValid: null },
        health: null, lastChange: null, planning: { admissionReady: false, missing: ['Metric', 'Target', 'Target Date'], milestoneCount: 0, canPlan: true } } },
    { ref: loanRef, status: 'Active', area: AREAS.finance, outcomeType: 'Countable', priority: 'High', targetDate: addDays(today, 200),
      card: { outcome: { state: 'observed', label: 'Remaining balance £0 of target £0 (observed 1 Nov, you)' }, scope: null,
        secondary: { label: 'Milestones 0 %', milestonePercent: 0, weightsValid: true },
        health: { value: 'On Track', basis: 'time_benchmark', label: 'Level with the time benchmark' }, lastChange: null, planning: null } }
  ];

  const detail = {
    [IDS.goalApp]: {
      goal: { ref: appRef, status: 'Active', area: AREAS.tech, secondaryAreas: [], outcomeType: 'Countable', metric: 'Beta testers', unit: 'testers', baseline: 0, target: 10,
        startDate: addDays(today, -40), targetDate: addDays(today, 45), priority: 'High', loadType: 'Deep' },
      progress: {
        outcome: { state: 'observed', observed: { value: 3, on: addDays(today, -5), evidence: 'Tester sign-up sheet', verified: false, source: 'you' }, label: goalsList[0].card.outcome.label },
        milestones: { authoritative: true, percent: 27.5, weightSum: 100, weightsValid: true,
          benchmark: { kind: 'time', percent: 39.5, label: 'Time benchmark 39.5 % (straight line from start to target date)' },
          variancePp: -12, health: 'Slipping', recovery: { hours: 4, label: 'about 4 h, estimated' } },
        scope: scopeApp,
        effort: { actualMinutes: 75, tasksWithActual: 2, tasksCompleted: 2, label: '1 h 15 min logged' },
        display: { trackHours: 52.31, trackSetOn: addDays(today, -40), trackReason: 'first_plan' },
        lastChange: goalsList[0].card.lastChange, historyFrom: addDays(today, -1) },
      milestones, projects: [projApp], openTasks: tasks.filter(t => t.project?.id === projApp.id && t.status !== 'Completed'), planApproval: null
    },
    [IDS.goalRun]: {
      goal: { ref: runRef, status: 'Active', area: AREAS.health, secondaryAreas: [], outcomeType: 'Practice', metric: 'Longest comfortable run', unit: 'km', baseline: 3, target: 10,
        startDate: addDays(today, -10), targetDate: addDays(today, 60), priority: 'Medium', loadType: 'Shallow' },
      progress: { outcome: { state: 'not_measured', observed: null, label: goalsList[1].card.outcome.label },
        milestones: { authoritative: true, percent: null, weightSum: 90, weightsValid: false, benchmark: { kind: 'time', percent: 14.3, label: 'Time benchmark 14.3 % (straight line from start to target date)' },
          variancePp: null, health: null, recovery: null },
        scope: null, effort: { actualMinutes: 0, tasksWithActual: 1, tasksCompleted: 1, label: '0 min logged' }, display: null, lastChange: null, historyFrom: null },
      milestones: [
        { ref: ref(121, 'Run 5 km without stopping'), sequence: 1, weight: 40, definitionOfDone: null, status: 'In Progress', completionPercent: 0, taskDerivedPercent: 50, completionSource: 'disagrees', estHours: 6, targetDate: null, rewardWorthy: false,
          banking: { state: 'provisional', bankedHours: null, bankedOn: null, obsoleteHours: null, scopeSizeHours: 6, scopeDoneHours: 0, check: null } },
        { ref: ref(122, 'Run 10 km at an easy pace'), sequence: 2, weight: 50, definitionOfDone: null, status: 'Not Started', completionPercent: null, taskDerivedPercent: -1, completionSource: 'no_tasks', estHours: null, targetDate: null, rewardWorthy: true,
          banking: { state: 'unestimated', bankedHours: null, bankedOn: null, obsoleteHours: null, scopeSizeHours: null, scopeDoneHours: null, check: '⚠ No estimate' } }
      ].map(m => ({ ...m, expected: { status: m.status, completionPercent: m.completionPercent, estHours: m.estHours, bankedHours: null, obsoleteHours: null } })),
      projects: [projRun], openTasks: tasks.filter(t => t.project?.id === projRun.id && t.status !== 'Completed'), planApproval: null
    },
    [IDS.goalBake]: {
      goal: { ref: bakeRef, status: 'Incubating', area: AREAS.craft, secondaryAreas: [], outcomeType: null, metric: null, unit: null, baseline: null, target: null, startDate: null, targetDate: null, priority: null, loadType: null },
      progress: { outcome: { state: 'no_metric', observed: null, label: 'No metric yet' },
        milestones: { authoritative: true, percent: null, weightSum: null, weightsValid: null, benchmark: null, variancePp: null, health: null, recovery: null },
        scope: null, effort: { actualMinutes: null, tasksWithActual: 0, tasksCompleted: 0, label: 'Nothing logged yet' }, display: null, lastChange: null, historyFrom: null },
      milestones: [], projects: [], openTasks: [],
      planApproval: { ref: ref(301, 'Plan — Bake a reliable sourdough loaf'), type: 'Plan Approval', appliedState: 'awaiting_answer' }
    },
    [IDS.goalLoan]: {
      goal: { ref: loanRef, status: 'Active', area: AREAS.finance, secondaryAreas: [], outcomeType: 'Countable', metric: 'Remaining balance', unit: '£', baseline: 0, target: 0,
        startDate: addDays(today, -25), targetDate: addDays(today, 200), priority: 'High', loadType: 'Admin' },
      progress: { outcome: { state: 'observed', observed: { value: 0, on: addDays(today, -24), evidence: 'Lender statement', verified: false, source: 'you' }, label: goalsList[3].card.outcome.label },
        milestones: { authoritative: true, percent: 0, weightSum: 100, weightsValid: true, benchmark: { kind: 'time', percent: 0, label: 'Time benchmark 0 % (straight line from start to target date)' }, variancePp: 0, health: 'On Track', recovery: null },
        scope: null, effort: { actualMinutes: null, tasksWithActual: 0, tasksCompleted: 0, label: 'Nothing logged yet' }, display: null, lastChange: null, historyFrom: null },
      milestones: [], projects: [], openTasks: [tasks[6]], planApproval: null
    }
  };

  const projects = [
    { ref: projApp, status: 'Active', goal: appRef, nextAction: tasks[0].ref, targetDate: addDays(today, 45),
      lastRecordedActivity: { on: addDays(today, -3), daysAgo: 3, band: 'recent', label: 'Last recorded activity: 3 days ago' },
      plannedWork: { doneMinutes: 105, totalMinutes: 195, unestimatedTasks: 1, excludesCancelled: true, openTasks: 2, label: 'Planned work so far: 1.8 h of 3.3 h · 1 task without an estimate' } },
    { ref: projRun, status: 'Active', goal: runRef, nextAction: null, targetDate: null,
      lastRecordedActivity: { on: addDays(today, -14), daysAgo: 14, band: 'going_quiet', label: 'Last recorded activity: 14 days ago' },
      plannedWork: { doneMinutes: 0, totalMinutes: 60, unestimatedTasks: 0, excludesCancelled: true, openTasks: 2, label: 'Planned work so far: 0 h of 1 h' } }
  ];

  const decisions = [
    { ref: ref(301, 'Plan — Bake a reliable sourdough loaf'), type: 'Plan Approval', severity: 'Medium', authorityLevel: 2, status: 'Awaiting You', detected: addDays(today, -1),
      affected: { goals: [bakeRef], projects: [], areas: [AREAS.craft] },
      recommendation: 'Accept the 3-milestone plan: starter, method, consistency. About 9 h over 6 weeks at 1.5 h a week.',
      rationale: 'Fits inside the Craft & Mastery allocation without displacing anything active.',
      optionsAndCosts: 'Accepted: creates 3 milestones and 5 tasks, sets the target date.\nModified: describe the change; a revised plan comes back for approval.\nRejected all: nothing is created.',
      competingItems: [],
      allowedAnswers: ['Accepted', 'Modified', 'Rejected all'],
      plan: { planId: 'demo-plan-1', verdict: 'Fits capacity', milestones: [
        { sequence: 1, title: 'Healthy starter that doubles in 8 h', estHours: 2, weight: 25, targetDate: addDays(today, 10) },
        { sequence: 2, title: 'One loaf baked with notes on each step', estHours: 3, weight: 35, targetDate: addDays(today, 24) },
        { sequence: 3, title: 'Three loaves in a row that pass the crumb test', estHours: 4, weight: 40, targetDate: addDays(today, 42) } ] },
      answer: { decision: null, reasoning: null }, appliedState: 'awaiting_answer', expected: { status: 'Awaiting You' } },
    { ref: ref(302, 'Capacity: two deep blocks on Thursday'), type: 'Capacity Conflict', severity: 'High', authorityLevel: 2, status: 'Awaiting You', detected: today,
      affected: { goals: [appRef], projects: [projApp], areas: [AREAS.tech] },
      recommendation: 'Move "Choose a notification library" to Friday morning.',
      rationale: 'Thursday has 2.5 h of deep work planned against 1.5 h available.',
      optionsAndCosts: 'Move to Friday: the milestone date still holds.\nShorten both blocks: each task likely runs over.',
      competingItems: [tasks[0].ref, tasks[3].ref],
      allowedAnswers: ['Accepted', 'Modified', 'Rejected all', 'Chose alternative'],
      plan: null, answer: { decision: null, reasoning: null }, appliedState: 'awaiting_answer', expected: { status: 'Awaiting You' } },
    { ref: ref(303, 'Duplicate goal: two running goals'), type: 'Duplicate Entity', severity: 'Low', authorityLevel: 2, status: 'Decided', detected: addDays(today, -6),
      affected: { goals: [runRef], projects: [], areas: [] },
      recommendation: 'Merge into "Run 10 km comfortably".', rationale: 'Same outcome, different wording.', optionsAndCosts: 'Merge: one goal kept.\nKeep both: progress splits across two records.',
      competingItems: [], allowedAnswers: ['Accepted', 'Modified', 'Rejected all', 'Chose alternative'], plan: null,
      answer: { decision: 'Accepted', reasoning: 'Same thing, keep the clearer name.' }, appliedState: 'recorded', expected: { status: 'Decided' } }
  ];

  const inbox = {
    needsYouCount: 2,
    items: [
      { ref: ref(401, 'Maybe learn to bake bread'), type: 'Ambiguous Match', status: 'New', suggestedAction: 'Clarify', suggestedArea: AREAS.craft, mentionCount: 1, promotionSignal: null, confidence: 0.55,
        detail: 'Could be the existing sourdough goal or a new one.', evidence: '"I should get back into baking bread"', sourceConversation: ref(451, 'Weekend plans chat'), created: addDays(today, -2), needsYou: true, expected: { status: 'New' } },
      { ref: ref(402, 'Track water intake'), type: 'Idea', status: 'New', suggestedAction: 'Promote', suggestedArea: AREAS.health, mentionCount: 3, promotionSignal: 'raised 3 times — promote or kill', confidence: 0.8,
        detail: 'Mentioned in three chats.', evidence: null, sourceConversation: null, created: addDays(today, -9), needsYou: true, expected: { status: 'New' } },
      { ref: ref(403, 'Read about habit stacking'), type: 'Idea', status: 'New', suggestedAction: 'Defer', suggestedArea: null, mentionCount: 1, promotionSignal: null, confidence: null,
        detail: null, evidence: null, sourceConversation: null, created: addDays(today, -1), needsYou: false, expected: { status: 'New' } }
    ]
  };

  // Contract 1.2: goal detail carries the raw observed value and date for outcome.observe compare-and-set.
  for (const d of Object.values(detail)) d.goal.expected = { observedValue: d.progress.outcome.observed?.value ?? null, observedOn: d.progress.outcome.observed?.on ?? null };
  // Contract 1.5: the 06:30 briefing as stored (invented content) and the outbox list.
  const byId = n => tasks.find(t => t.ref.id === U(n));
  const briefing = {
    schemaVersion: '1.0', date: today, generatedAt: `${today}T06:30:41.000Z`, title: 'Today',
    capacity: { availableMinutes: 240, deepMinutes: 120, known: true, basis: 'default', label: '4 h available today, 2 h of it for deep work' },
    load: { plannedMinutes: 130, overMinutes: 0, markedTasks: 2, consideredTasks: 6, consideredMinutes: 290, liveTasks: 6, topMinutes: 130, label: '2 tasks marked for today (2 h 10 min); 6 open tasks considered' },
    top: [
      { rank: 1, task: byId(501), goal: { ref: appRef, health: 'Behind' }, reason: 'It unblocks "Choose a notification library", and the reminder engine milestone is due next week.', score: 0.81 },
      { rank: 2, task: byId(503), goal: { ref: runRef, health: 'On track' }, reason: 'Scheduled today and short; keeps the running plan level with its benchmark.', score: 0.62 }
    ],
    deferred: [
      { task: byId(504), goal: { ref: appRef, health: 'Behind' }, reasonCode: 'blocked', reasonLabel: 'Blocked', reason: 'Waits on the scheduling rules, which are first today.', score: 0.7 },
      { task: byId(507), goal: { ref: loanRef, health: 'On track' }, reasonCode: 'not_yet', reasonLabel: 'Planned for later', reason: 'Scheduled in two days.', score: 0.4 },
      { task: byId(506), goal: { ref: runRef, health: 'On track' }, reasonCode: 'no_room', reasonLabel: 'No room today', reason: 'Deferred twice; it fits better on a rest day.', score: 0.3 }
    ],
    observation: 'The app goal is 12 points behind; two focused mornings this week would close most of that.',
    goals: [{ ref: appRef, health: 'Behind', label: 'Behind: 12 points behind the time benchmark' }, { ref: runRef, health: 'On track', label: 'On track: level with or ahead of the time benchmark' }],
    commitmentsDue: [{ ref: ref(601, 'Send the beta invite list'), type: 'Social', dueDate: addDays(today, 3), daysToDue: 3, owedToSomeone: true, label: 'Due in 3 days · Social · owed to someone' }],
    decisionsWaiting: { count: 2, blocking: 0, label: '2 decisions waiting' },
    reward: { ref: ref(701, 'New running shoes'), private: false, label: 'Next reward: New running shoes, when "Easy 5 km run" streak reaches 10' },
    privateOmitted: 1, source: 'model', omitted: { sensitivityUnknown: 0 }, warnings: []
  };
  const notifications = [
    { id: U(801), createdAt: `${today}T06:30:44.000Z`, localDate: today, kind: 'briefing', text: 'Your briefing is ready', subject: 'Your plan for today', status: 'sent', statusLabel: 'Sent by email and push', heldUntil: null, read: false, readAt: null, route: 'today', privateOmitted: 1, channels: [{ adapter: 'email', status: 'delivered', at: `${today}T06:30:46.000Z` }, { adapter: 'push', status: 'delivered', at: `${today}T06:30:45.000Z` }] },
    { id: U(802), createdAt: `${addDays(today, -1)}T14:02:00.000Z`, localDate: addDays(today, -1), kind: 'blocking', text: '1 decision waiting', subject: null, status: 'sent', statusLabel: 'Sent by push', heldUntil: null, read: true, readAt: `${addDays(today, -1)}T14:10:00.000Z`, route: 'decisions', privateOmitted: 0, channels: [{ adapter: 'push', status: 'delivered', at: `${addDays(today, -1)}T14:02:01.000Z` }] }
  ];
  return { goalsList, detail, tasks, projects, decisions, inbox, briefing, notifications };
}

/** Wraps data in the read envelope (contract §4). */
export function envelope(resource, data, extra = {}) {
  const now = new Date().toISOString();
  return { schemaVersion: '1.0', resource, generatedAt: now, sourceSyncedAt: now, stale: false, cacheAgeSeconds: 0, data, omitted: { sensitivityUnknown: 0 }, warnings: [], ...extra };
}
