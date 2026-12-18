// Node: Collect writes — Code, Run Once for All Items. Reached from exactly one of: "Any to check?" (nothing to
// check), "Any writes?" (nothing to write) or "Check writes". Builds what "Store briefing" saves.
const A = $('Assemble briefing').first().json;
const ran = n => { try { return $(n).isExecuted; } catch (e) { return false; } };
const notes = ran('Decide writes') ? ($('Decide writes').first().json.notes || []) : [];
const results = ran('Check writes') ? $('Check writes').first().json.results : [];
const all = [...notes, ...results];
const scheduled = all.filter(r => (r.outcome === 'set' || r.outcome === 'already')).map(r => dash(r.task_id));
const failures = all.filter(r => ['unreadable', 'in_trash', 'unverified', 'mismatch'].includes(r.outcome))
  .map(r => ({ task_id: dash(r.task_id), want: r.want || r.action, outcome: r.outcome }));
const count = o => all.filter(r => r.outcome === o).length;
const writes = { set: count('set'), already: count('already'), cleared: count('cleared'), left: count('left'), failed: failures.length };
const inputs = { ...A.inputs, writes: { ...writes, failures, results: all.map(r => ({ task_id: dash(r.task_id), outcome: r.outcome, before: r.before ?? null })) } };
return [{ json: {
  params: [A.user_id, A.briefing_date, A.inputs.run_kind === 'scheduled' ? 'scheduled' : 'manual',
    JSON.stringify(A.briefing), JSON.stringify(inputs), A.model, A.prompt_version, `{${scheduled.join(',')}}`],
  scheduled_ids: scheduled, writes, failures,
} }];
