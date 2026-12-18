// Node: Decide writes — Code, Run Once for All Items. After "Read task" (GET /v1/pages/{id}, one per planned item).
// set: only when Scheduled For isn't already today. clear: only when it still reads today (you may have moved it).
// Writes nothing itself. Nothing to write → one { none: true } item, so "Any writes?" routes around.
const plan = $('Plan writes').all().map(i => i.json);
const pages = $input.all().map(i => i.json);
const byId = new Map(pages.filter(p => p && p.id).map(p => [normId(p.id), p]));
const out = [], notes = [];
for (const it of plan) {
  const p = byId.get(normId(it.task_id));
  if (!p || p.object !== 'page') { notes.push({ task_id: it.task_id, want: it.want, outcome: 'unreadable' }); continue; }
  if (p.in_trash || p.archived) { notes.push({ task_id: it.task_id, want: it.want, outcome: 'in_trash' }); continue; }
  if (!hasProp(p, 'Scheduled For')) fail('Tasks is missing "Scheduled For" (renamed?)');
  const before = dateOf(p, 'Scheduled For');
  if (it.want === 'set') {
    if (before === it.today) notes.push({ task_id: it.task_id, want: 'set', outcome: 'already', before });
    else out.push({ task_id: it.task_id, action: 'set', before, value: it.today });
  } else {
    if (before === it.today) out.push({ task_id: it.task_id, action: 'clear', before, value: null });
    else notes.push({ task_id: it.task_id, want: 'clear', outcome: 'left', before });   // you changed it: leave it
  }
}
const body = w => ({ properties: { 'Scheduled For': { date: w.value === null ? null : { start: w.value } } } });
return out.length ? out.map(w => ({ json: { ...w, body: body(w), notes } })) : [{ json: { none: true, notes } }];
