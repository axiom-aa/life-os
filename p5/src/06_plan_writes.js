// Node: Plan writes — Code, Run Once for All Items. After "Read earlier briefing" (today's stored row, if any).
// One item per task to look at: the new top 3 (want "set") and tasks an earlier run today set that are no longer
// in the top 3 (want "clear"). Nothing to look at → one { none: true } item, so "Any to check?" routes around.
const A = $('Assemble briefing').first().json;
const earlier = $input.all().map(i => i.json).find(j => j && Array.isArray(j.ids)) || null;
if (!A.writes_on) fail('Plan writes ran with writes off (wiring)');
const today = A.briefing_date;
const top = A.set_scheduled_for ? (A.scheduled_ids || []).map(dash) : [];
if (top.length > 3) fail(`top has ${top.length} tasks; at most 3 may get Scheduled For`);
const topSet = new Set(top.map(normId));
const earlierIds = (earlier ? earlier.ids : []).map(dash);
const clear = A.set_scheduled_for ? earlierIds.filter(id => !topSet.has(normId(id))) : [];
if (clear.length > 10) fail(`an earlier run today lists ${clear.length} scheduled tasks; refusing to clear more than 10`);
const items = [
  ...top.map(id => ({ task_id: id, want: 'set', today })),
  ...clear.map(id => ({ task_id: id, want: 'clear', today })),
];
return items.length ? items.map(json => ({ json })) : [{ json: { none: true, today } }];
