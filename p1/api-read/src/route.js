// api-read · Route (PWA P1). Validates the gateway's read request and lists the Notion reads it needs.
// Input: the Webhook item ({ body: {...} }) or the test trigger item ({ resource, params, ... }).
// Output: one item. ok:false → Shape answers with the error; ok:true → one Notion query per entry in reads.
const DS = {
  goals: 'e9cce342-1db9-47e9-9c78-ce683dbee867', milestones: 'a857ad40-8a6a-48da-9c80-55402a9e5114',
  tasks: '677c42f7-3830-4a41-ab50-db4cd9d4496f', projects: '003df1d5-0b95-4942-895e-d1e29ff8834b',
  dq: '8cc5c6da-17b9-4c8c-918c-04963f44a4c1', inbox: '0764216a-e243-4b57-9344-4665f6f3433d',
  areas: '94d4a325-d0d7-4c5f-b57c-fa8c881e6dcd'
};
const UUID = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const dash = id => { const h = id.replace(/-/g, '').toLowerCase(); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`; };
const londonToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const STATUSES = {
  goals: ['Aspirational', 'Incubating', 'Active', 'Achieved', 'Abandoned', 'Superseded'],
  tasks: ['Inbox', 'Next', 'Scheduled', 'In Progress', 'Waiting', 'Completed', 'Deferred', 'Cancelled']
};
const GATED = ['today', 'notifications', 'reviews', 'rewards'];
// What the app may offer (contract §5). Changing what is live means editing only this block.
// commands: what the app may offer. Each must be carried out by api-command (P2a and P2b-1 live 26 Nov 2026; PWA 0.3.0 adds
// decision.revise, milestone.complete/reopen, outcome.observe and inbox.restore, the Undo after Defer or Discard; P2c adds
// capture.item, inbox.promote and goal.plan; P2d adds import.preview and import.start).
// push: the app also needs push.vapidPublicKey in /session, which only gateway 0.4.0 adds (contract 1.5).
const CONTRACT = '1.7.0';   // stamped on /session by "Stamp contract" (Shape still says 1.4.0 until it is next edited)
const FEATURES = {
  views: { goals: true, goalDetail: true, goalHistory: false, tasks: true, projects: true, decisions: true, inbox: true, today: true, notifications: true, reviews: true, rewards: false },
  progress: { scope: true, banking: true, outcome: true, plannedWorkExcludesCancelled: true, history: false },
  commands: ['task.complete', 'task.reopen', 'decision.answer', 'decision.revise', 'inbox.discard', 'inbox.defer', 'inbox.clarify', 'inbox.restore',
    'milestone.setCompletion', 'milestone.useTaskDerived', 'milestone.complete', 'milestone.reopen', 'outcome.observe',
    'capture.item', 'inbox.promote', 'goal.plan', 'import.preview', 'import.start', 'notifications.markRead',
    'review.answer', 'task.logMinutes'], push: true, companion: false
};

const raw = $input.first().json || {};
const req = (raw.body && typeof raw.body === 'object' && raw.body.resource !== undefined) ? raw.body : raw;
let viaWebhook = false;
try { viaWebhook = $('Webhook').isExecuted === true; } catch (e) { viaWebhook = false; }
const base = {
  viaWebhook, requestId: typeof req.requestId === 'string' ? req.requestId.slice(0, 64) : 'no-request-id',
  user: typeof req.user === 'string' ? req.user.slice(0, 200) : null,
  gatewayVersion: typeof req.gatewayVersion === 'string' ? req.gatewayVersion.slice(0, 20) : null,
  today: londonToday(), startedAt: new Date().toISOString()
};
const fail = (status, code, message, field) => [{ json: { ...base, ok: false, status, error: { code, message, ...(field ? { field } : {}), retryable: false } } }];

const resource = typeof req.resource === 'string' ? req.resource : '';
const params = (req.params && typeof req.params === 'object' && !Array.isArray(req.params)) ? req.params : {};
const list = v => (v === undefined ? [] : Array.isArray(v) ? v : [v]).map(String);
const one = v => (Array.isArray(v) ? v[0] : v);

let m, kind, id = null;
if (resource === 'session') kind = 'session';
else if ((m = resource.match(/^views\/goals\/([0-9a-f-]{32,36})\/history$/i))) return fail(404, 'not_available', 'Goal history is not available yet');
else if ((m = resource.match(/^views\/goals\/([0-9a-f-]{32,36})$/i)) && UUID.test(m[1])) { kind = 'goalDetail'; id = dash(m[1]); }
else if ((m = resource.match(/^views\/(goals|tasks|projects|decisions|inbox)$/))) kind = m[1];
// Contract 1.5 (Phase 5A): today's briefing, stored by 05_daily_briefing in lifeos.briefings. Served only once
// features.views.today is switched on (after the briefings table exists); until then it stays 404 not_available.
else if (resource === 'views/today' && FEATURES.views.today) kind = 'today';
// Contract 1.5 (Phase 5C): the outbox as a list, from lifeos.outbox (never Notion).
else if (resource === 'views/notifications' && FEATURES.views.notifications) kind = 'notifications';
// Contract 1.6 (Phase 6A): the evening review, from lifeos.review_items (answers) and the tasks planned that day (Notion).
else if (resource === 'views/reviews' && FEATURES.views.reviews) kind = 'reviews';
else if ((m = resource.match(/^views\/([a-z]+)$/)) && GATED.includes(m[1])) return fail(404, 'not_available', `The ${m[1]} view is not available yet`);
else return fail(404, 'not_found', 'No such resource');

// Parameters (the gateway allowlists names; values are checked here)
const p = {};
if (kind === 'goals' || kind === 'tasks') {
  const st = list(params.status);
  const bad = st.find(s => !STATUSES[kind].includes(s));
  if (bad !== undefined) return fail(400, 'invalid_args', `Unknown status "${bad.slice(0, 40)}"`, 'status');
  p.status = st;
}
for (const k of ['area', 'project', 'milestone']) {
  const v = one(params[k]);
  if (v === undefined) continue;
  if (!UUID.test(String(v))) return fail(400, 'invalid_args', `${k} must be an id`, k);
  p[k] = dash(String(v));
}
if (params.scheduledFor !== undefined) {
  const v = String(one(params.scheduledFor));
  if (!DATE.test(v)) return fail(400, 'invalid_args', 'scheduledFor must be YYYY-MM-DD', 'scheduledFor');
  p.scheduledFor = v;
}
if (params.limit !== undefined) {
  const n = Number(one(params.limit));
  if (!Number.isInteger(n) || n < 1 || n > 200) return fail(400, 'invalid_args', 'limit must be 1–200', 'limit');
  p.limit = n;
}
if (params.cursor !== undefined) {
  const v = String(one(params.cursor));
  if (!/^\d{1,6}$/.test(v)) return fail(400, 'invalid_args', 'cursor is not valid', 'cursor');
  p.cursor = Number(v);
}

// Notion reads. Every read is a data-source query; Shape sorts the results by each page's parent data source.
const q = (ds, filter, sorts) => ({ url: `https://api.notion.com/v1/data_sources/${DS[ds]}/query`, body: { page_size: 100, ...(filter ? { filter } : {}), ...(sorts ? { sorts } : {}) } });
const sel = (property, op, value) => ({ property, select: { [op]: value } });
const OPEN_TASKS = { and: [sel('Status', 'does_not_equal', 'Completed'), sel('Status', 'does_not_equal', 'Cancelled')] };
const daysAgoIso = n => new Date(Date.now() - n * 86400000).toISOString();
let reads = [];
switch (kind) {
  case 'session': reads = [q('areas')]; break;   // contract 1.3: the Areas capture and promote file under
  case 'goals':
    reads = [q('goals', { and: ['Achieved', 'Abandoned', 'Superseded'].filter(s => !p.status.includes(s)).map(s => sel('Status', 'does_not_equal', s)) }), q('areas')];
    if (!reads[0].body.filter.and.length) delete reads[0].body.filter;
    break;
  case 'goalDetail':
    reads = [q('goals'), q('milestones', { property: 'Goal', relation: { contains: id } }), q('projects'), q('tasks', OPEN_TASKS),
      q('dq', { and: [sel('Type', 'equals', 'Plan Approval'), { property: 'Affected Goals', relation: { contains: id } }] }, [{ timestamp: 'created_time', direction: 'descending' }]),
      q('areas')];
    break;
  case 'tasks': {
    // Default: open tasks plus tasks completed in the last 14 days. Asking for Completed or Cancelled reads all of them.
    const wantsClosed = p.status.filter(s => s === 'Completed' || s === 'Cancelled');
    const or = [OPEN_TASKS, { and: [sel('Status', 'equals', 'Completed'), { timestamp: 'last_edited_time', last_edited_time: { on_or_after: daysAgoIso(14) } }] }];
    for (const s of wantsClosed) or.push(sel('Status', 'equals', s));
    reads = [q('tasks', { or }), q('projects'), q('milestones'), q('areas')];
    break;
  }
  case 'projects':
    reads = [q('projects', { and: [sel('Status', 'does_not_equal', 'Completed'), sel('Status', 'does_not_equal', 'Archived')] }), q('goals'), q('tasks', OPEN_TASKS)];
    break;
  case 'decisions':
    reads = [q('dq', { or: [sel('Status', 'equals', 'Awaiting You'), sel('Status', 'equals', 'Decided')] }), q('goals'), q('projects'), q('areas')];
    break;
  case 'inbox':
    reads = [q('inbox', { or: [sel('Status', 'equals', 'New'), sel('Status', 'equals', 'Reviewed')] }), q('areas')];
    break;
}
// Today and Notifications read Postgres ("Read briefing", "Read notifications"), never Notion (contract 1.5).
// Reviews reads Postgres first ("Read review items" picks the day), then Notion ("Review reads").
const pg = kind === 'today' ? { user_id: 'owner', date: base.today } : kind === 'notifications' ? { user_id: 'owner' }
  : kind === 'reviews' ? { user_id: 'owner', today: base.today } : null;
return [{ json: { ...base, ok: true, resource, kind, id, params: p, reads, readCount: reads.length, pg, features: FEATURES, contract: CONTRACT } }];
