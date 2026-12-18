// Node: Plan close (sub_close_review) — Code. For every open review item: was it done after all, its class
// (your answer, or Unreviewed), and the Defer Count it now needs. Defer Count goes up once per task per day not done
// (P6-4). Output: one item per task whose Defer Count changes (for "Write Defer Count"); the plan rides along.
const PR = $('Prepare').first().json;
const rows = $('Read open').all().map(i => i.json || {}).filter(r => r.id);
const pages = new Map();
$('Get pages').all().forEach((it, n) => {
  const j = it.json || {};
  const want = $('Build reads').all()[n] ? normId($('Build reads').all()[n].json.task_id) : null;
  if (j.object === 'page' && want && normId(j.id) === want) pages.set(want, j);
});
const items = [];
const byTask = new Map();
for (const r of rows) {
  const tid = normId(r.task_id);
  const page = pages.get(tid) || null;
  const gone = page && (page.in_trash || page.archived);
  const status = page ? text(page, 'Status') : null;
  const done = r.completed === true || status === 'Completed';
  const cancelled = status === 'Cancelled' || gone;
  let classification = null;
  if (!done && !cancelled) classification = r.answer ? classify(r.answer, r.day_over_capacity) : 'unreviewed';
  const countDefer = !done && !cancelled && r.defer_counted !== true && !!page;
  const it = { id: Number(r.id), review_date: String(r.review_date).slice(0, 10), task_id: dash(tid), done, cancelled, readable: !!page,
    classification, countDefer, answer: r.answer || null };
  items.push(it);
  if (countDefer) {
    const t = byTask.get(tid) || { task_id: dash(tid), add: 0, before: page ? Math.max(0, Math.round(num(page, 'Defer Count') || 0)) : null,
      title: page ? titleOf(page) : null, priv: page ? privacyOf(page, 'tasks') : null,
      projects: page ? rels(page, 'Project') : [], ids: [] };
    t.add += 1; t.ids.push(it.id); byTask.set(tid, t);
  }
}
const writes = [...byTask.values()].map(t => ({ ...t, after: t.before + t.add }));
const plan = { items, writes, unreadable: items.filter(i => !i.readable).length };
// "Write Defer Count" gets one item per write; with nothing to write, a single marker item so the flow continues.
if (!writes.length) return [{ json: { plan, skip: true } }];
return writes.map(w => ({ json: { plan, skip: false, task_id: w.task_id, after: w.after,
  url: `https://api.notion.com/v1/pages/${w.task_id}`, body: { properties: { 'Defer Count': { number: w.after } } } } }));
