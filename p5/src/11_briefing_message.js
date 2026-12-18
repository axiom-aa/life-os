// Node: Briefing message — Code (in 05_daily_briefing, after "Store briefing"). The email version of today's
// briefing for sub_send_message: plain text, no Private records (contract §13: a count instead), no ids.
const A = $('Assemble briefing').first().json;
const b = A.briefing;
const isPriv = x => !x || x.private !== false;
let privateOmitted = 0;
const lines = [];
const mins = m => (m === null || m === undefined ? 'no estimate' : m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`);
lines.push(b.title, '', b.capacity.label + '.', b.load.label + '.', '');
lines.push('TODAY');
if (!b.top.length) lines.push('Nothing fits today.');
b.top.forEach(t => {
  if (isPriv(t.task.ref) || (t.goal && isPriv(t.goal.ref))) { privateOmitted += 1; return; }
  lines.push(`${t.rank}. ${t.task.ref.title} (${mins(t.task.estMinutes)}${t.task.energy ? `, ${t.task.energy}` : ''})`);
});
const def = b.deferred.filter(d => { const p = isPriv(d.task.ref) || (d.goal && isPriv(d.goal.ref)); if (p) privateOmitted += 1; return !p; });
if (def.length) { lines.push('', 'NOT TODAY'); def.forEach(d => lines.push(`- ${d.task.ref.title}: ${d.reasonLabel}.`)); }
const goals = (b.goals || []).filter(g => { const p = isPriv(g.ref); if (p) privateOmitted += 1; return !p; });
if (goals.length) { lines.push('', 'GOALS'); goals.forEach(g => lines.push(`- ${g.ref.title}: ${g.label}`)); }
const commits = (b.commitmentsDue || []).filter(c => { const p = isPriv(c.ref); if (p) privateOmitted += 1; return !p; });
if (commits.length) { lines.push('', 'COMMITMENTS DUE'); commits.forEach(c => lines.push(`- ${c.ref.title}: ${c.label}`)); }
if (b.decisionsWaiting && b.decisionsWaiting.count) lines.push('', b.decisionsWaiting.label + '.');
if (b.reward && b.reward.private === false) lines.push('', b.reward.label);
else if (b.reward) privateOmitted += 1;
// Free-form model prose may refer to another private item. Keep it inside the app.
if (b.top.length || def.length) lines.push('', 'Why each was chosen or left for later: open Today in the Life OS app.');
if (privateOmitted) lines.push('', `And ${privateOmitted} private item${privateOmitted === 1 ? '' : 's'}: open the Life OS app to see ${privateOmitted === 1 ? 'it' : 'them'}.`);
lines.push('', '(Sent by your Life OS. Planned at 06:30 from Notion; reply is not read.)');
return [{ json: {
  user_id: A.user_id, kind: 'briefing', slot: 'morning', unsolicited: true, priority: 'normal',
  thread_key: `briefing-${A.briefing_date}`, dedupe_key: `briefing-${A.briefing_date}`,
  push_text: 'Your briefing is ready', email_subject: `Your plan for ${b.title}`.slice(0, 120),
  email_text: lines.join('\n').slice(0, 20000), private_omitted: privateOmitted,
  ref: { briefingDate: A.briefing_date }, is_test: false,
} }];
