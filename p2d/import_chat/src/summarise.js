// import_chat · Summarise. What happened to every item, written on the import's page, and the status to set.
const all = allResults();
const asked = n => (ranI(n) ? $(n).all().map(i => i.json).filter(j => !j.skip) : []);
const got = n => (ranI(n) ? $(n).all().map(i => i.json || {}) : []);
const fu = asked('Follow-ups'), fuRes = got('Follow-up write');
// A write retried after a timeout or a Notion 429/5xx counts by its retry's answer
const retried = asked('Failed writes'), retriedRes = got('Retry writes');
retried.forEach((f, j) => { if (retriedRes[j]) fuRes[f.index] = retriedRes[j]; });
const obs = asked('Observations'), obsRes = got('Record observation');
const pl = asked('Plans'), plRes = got('Draft plans');
const KIND = { GOAL: 'Goal', ASPIRATION: 'Aspiration', PROJECT: 'Project', TASK: 'Task', DECISION: 'Decision', COMMITMENT: 'Commitment', IDEA: 'Idea' };
const link = r => (r.res.url ? `[${r.title}](${r.res.url})` : r.title);
const sec = { created: [], matched: [], inbox: [], needs: [], plans: [], problems: [] };
for (const r of all) {
  const o = r.res.outcome, k = KIND[r.ladder] || r.ladder;
  if (o === 'created') sec.created.push(`- ${k}: ${link(r)}${r.ladder === 'GOAL' ? ' (Incubating)' : r.ladder === 'PROJECT' ? ' (Incubating)' : r.ladder === 'TASK' ? ' (Inbox)' : ''}`);
  else if (o === 'matched' || o === 'updated' || o === 'inbox_incremented') sec.matched.push(`- ${k} "${r.title}" → ${link(r)}${o === 'inbox_incremented' ? ' (mention count raised)' : ''}`);
  else if (o === 'inbox') sec.inbox.push(`- ${k} "${r.title}" → ${link(r)}${['IDEA', 'ASPIRATION'].includes(r.ladder) ? '' : ` (${r.res.reason || 'to check'})`}`);
  else if (o === 'queued' && !(r.res.proposals || []).length) sec.needs.push(`- ${k} "${r.title}": ${r.res.reason || 'needs your decision'}`);
  else if (o === 'error') sec.problems.push(`- ${k} "${r.title}" was not imported: ${r.res.reason}`);
  for (const p of r.res.proposals || []) sec.needs.push(`- ${p.summary}`);
  // On an existing goal nothing is overwritten: say what the chat had, for you to compare
  if (r.ladder === 'GOAL' && o !== 'created' && o !== 'error') {
    const g = JOB.goals.find(x => x.key === r.key) || {}; const w = g.writes || {};
    const bits = [w.target !== null && w.target !== undefined ? `target ${w.target}` : '', w.targetDate ? `target date ${w.targetDate}` : '', w.baseline !== null && w.baseline !== undefined ? `baseline ${w.baseline}` : '']
      .filter(Boolean);
    if (bits.length) sec.needs.push(`- "${r.title}" matched your existing goal; the chat had ${bits.join(', ')}. Not applied: change it there if you want them.`);
  }
}
fu.forEach((f, i) => {
  const r = fuRes[i] || {};
  let ok = r.object === 'page' || r.object === 'page_markdown' || (f.expect === null && !r.error && r.object !== 'error');
  if (ok && f.expect) {
    const P = r.properties || {};
    for (const [prop, want] of Object.entries(f.expect)) {
      const v = P[prop] || {};
      const have = v.type === 'select' ? (v.select && v.select.name) : v.type === 'number' ? v.number : v.type === 'date' ? (v.date && v.date.start) : v.type === 'relation' ? (v.relation || []).length : v.type === 'rich_text' ? (v.rich_text || []).map(t => t.plain_text || '').join('') : undefined;
      if (have !== want) ok = false;
    }
  }
  if (!ok) { const t = (all.find(x => x.key === f.key) || {}).title || f.key; sec.problems.push(`- "${t}": the ${f.what} could not be confirmed; check it in Notion`); }
});
obs.forEach((o, i) => {
  const r = obsRes[i] || {}; const t = (all.find(x => x.key === o.key) || {}).title || o.key;
  if (r.status === 'applied' || r.status === 'recorded') return;
  sec.problems.push(`- "${t}": the current figure (${o.args.value}) was not recorded${r.status ? ` (${r.status}${r.message ? ': ' + String(r.message).slice(0, 120) : ''})` : ''}. Record it from the goal in the app.`);
});
pl.forEach((p, i) => {
  const r = plRes[i] || {}; const t = (all.find(x => x.key === p.key) || {}).title || p.key;
  if (r.ok === true && r.outcome === 'queued') sec.plans.push(`- "${t}": plan translated and waiting for your approval in Decisions${r.url ? ` ([open](${r.url}))` : ''}${r.verdict ? `, ${({ achievable: 'fits the target date', tight: 'tight for the target date', unrealistic: 'does not fit the target date', no_target_date: 'no target date yet', unknown: 'capacity unknown' })[r.verdict] || r.verdict}` : ''}`);
  else if (r.outcome === 'skipped') sec.plans.push(`- "${t}": no new plan (${r.reason || 'skipped'})`);
  else sec.plans.push(`- "${t}": the plan could not be drafted (${String(r.reason || (typeof r.error === 'string' ? r.error : r.error && r.error.message) || 'no answer').slice(0, 160)}). Use "Plan this goal" in the app.`);
});
const L = ['## Import result', `Imported from ${JOB.label} on ${JOB.today}: ${all.length} item${all.length === 1 ? '' : 's'}. Each was checked against what you already have.`];
const put = (h, a) => { if (a.length) L.push('', `### ${h}`, ...a); };
put('Created', sec.created);
put('Matched to what you already have (nothing new made)', sec.matched);
put('In your Inbox', sec.inbox);
put('Plans', sec.plans);
put('Needs you', sec.needs);
put('Not done', sec.problems);
const failedAll = all.length > 0 && all.every(r => r.res.outcome === 'error');
return [{ json: { markdown: L.join('\n'), status: failedAll ? 'Failed' : 'Reconciled', counts: Object.fromEntries(Object.entries(sec).map(([k, v]) => [k, v.length])) } }];
