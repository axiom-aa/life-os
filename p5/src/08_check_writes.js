// Node: Check writes — Code, Run Once for All Items. After "Read back" (GET each written task again).
// A write counts only when the read-back value is what was written.
const writes = $('Decide writes').all().map(i => i.json);
const reads = $input.all().map(i => i.json);
const byId = new Map(reads.filter(p => p && p.object === 'page' && p.id).map(p => [normId(p.id), p]));
const results = writes.map((w, i) => {
  const p = byId.get(normId(w.task_id)) || (reads[i] && reads[i].object === 'page' ? reads[i] : null);
  if (!p) return { task_id: w.task_id, action: w.action, before: w.before, ok: false, outcome: 'unverified' };
  const after = dateOf(p, 'Scheduled For');
  const ok = after === w.value;
  return { task_id: w.task_id, action: w.action, before: w.before, after, ok, outcome: ok ? (w.action === 'set' ? 'set' : 'cleared') : 'mismatch' };
});
return [{ json: { results } }];
