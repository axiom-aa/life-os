// api-command · Route (PWA P2a, P2b, 0.3.0, P2c, P2d). Validates a command from the gateway and names the record to read.
// Input: the Webhook item ({ body: {...} }) or the test trigger item. Output: one item.
// ok:false → Finish answers with the error. ok:true → Read record GETs readUrl.
// Commands this workflow carries out. /session (api-read Route FEATURES.commands) lists the ones the app may offer.
const NOTION_COMMANDS = ['task.complete', 'task.reopen', 'decision.answer', 'decision.revise', 'inbox.discard', 'inbox.defer', 'inbox.clarify', 'inbox.restore'];
// Milestone and outcome commands go to sub_scope_command (Progress Spec §6.3), which also records the history event.
const SCOPE_COMMANDS = ['milestone.setCompletion', 'milestone.useTaskDerived', 'milestone.complete', 'milestone.reopen', 'outcome.observe'];
// Capture and promote go through sub_reconcile_item (duplicates matched, new goals Incubating); goal.plan queues
// sub_decompose_goal through api_goal_plan. Neither subworkflow is changed by this one.
const RECONCILE_COMMANDS = ['capture.item', 'inbox.promote'];
const PLAN_COMMANDS = ['goal.plan'];
// Import from another AI chat (P2d): preview reads and checks the pasted answer and writes nothing; start records the
// import and queues import_chat, which reconciles each item and plans each goal.
const IMPORT_COMMANDS = ['import.preview', 'import.start'];
// Phase 6A (contract 1.6): review.answer writes lifeos.review_items (Postgres); task.logMinutes writes a task's Actual Minutes.
const REVIEW_ANSWERS = ['out_of_time', 'more_important', 'bigger', 'avoiding'];
const COMMANDS = NOTION_COMMANDS.concat('notifications.markRead', 'review.answer', 'task.logMinutes', SCOPE_COMMANDS, RECONCILE_COMMANDS, PLAN_COMMANDS, IMPORT_COMMANDS);
const USER_ID = 'owner';
const UUID4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const UUID = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;
const dash = id => { const h = String(id).replace(/-/g, '').toLowerCase(); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`; };

const raw = $input.first().json || {};
const req = (raw.body && typeof raw.body === 'object' && raw.body.command !== undefined) ? raw.body : raw;
let viaWebhook = false;
try { viaWebhook = $('Webhook').isExecuted === true; } catch (e) { viaWebhook = false; }
const base = {
  viaWebhook, requestId: typeof req.requestId === 'string' ? req.requestId.slice(0, 64) : 'no-request-id',
  idempotencyKey: typeof req.idempotencyKey === 'string' ? req.idempotencyKey.slice(0, 64) : null
};
const fail = (status, code, message, field) => [{ json: { ...base, ok: false, status, error: { code, message, field: field || null, current: null, retryable: false } } }];

const command = typeof req.command === 'string' ? req.command : '';
const args = req.args && typeof req.args === 'object' && !Array.isArray(req.args) ? req.args : null;
const expected = req.expected && typeof req.expected === 'object' && !Array.isArray(req.expected) ? req.expected : null;
const reason = typeof req.reason === 'string' && req.reason.trim() ? req.reason.trim().slice(0, 500) : null;
if (!COMMANDS.includes(command)) return fail(422, 'command_unavailable', 'This action is not available yet');
if (!args) return fail(400, 'invalid_args', 'args must be an object', 'args');

if (command === 'notifications.markRead') {
  if (!UUID4.test(base.idempotencyKey || '')) return fail(400, 'invalid_args', 'A UUIDv4 is required', 'Idempotency-Key');
  if (typeof args.notificationId !== 'string' || !UUID.test(args.notificationId) || Object.keys(args).length !== 1)
    return fail(400, 'invalid_args', 'One notification ID is required', 'notificationId');
  return [{ json: { ...base, ok: true, route: 'markRead', command, user_id: USER_ID, notificationId: dash(args.notificationId) } }];
}
if (command === 'review.answer') {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(args.date || ''))) return fail(400, 'invalid_args', 'date must be YYYY-MM-DD', 'date');
  if (!UUID.test(String(args.taskId || ''))) return fail(400, 'invalid_args', 'taskId must be an id', 'taskId');
  if (!REVIEW_ANSWERS.includes(args.answer)) return fail(400, 'invalid_args', 'Choose one of the four answers (use Done to complete the task)', 'answer');
  return [{ json: { ...base, ok: true, route: 'review', command, user_id: USER_ID, date: args.date, taskId: dash(args.taskId), answer: args.answer,
    // Only the test trigger may answer test rows. Never the webhook.
    is_test: !viaWebhook && req.is_test === true } }];
}
if (SCOPE_COMMANDS.includes(command)) {
  // sub_scope_command validates args, expected and reason itself. The tap's Idempotency-Key is its request_id,
  // so a retried tap is recognised there as well (it replays from planning_events and writes nothing).
  if (!base.idempotencyKey || !UUID4.test(base.idempotencyKey)) return fail(400, 'invalid_args', 'Idempotency-Key must be a UUIDv4', 'Idempotency-Key');
  return [{ json: { ...base, ok: true, route: 'scope', command, user_id: USER_ID, args, expected, reason,
    request_id: base.idempotencyKey, source: 'pwa',
    // Only the test trigger may mark a run as a test (its events are then kept out of the real history). Never the webhook.
    ...(!viaWebhook && req.is_test === true ? { is_test: true } : {}) } }];
}

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const LADDERS = ['GOAL', 'PROJECT', 'TASK', 'IDEA'];
const optArea = () => {
  if (args.area === undefined || args.area === null || args.area === '') return { ok: true, area: null };
  return UUID.test(String(args.area)) ? { ok: true, area: dash(args.area) } : { ok: false };
};
if (command === 'capture.item') {
  if (!LADDERS.includes(args.ladder)) return fail(400, 'invalid_args', 'Choose goal, project, task or idea', 'ladder');
  const title = typeof args.title === 'string' ? args.title.trim().replace(/\s+/g, ' ') : '';
  if (!title) return fail(400, 'invalid_args', 'A title is required', 'title');
  if (title.length > 180) return fail(400, 'invalid_args', 'The title must be 180 characters or fewer', 'title');
  const why = typeof args.why === 'string' && args.why.trim() ? args.why.trim() : null;
  if (why && why.length > 500) return fail(400, 'invalid_args', 'Why it matters must be 500 characters or fewer', 'why');
  const ar = optArea(); if (!ar.ok) return fail(400, 'invalid_args', 'area must be an id', 'area');
  // Without an Area the new record's sensitivity is unknown, so the app would hide it (fail closed): ask for one.
  if (!ar.area) return fail(422, 'validation_failed', 'Choose an Area', 'area');
  return [{ json: { ...base, ok: true, route: 'reconcile', kind: 'capture', command, args: { ladder: args.ladder, title, why, area: ar.area }, expected, reason, today } }];
}
if (command === 'inbox.promote') {
  if (!UUID.test(String(args.itemId || ''))) return fail(400, 'invalid_args', 'itemId must be an id', 'itemId');
  if (args.ladder === 'IDEA') return fail(422, 'validation_failed', 'It is already an idea in your Inbox. Promote it to a task, project or goal.', 'ladder');
  if (!['GOAL', 'PROJECT', 'TASK'].includes(args.ladder)) return fail(400, 'invalid_args', 'Choose goal, project or task', 'ladder');
  const ar = optArea(); if (!ar.ok) return fail(400, 'invalid_args', 'area must be an id', 'area');
  const id = dash(args.itemId);
  return [{ json: { ...base, ok: true, route: 'reconcile', kind: 'promote', command, id, args: { ladder: args.ladder, area: ar.area }, expected, reason, today,
    readUrl: `https://api.notion.com/v1/pages/${id}` } }];
}
if (command === 'goal.plan') {
  if (!UUID.test(String(args.goalId || ''))) return fail(400, 'invalid_args', 'goalId must be an id', 'goalId');
  const id = dash(args.goalId);
  return [{ json: { ...base, ok: true, route: 'plan', command, id, args: { goalId: id }, expected, reason, today, readUrl: `https://api.notion.com/v1/pages/${id}`,
    // Plan Approval rows for this goal that are still open (the decomposer's own pre-check, asked first so the app can say so)
    planRowsQuery: { filter: { and: [{ property: 'Type', select: { equals: 'Plan Approval' } }, { property: 'Affected Goals', relation: { contains: id } },
      { or: [{ property: 'Status', select: { equals: 'Awaiting You' } }, { property: 'Status', select: { equals: 'Decided' } }] }] }, page_size: 5 } } }];
}

if (IMPORT_COMMANDS.includes(command)) {
  if (typeof args.text !== 'string' || !args.text.trim()) return fail(422, 'validation_failed', "Paste the chat's answer first", 'text');
  if (args.text.length > 50000) return fail(422, 'validation_failed', 'That answer is too long to import at once (over 50,000 characters). Ask the chat to split it.', 'text');
  const APPS = ['ChatGPT', 'Claude', 'Gemini', 'Other'];
  const app = args.app === undefined || args.app === null ? 'Other' : args.app;
  if (!APPS.includes(app)) return fail(400, 'invalid_args', 'app must be ChatGPT, Claude, Gemini or Other', 'app');
  const label = typeof args.label === 'string' ? args.label.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
  const out = { text: args.text, app, label: label || null };
  if (command === 'import.start') {
    if (!Array.isArray(args.include) || args.include.length > 200 || args.include.some(k => typeof k !== 'string' || k.length > 40)) return fail(400, 'invalid_args', 'include must be a list of item keys', 'include');
    if (args.areas !== undefined && (typeof args.areas !== 'object' || args.areas === null || Array.isArray(args.areas))) return fail(400, 'invalid_args', 'areas must be an object', 'areas');
    out.include = args.include; out.areas = args.areas || {};
  }
  return [{ json: { ...base, ok: true, route: 'import', kind: command === 'import.preview' ? 'preview' : 'start', command, args: out, expected, reason, today,
    ...(!viaWebhook && req.is_test === true ? { is_test: true } : {}) } }];
}

let id, ds, a = {};
if (command === 'task.complete' || command === 'task.reopen') {
  if (!UUID.test(String(args.taskId || ''))) return fail(400, 'invalid_args', 'taskId must be an id', 'taskId');
  id = dash(args.taskId); ds = 'tasks';
  if (command === 'task.complete' && args.actualMinutes !== undefined && args.actualMinutes !== null) {
    const m = Number(args.actualMinutes);
    if (!Number.isInteger(m) || m < 0 || m > 1440) return fail(400, 'invalid_args', 'Actual minutes must be a whole number from 0 to 1440', 'actualMinutes');
    a.actualMinutes = m;
  }
} else if (command === 'task.logMinutes') {
  if (!UUID.test(String(args.taskId || ''))) return fail(400, 'invalid_args', 'taskId must be an id', 'taskId');
  id = dash(args.taskId); ds = 'tasks';
  const m = Number(args.actualMinutes);
  if (args.actualMinutes === null || args.actualMinutes === undefined || !Number.isInteger(m) || m < 0 || m > 1440) return fail(400, 'invalid_args', 'Actual minutes must be a whole number from 0 to 1440', 'actualMinutes');
  a.actualMinutes = m;
} else if (command.startsWith('inbox.')) {
  if (!UUID.test(String(args.itemId || ''))) return fail(400, 'invalid_args', 'itemId must be an id', 'itemId');
  id = dash(args.itemId); ds = 'inbox';
  if (command === 'inbox.clarify') {
    const n = typeof args.note === 'string' ? args.note.trim() : '';
    if (!n) return fail(422, 'reason_required', 'Write what this item is about', 'note');
    if (n.length > 500) return fail(400, 'invalid_args', 'The note must be 500 characters or fewer', 'note');
    a.note = n;
  }
} else if (command === 'decision.answer' || command === 'decision.revise') {
  if (!UUID.test(String(args.rowId || ''))) return fail(400, 'invalid_args', 'rowId must be an id', 'rowId');
  id = dash(args.rowId); ds = 'dq';
  if (typeof args.decision !== 'string' || !args.decision) return fail(400, 'invalid_args', 'Choose an answer', 'decision');
  a.decision = args.decision;
  const r = typeof args.reasoning === 'string' ? args.reasoning.trim() : '';
  if (r.length > 2000) return fail(400, 'invalid_args', 'Reasoning must be 2000 characters or fewer', 'reasoning');
  a.reasoning = r || null;
  if (!expected || typeof expected.status !== 'string') return fail(400, 'invalid_args', 'expected.status is required for a decision', 'expected');
}
return [{ json: { ...base, ok: true, route: 'notion', command, id, ds, args: a, expected, reason, today, readUrl: `https://api.notion.com/v1/pages/${id}` } }];
