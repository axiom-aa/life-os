// import_chat · Follow-ups. What the preview confirmed and the reconciler doesn't write, for records made just now:
// goal fields (outcome type, baseline, target, target date, secondary Areas), a "Before import" note on the goal page,
// on new decisions the alternatives the chat considered, and on new tasks Created By Human plus the due date. Records that already existed are never changed here.
const all = allResults();
const rt = s => [{ type: 'text', text: { content: String(s).slice(0, 2000) } }];
const out = [];
for (const r of all) {
  if (r.res.outcome !== 'created' || !r.res.target_id) continue;
  const url = `https://api.notion.com/v1/pages/${r.res.target_id}`;
  if (r.res.db === 'goals') {
    const g = JOB.goals.find(x => x.key === r.key); if (!g || !g.writes) continue;
    const props = {}, expect = {};
    if (g.writes.outcomeType) { props['Outcome Type'] = { select: { name: g.writes.outcomeType } }; expect['Outcome Type'] = g.writes.outcomeType; }
    if (g.writes.baseline !== null && g.writes.baseline !== undefined) { props.Baseline = { number: g.writes.baseline }; expect.Baseline = g.writes.baseline; }
    if (g.writes.target !== null && g.writes.target !== undefined) { props.Target = { number: g.writes.target }; expect.Target = g.writes.target; }
    if (g.writes.targetDate) { props['Target Date'] = { date: { start: g.writes.targetDate } }; expect['Target Date'] = g.writes.targetDate; }
    if (g.secondaryAreaIds && g.secondaryAreaIds.length) { props['Secondary Areas'] = { relation: g.secondaryAreaIds.map(id => ({ id })) }; expect['Secondary Areas'] = g.secondaryAreaIds.length; }
    if (Object.keys(props).length) out.push({ key: r.key, what: 'goal fields', method: 'PATCH', url, body: { properties: props }, expect });
    const b = g.before || {};
    const L = [`## Before import`, `Imported from ${JOB.label} on ${JOB.today}.`];
    if (b.targetDateSetBy) L.push(`Target date set by ${b.targetDateSetBy === 'me' ? 'you' : 'the assistant'} in that chat.`);
    if ((b.doneSoFar || []).length) L.push('', '**Done before import**', ...b.doneSoFar.map(x => `- ${x}`));
    if ((b.openQuestions || []).length) L.push('', '**Open questions from that chat**', ...b.openQuestions.map(x => `- ${x}`));
    out.push({ key: r.key, what: 'goal page note', method: 'PATCH', url: `${url}/markdown`,
      body: { type: 'insert_content', insert_content: { content: L.join('\n') }, markdown_version: 'v2' }, expect: null });
  } else if (r.res.db === 'decisions') {
    // The reconciler writes only the decision, its reason and Chosen Option; the chat's alternatives go here
    const d = JOB.others.find(x => x.key === r.key); if (!d || !d.alternatives) continue;
    out.push({ key: r.key, what: 'alternatives considered', method: 'PATCH', url,
      body: { properties: { 'Alternatives Considered': { rich_text: rt(d.alternatives) } } }, expect: { 'Alternatives Considered': String(d.alternatives).slice(0, 2000) } });
  } else if (r.res.db === 'tasks') {
    const t = JOB.tasks.find(x => x.key === r.key); if (!t) continue;
    const props = { 'Created By': { select: { name: 'Human' } } }, expect = { 'Created By': 'Human' };
    if (t.due) { props['Due Date'] = { date: { start: t.due } }; expect['Due Date'] = t.due; }
    out.push({ key: r.key, what: 'task fields', method: 'PATCH', url, body: { properties: props }, expect });
  }
}
return out.length ? out.map(j => ({ json: j })) : [{ json: { skip: true } }];
