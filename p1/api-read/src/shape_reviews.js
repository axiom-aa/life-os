// api-read · Shape reviews (contract 1.6, Phase 6A). Answers /views/reviews: the day's planned tasks with your answers.
// Inputs: "Read review items" (Postgres: the day and its review_items rows) and "Notion query (reviews)" (tasks).
// The questions open at 20:30, when 06_end_of_day_review stores the day's rows; before that the day shows as
// not_ready (tasks and minutes only). Answered days close at 06:30 the next morning (sub_close_review).
// Fails closed on sensitivity like Shape: a task whose sensitivity is unknown is left out and counted.
const C = $('Route').first().json;
const respond = (status, body) => [{ json: { viaWebhook: C.viaWebhook, status, body } }];
const unavailable = message => respond(503, { error: { code: 'upstream_unavailable', message, retryable: true, requestId: C.requestId } });
const normId = v => String(v || '').replace(/-/g, '').toLowerCase();
function readProp(p) {
  if (!p || typeof p !== 'object') return undefined;
  switch (p.type) {
    case 'number': return p.number;
    case 'select': return p.select ? p.select.name : null;
    case 'date': return p.date ? p.date.start : null;
    case 'title': return (p.title || []).map(t => t.plain_text || '').join('');
    case 'formula': { const f = p.formula || {}; const x = f[f.type]; return x === undefined ? null : x; }
    default: return null;
  }
}
const v = (page, name) => { const x = readProp((page.properties || {})[name]); return x === undefined ? null : x; };
const num = (page, name) => { const x = v(page, name); return typeof x === 'number' && isFinite(x) ? x : null; };
const londonDate = iso => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
const day = x => (typeof x !== 'string' || !x ? null : x.length <= 10 ? x : londonDate(x));
const titleOf = page => { for (const k of Object.keys(page.properties || {})) if (page.properties[k] && page.properties[k].type === 'title') return readProp(page.properties[k]) || 'Untitled'; return 'Untitled'; };
function privacyOf(page) {
  const s = v(page, 'Effective Sensitivity');
  if (typeof s !== 'string' || /failing closed|unknown|missing/i.test(s)) return null;
  return /private/i.test(s) ? true : /normal/i.test(s) ? false : null;
}
const ANSWERS = [
  { value: 'out_of_time', label: 'Ran out of time' },
  { value: 'more_important', label: 'Something more important came up' },
  { value: 'bigger', label: 'Turned out bigger' },
  { value: 'avoiding', label: 'Avoiding it' },
];
const ANSWER_LABEL = Object.fromEntries(ANSWERS.map(a => [a.value, a.label]));
const REASON_LABEL = { briefing_top: 'In this morning’s top 3', scheduled: 'Scheduled for the day', due: 'Due that day' };

// Postgres: the day and its rows
const pgRow = ($('Read review items').first() || {}).json || {};
if (typeof pgRow.items === 'string') { try { pgRow.items = JSON.parse(pgRow.items); } catch (e) { pgRow.items = null; } }
if (pgRow.error || !Array.isArray(pgRow.items) || !/^\d{4}-\d{2}-\d{2}$/.test(String(pgRow.review_date || ''))) return unavailable('The review could not be read just now');
const date = pgRow.review_date;
const rows = new Map(pgRow.items.map(r => [normId(r.task_id), r]));

// Notion: pages from every result page of the query
const pages = new Map();
for (const it of $('Notion query (reviews)').all()) {
  const j = it.json || {};
  if (j.error || j.object === 'error' || !Array.isArray(j.results)) return unavailable('Notion could not be read just now');
  for (const p of j.results) if (p && p.object === 'page' && !p.in_trash && !p.archived) pages.set(normId(p.id), p);
}
const last = $('Notion query (reviews)').all().slice(-1)[0];
if (last && last.json && last.json.has_more === true) return unavailable('Notion could not be read in full just now');

// The day's tasks: every stored row, plus anything planned that day that isn't stored yet (added after 20:30, or
// before the questions open). Cancelled tasks drop out unless a row holds them.
const ids = new Set(rows.keys());
for (const [id, p] of pages) {
  if (rows.has(id)) continue;
  const planned = day(v(p, 'Scheduled For')) === date || day(v(p, 'Due Date')) === date;
  if (planned && v(p, 'Status') !== 'Cancelled') ids.add(id);
}
const open = pgRow.items.length > 0 && pgRow.items.some(r => !r.closed);
const state = !pgRow.items.length ? 'not_ready' : open ? 'open' : 'closed';
let omitted = 0, missingPages = 0;
const tasks = [];
for (const id of ids) {
  const r = rows.get(id) || null;
  const p = pages.get(id) || null;
  if (!p) { missingPages += 1; continue; }   // a stored task Notion no longer returns (trashed or moved far away)
  const priv = privacyOf(p);
  if (priv === null) { omitted += 1; continue; }
  const status = v(p, 'Status') || 'Inbox';
  const est = num(p, 'Est. Minutes'), act = num(p, 'Actual Minutes');
  const completed = status === 'Completed';
  const cancelled = status === 'Cancelled';
  const answer = r && r.answer ? r.answer : null;
  tasks.push({
    ref: { id: p.id, title: titleOf(p), url: p.url, private: priv },
    status, completed, cancelled,
    plannedReason: r ? r.planned_reason : (day(v(p, 'Scheduled For')) === date ? 'scheduled' : 'due'),
    plannedLabel: REASON_LABEL[r ? r.planned_reason : (day(v(p, 'Scheduled For')) === date ? 'scheduled' : 'due')],
    inReview: !!r,
    estMinutes: est === null ? null : Math.round(est), actualMinutes: act === null ? null : Math.round(act),
    deferCount: Math.max(0, Math.round(num(p, 'Defer Count') || 0)),
    answer, answerLabel: answer ? ANSWER_LABEL[answer] || answer : null,
    canAnswer: !!r && !r.closed && !completed && !cancelled,
    needsMinutes: completed && act === null,
    expected: { status, actualMinutes: act === null ? null : Math.round(act) },
  });
}
const ORDER = { briefing_top: 0, scheduled: 1, due: 2 };
tasks.sort((a, b) => (a.completed - b.completed) || (ORDER[a.plannedReason] - ORDER[b.plannedReason]) || a.ref.title.localeCompare(b.ref.title));
const live = tasks.filter(t => !t.cancelled);
const counts = {
  planned: live.length, completed: live.filter(t => t.completed).length, open: live.filter(t => !t.completed).length,
  answered: live.filter(t => !t.completed && t.answer).length, toAnswer: live.filter(t => t.canAnswer && !t.answer).length,
  missingMinutes: live.filter(t => t.needsMinutes).length,
};
const warnings = [];
if (missingPages) warnings.push({ code: 'partial_rollup', message: `${missingPages} planned task${missingPages === 1 ? ' is' : 's are'} no longer in Notion` });
// Contract 1.7 (Phase 6B): the latest weekly review from the two weeks up to this day, as 07_weekly_review stored it
let weekly = null;
if (pgRow.weekly) {
  let w = pgRow.weekly;
  try { if (typeof w === 'string') w = JSON.parse(w); if (typeof w.review === 'string') w.review = JSON.parse(w.review); } catch (e) { w = null; }
  if (w && w.review && Array.isArray(w.review.sections)) weekly = { weekStart: w.week_start, weekEnd: w.week_end, generatedAt: w.generated_at, source: w.source,
    lead: w.review.lead || '', sections: w.review.sections, recommendations: w.review.recommendations || [], numbers: w.review.numbers || {} };
  else warnings.push({ code: 'formula_unreadable', message: 'The weekly review could not be read' });
}
const now = new Date().toISOString();
return respond(200, { schemaVersion: '1.0', resource: 'reviews', generatedAt: now, sourceSyncedAt: now, stale: false, cacheAgeSeconds: 0,
  data: { date, today: C.today, state, opensAt: '20:30', closesAt: '06:30', dayOverCapacity: pgRow.items.length ? (pgRow.items[0].day_over_capacity ?? null) : null,
    tasks, counts, answers: ANSWERS, weekly },
  omitted: { sensitivityUnknown: omitted }, warnings });
