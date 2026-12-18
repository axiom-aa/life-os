// Node: Finish close (sub_close_review) — Code. After "Write Defer Count" → "Read back": which Defer Count writes
// held; which days can close (a day closes only when every not-done item on it was counted, so a failed write is
// retried tomorrow and its Reviews row is never written twice); the review_items update; the Reviews rows; and the
// escalations (Defer Count reaching 5: one Decision Queue row, P6-5).
const PR = $('Prepare').first().json;
const plan = $('Plan close').first().json.plan;
const ran = n => { try { return $(n).isExecuted; } catch (e) { return false; } };
const okTask = new Set();
if (plan.writes.length && ran('Read back')) {
  const back = $('Read back').all();
  plan.writes.forEach((w, n) => {
    const j = (back[n] || {}).json || {};
    if (j.object === 'page' && normId(j.id) === normId(w.task_id) && num(j, 'Defer Count') === w.after) okTask.add(normId(w.task_id));
  });
}
const failedWrites = plan.writes.filter(w => !okTask.has(normId(w.task_id)));
const failedDates = new Set(plan.items.filter(i => i.countDefer && !okTask.has(normId(i.task_id))).map(i => i.review_date));
// An item whose task couldn't be read stays open (and keeps its day open): never close on a guess.
plan.items.filter(i => !i.readable).forEach(i => failedDates.add(i.review_date));
const closing = plan.items.filter(i => !failedDates.has(i.review_date));
const updates = closing.map(i => ({ id: i.id, completed: i.done, classification: i.classification,
  defer_counted: i.countDefer ? true : false }));

const titleOfTask = new Map(plan.writes.map(w => [normId(w.task_id), w]));
const dates = [...new Set(closing.map(i => i.review_date))].sort();
const reviewRows = dates.map(d => {
  const its = closing.filter(i => i.review_date === d && !i.cancelled);
  const c = k => its.filter(i => i.classification === k).length;
  const notDone = its.filter(i => !i.done);
  let privateMisses = 0;
  const misses = notDone.map(i => {
    const w = titleOfTask.get(normId(i.task_id));
    if (!w || w.priv !== false) { privateMisses += 1; return null; }
    return `- ${w.title}: ${CLASS_LABELS[i.classification] || 'Unreviewed'}`;
  }).filter(Boolean);
  if (privateMisses) misses.push(`- ${plural(privateMisses, 'private task')}`);
  const unreviewed = c('unreviewed');
  if (unreviewed) misses.push(`Unreviewed: ${unreviewed}`);
  const rt = s => [{ type: 'text', text: { content: String(s).slice(0, 1900) } }];
  return { review_date: d, body: { parent: { type: 'data_source_id', data_source_id: PR.dataSources.reviews }, properties: {
    Title: { title: rt(`${PR.is_test ? 'ZZ Test — ' : ''}Daily review ${d}`) }, Type: { select: { name: 'Daily' } }, Date: { date: { start: d } },
    Planned: { number: its.length }, Completed: { number: its.length - notDone.length }, Deferred: { number: notDone.length },
    'Count — Failure': { number: c('failure') }, 'Count — Reprioritisation': { number: c('reprioritisation') },
    'Count — Bad Planning': { number: c('bad_planning') }, 'Count — Avoidance': { number: c('avoidance') },
    Misses: { rich_text: misses.length ? rt(misses.join('\n')) : [] }, Sensitivity: { select: { name: 'Normal' } },
  } } };
});

// Escalations: Defer Count crossed 5 in this close (once per task)
const escalations = plan.writes.filter(w => okTask.has(normId(w.task_id)) && w.before < 5 && w.after >= 5).map(w => {
  const priv = w.priv !== false;
  const rt = s => [{ type: 'text', text: { content: String(s).slice(0, 1900) } }];
  return { task_id: w.task_id, body: { parent: { type: 'data_source_id', data_source_id: PR.dataSources.dq }, properties: {
    Conflict: { title: rt((PR.is_test ? 'ZZ Test — ' : '') + (priv ? `A private task was deferred ${w.after} times` : `Deferred ${w.after} times: ${w.title}`)) },
    Type: { select: { name: 'Repeated Deferral' } }, Severity: { select: { name: 'Medium' } }, Status: { select: { name: 'Awaiting You' } },
    'Authority Level': { select: { name: '2 — Ask first' } }, Detected: { date: { start: PR.today } },
    Sensitivity: { select: { name: priv ? 'Private' : 'Normal' } },
    ...(w.projects.length ? { 'Affected Projects': { relation: w.projects.slice(0, 1).map(id => ({ id })) } } : {}),
    Recommendation: { rich_text: rt('Decide what this task needs; deferring it again changes nothing.') },
    Rationale: { rich_text: rt(`It has been planned and not done ${w.after} times. Repeated deferral usually means the task is unclear, too big, or not actually a priority.`) },
    'Options & Costs': { rich_text: rt('1. Protected block: book a fixed time for it this week (costs that time).\n2. Reduce scope: cut it to a first step that fits one session (costs the rest, for now).\n3. Delegate: hand it to someone else (costs coordination).\n4. Drop it: cancel it (costs the outcome; frees the slot).') },
  } } };
});
return [{ json: { updates, updates_json: JSON.stringify(updates), reviewRows, escalations,
  counts: { open: plan.items.length, closing: closing.length, keptOpen: plan.items.length - closing.length, deferWrites: plan.writes.length,
    deferFailed: failedWrites.length, reviewRows: reviewRows.length, escalations: escalations.length, unreadable: plan.unreadable } } }];
