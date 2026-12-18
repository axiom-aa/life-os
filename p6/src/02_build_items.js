// Node: Build items (06_end_of_day_review) — Code. Tonight's planned tasks → review_items rows (ids and numbers
// only), the push request, and a summary. Inputs: "Query tasks" (Notion, all pages) and "Read briefing" (Postgres:
// that morning's stored briefing, or nothing).
const C = $('Context').first().json;
const pages = [];
const qpages = $('Query tasks').all().map(it => it.json || {});
for (const j of qpages) {
  if (j.object === 'error' || j.error || !Array.isArray(j.results)) fail(`the Notion task query failed: ${String(j.code || j.message || (j.error && j.error.message) || 'no results').slice(0, 200)}`);
  for (const p of j.results) if (!p.in_trash && !p.archived) pages.push(p);
}
if (!qpages.length || qpages[qpages.length - 1].has_more === true) fail('the Notion task query stopped before its last page (pagination)');
const NEED = ['Status', 'Scheduled For', 'Due Date', 'Est. Minutes', 'Actual Minutes', 'Defer Count'];
if (pages.length) { const missing = NEED.filter(n => !hasProp(pages[0], n)); if (missing.length) fail(`tasks are missing ${missing.map(n => `"${n}"`).join(', ')} (renamed?)`); }

// The morning briefing: its top 3 and whether the day was planned over capacity. (6B) On Sundays the same read says
// whether the 19:00 weekly review is stored: then the 20:30 push announces it instead (one message, decision W2).
const browRows = $('Read briefing').all().map(i => i.json || {});
const weeklyReady = browRows.some(r => r && r.weekly_ready === true);
const brow = browRows.find(r => r && r.briefing) || null;
let brief = null;
try { brief = brow ? (typeof brow.briefing === 'string' ? JSON.parse(brow.briefing) : brow.briefing) : null; } catch (e) { brief = null; }
const topIds = new Set((brief && Array.isArray(brief.top) ? brief.top : []).map(t => normId(t && t.task && t.task.ref && t.task.ref.id)).filter(Boolean));
const over = brief && brief.load && brief.capacity && brief.capacity.known === true && typeof brief.load.overMinutes === 'number' ? brief.load.overMinutes > 0 : null;

const items = [];
const seen = new Set();
for (const p of pages) {
  const id = normId(p.id); if (seen.has(id)) continue; seen.add(id);
  const status = text(p, 'Status');
  if (status === 'Cancelled') continue;
  const est = num(p, 'Est. Minutes'), act = num(p, 'Actual Minutes');
  items.push({
    task_id: dash(p.id),
    planned_reason: topIds.has(id) ? 'briefing_top' : dateOf(p, 'Scheduled For') === C.today ? 'scheduled' : 'due',
    completed: status === 'Completed',
    est_minutes: est === null ? null : Math.round(est),
    actual_minutes: act === null ? null : Math.round(act),
    day_over_capacity: over,
  });
}
const open = items.filter(i => !i.completed).length;
const done = items.length - open;
const missingMinutes = items.filter(i => i.completed && i.actual_minutes === null).length;
return [{ json: {
  user_id: C.user_id, review_date: C.today, writes_on: C.writes_on, writes_blocked: C.writes_blocked,
  items, items_json: JSON.stringify(items),
  summary: { planned: items.length, completed: done, open, missingMinutes, dayOverCapacity: over, briefingFound: !!brief,
    topNotFound: [...topIds].filter(t => !seen.has(t)).length },
  weeklyReady,
  // Push only when there is something to answer or log, or the weekly review is ready (P6-2: push only, no email)
  send: (items.length > 0 && (open > 0 || missingMinutes > 0)) || weeklyReady,
  message: { user_id: C.user_id, kind: 'review', slot: 'evening', unsolicited: true, priority: 'normal',
    thread_key: `review-${C.today}`, dedupe_key: `review-${C.today}`, push_text: weeklyReady ? 'Your weekly review is ready' : 'Your evening review is ready',
    email_subject: null, email_text: null, private_omitted: 0, ref: { reviewDate: C.today, weekly: weeklyReady }, is_test: false },
} }];
