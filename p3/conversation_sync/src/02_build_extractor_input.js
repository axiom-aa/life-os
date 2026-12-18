// n8n Code node "Build extractor input" (01_conversation_sync). Runs inside n8n: $input, $(), $now and $runIndex are n8n globals.
// Build extractor input. Gate 3A; decisionIndex added after Gate 3D so the
// validator can check that every flagged conflict names a real record.
const TERMINAL_GOAL = ['Achieved', 'Abandoned', 'Superseded'];
const TERMINAL_PROJECT = ['Completed', 'Archived'];
const DECISION_IN_FORCE = ['Active', 'Validated'];
const DECISION_WINDOW_DAYS = 90;

// A read with Always Output Data returns [{}] when empty: keep only real rows
const rows = (node) => $(node).all().map(i => i.json).filter(j => typeof j.id === 'string');
const txt = (s) => (typeof s === 'string' && s.trim() !== '') ? s.trim() : '—';

const areas = rows('Read Areas');
const goals = rows('Read Goals');
const projects = rows('Read Projects');
const decisions = rows('Read Decisions');

if (areas.length !== 12) throw new Error(`Expected 12 Areas, got ${areas.length}`);

const areaName = Object.fromEntries(areas.map(a => [a.id, a.name]));
const namesOf = (ids) => {
  const list = (Array.isArray(ids) ? ids : []).map(id => areaName[id] ?? `unknown area ${id}`);
  return list.length ? list.join(', ') : 'none';
};
const goalTitle = Object.fromEntries(goals.map(g => [g.id, g.name]));

const liveGoals = goals.filter(g => !TERMINAL_GOAL.includes(g.property_status));
const liveProjects = projects.filter(p => !TERMINAL_PROJECT.includes(p.property_status));

const cutoff = new Date(Date.now() - DECISION_WINDOW_DAYS * 86400000).toISOString().slice(0, 10);
const recentDecisions = decisions.filter(d => {
  const inForce = d.property_status === null || d.property_status === undefined
    || DECISION_IN_FORCE.includes(d.property_status);
  const date = d.property_date?.start ?? null;
  return inForce && (date === null || date >= cutoff); // undated decisions are kept, not hidden
});

const goalLines = liveGoals.map(g =>
  `- [${g.id}] ${g.name} | Area: ${namesOf(g.property_area)} | Secondary: ${namesOf(g.property_secondary_areas)} | Status: ${g.property_status ?? 'unset'}`);
const projectLines = liveProjects.map(p => {
  const goal = (p.property_goal ?? []).map(id => goalTitle[id] ?? id).join(', ') || 'none';
  return `- [${p.id}] ${p.name} | Area: ${namesOf(p.property_area)} | Secondary: ${namesOf(p.property_secondary_areas)} | Status: ${p.property_status ?? 'unset'} | Goal: ${goal}`;
});
const decisionLines = recentDecisions.map(d =>
  `- [${d.property_date?.start ?? 'undated'}] ${d.name} | Area: ${namesOf(d.property_area)} | Chose: ${txt(d.property_chosen_option)} | Reason: ${txt(d.property_reason)}`);

const block = (lines) => lines.length ? lines.join('\n') : '(none)';
const n = $('Normalise').first().json;

const userMessage = [
  `CAPTURED_AT: ${n.capturedAt}`,
  `SOURCE: ${n.source}`,
  `CONVERSATION_ID: ${n.conversationId}`,
  `TITLE: ${n.title}`,
  `URL: ${n.url}`,
  ``,
  `AVAILABLE AREAS (closed list — do not invent):`,
  areas.map(a => `- ${a.name}: ${txt(a.property_description)}`).join('\n'),
  ``,
  `EXISTING GOALS (every status except finished or dropped):`,
  block(goalLines),
  ``,
  `EXISTING PROJECTS (every status except completed or archived):`,
  block(projectLines),
  ``,
  `RECENT DECISIONS (in force, last ${DECISION_WINDOW_DAYS} days, for contradiction detection):`,
  block(decisionLines),
  ``,
  `=== TRANSCRIPT ===`,
  n.transcript,
].join('\n');

return [{
  json: {
    userMessage,
    areaNames: areas.map(a => a.name),
    areaIdByName: Object.fromEntries(areas.map(a => [a.name, a.id])),
    goalIndex: liveGoals.map(g => ({ id: g.id, title: g.name, status: g.property_status ?? null, areaIds: g.property_area ?? [] })),
    projectIndex: liveProjects.map(p => ({ id: p.id, title: p.name, status: p.property_status ?? null, areaIds: p.property_area ?? [], goalIds: p.property_goal ?? [] })),
    decisionIndex: recentDecisions.map(d => ({ id: d.id, title: d.name })),
    counts: { areas: areas.length, goals: liveGoals.length, projects: liveProjects.length, decisions: recentDecisions.length, transcriptChars: n.transcript.length },
  }
}];
