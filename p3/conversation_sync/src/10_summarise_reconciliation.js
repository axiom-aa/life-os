// n8n Code node "Summarise reconciliation" (01_conversation_sync). Runs inside n8n: $input, $(), $now and $runIndex are n8n globals.
// Summarise reconciliation. After the loop. Gate 3C, revised after Gate 3D.
// Builds three Notion bodies:
//   appendBody    → a "Sync result" (and "Also noted") section at the end of the conversation page
//   approvalBody  → ONE "Review sync" row in the Decision Queue per sync, holding
//                   changes to approve, possible conflicts and questions to answer
//   statusBody    → Sync Status = Reconciled
// Input is either the loop's "done" output (results) or, when nothing was extracted,
// the Check conversation write item (no results).
// Field names needsApproval / approvalBody are kept so the existing If and HTTP nodes need no change.
// After fixes 5–7:
//   - A question about an item the reconciler matched to an existing record is already
//     settled. It is listed on the page under "Settled by the sync", not sent to the queue.
//   - Assistant suggestions held back by Validate extraction are listed on the page.

const results = $input.all().map(i => i.json).filter(j => typeof j.outcome === 'string');
const chk = $('Check conversation write').first().json;
const C = $('Context').first().json;
const n = $('Normalise').first().json;
const areaIdByName = $('Build extractor input').first().json.areaIdByName;
const ex = chk.extraction;
const convId = chk.conversationPageId;
const convUrl = `https://www.notion.so/${convId.replace(/-/g, '')}`;
const today = $now.setZone(C.timezone).toISODate();

const rt = (s) => {
  if (typeof s !== 'string' || s.trim() === '') return [];
  const out = [];
  for (let i = 0; i < s.length && out.length < 100; i += 2000) out.push({ type: 'text', text: { content: s.slice(i, i + 2000) } });
  return out;
};
const cap = (s) => s.charAt(0) + s.slice(1).toLowerCase();
const plural = (k, one, many) => `${k} ${k === 1 ? one : many}`;

// ---------- Counts and the one-line summary ----------
const LABEL = {
  created: 'created', updated: 'updated', matched: 'matched existing', inbox: 'to Inbox',
  inbox_incremented: 'repeat in Inbox (+1)', queued: 'awaiting review', noted: 'noted',
};
const counts = {};
for (const r of results) counts[r.outcome] = (counts[r.outcome] ?? 0) + 1;
const order = ['created', 'updated', 'matched', 'inbox_incremented', 'inbox', 'queued', 'noted'];
const summaryLine = results.length === 0
  ? (ex.nothing_to_extract ? 'Nothing to extract from this conversation.' : 'No items.')
  : order.filter(k => counts[k]).map(k => `${k === 'queued' ? '⚠' : '✓'} ${counts[k]} ${LABEL[k]}`).join(' · ');

// ---------- What needs the user: changes, conflicts, questions ----------
const allProposals = results.flatMap(r => Array.isArray(r.proposals) ? r.proposals : []);
const changes = allProposals.filter(p => p.kind !== 'conflict');
const reconcilerConflicts = allProposals.filter(p => p.kind === 'conflict');
const extractorConflicts = Array.isArray(ex.conflicts_flagged) ? ex.conflicts_flagged : [];

// Items the reconciler tied to an existing record: questions about them are settled
const SETTLED = ['matched', 'updated', 'inbox_incremented'];
const settledById = new Map(results.filter(r => SETTLED.includes(r.outcome) && typeof r.temp_id === 'string')
  .map(r => [r.temp_id, r]));
const allQuestions = (Array.isArray(ex.requires_confirmation) ? ex.requires_confirmation : [])
  .filter(q => typeof q?.question === 'string' && q.question.trim() !== '');
const isSettled = (q) => typeof q.temp_id === 'string' && settledById.has(q.temp_id);
const questions = allQuestions.filter(q => !isSettled(q));
const settledQuestions = allQuestions.filter(isSettled);

const conflictCount = reconcilerConflicts.length + extractorConflicts.length;
const needsApproval = changes.length + conflictCount + questions.length > 0;

const parts = [];
if (changes.length) parts.push(plural(changes.length, 'change to approve', 'changes to approve'));
if (conflictCount) parts.push(plural(conflictCount, 'possible conflict', 'possible conflicts'));
if (questions.length) parts.push(plural(questions.length, 'question', 'questions'));

// ---------- Page section ----------
const lines = results.map(r => {
  const link = r.url ? ` ([open](${r.url}))` : '';
  return `- **${cap(r.ladder)}** ${r.title} → ${LABEL[r.outcome] ?? r.outcome}${link}`;
});
const noted = results.filter(r => r.outcome === 'noted' && r.noted);
// Read straight from Validate extraction, so it does not depend on later nodes passing the field on
const vx = $('Validate extraction').first().json.extraction ?? {};
const suggestions = Array.isArray(vx.assistant_suggestions) ? vx.assistant_suggestions : [];
let md = `## Sync result\n\n${summaryLine}`;
if (lines.length) md += `\n\n${lines.join('\n')}`;
if (needsApproval) md += `\n\nWaiting for you in the Decision Queue: ${parts.join(', ')}.`;
if (settledQuestions.length) {
  md += '\n\nSettled by the sync (the item matched an existing record, so these were not queued):\n' +
    settledQuestions.map(q => {
      const r = settledById.get(q.temp_id);
      return `- ${q.question.trim()} → ${LABEL[r.outcome]}: ${r.title}${r.url ? ` ([open](${r.url}))` : ''}`;
    }).join('\n');
}
if (noted.length) {
  md += '\n\n## Also noted\n\n' + noted.map(r =>
    `- **${cap(r.ladder)}:** ${r.noted.title}${r.noted.detail ? ` — ${r.noted.detail}` : ''}`).join('\n');
}
if (suggestions.length) {
  md += '\n\n## Assistant suggestions (not recorded)\n\nProposed by the assistant, not said or adopted by you. ' +
    'If you want one, say so in a chat or add it by hand.\n\n' + suggestions.map(s =>
    `- **${cap(s.ladder)}:** ${s.title}${s.detail ? ` — ${s.detail}` : ''}`).join('\n');
}
const appendBody = {
  markdown_version: 'v2',
  type: 'insert_content',
  insert_content: { content: md, position: { type: 'end' } },
};

// ---------- One "Review sync" row ----------
let approvalBody = null;
if (needsApproval) {
  const anyL3 = changes.some(p => p.level === 3);
  const sevRank = { blocking: 4, high: 3, medium: 2, low: 1 };
  const worst = extractorConflicts.reduce((m, c) => Math.max(m, sevRank[String(c.severity).toLowerCase()] ?? 0), 0);
  let severity = 'Medium';
  if (worst >= 4) severity = 'Blocking';
  else if (worst === 3 || anyL3) severity = 'High';
  else if (changes.length === 0 && conflictCount === 0) severity = 'Low';

  // Type: approvals win; otherwise name the kind of conflict; questions alone are a plan check
  const CONFLICT_TYPE = { capacity: 'Capacity', deadline: 'Deadline Clash', priority: 'Priority Contradiction',
    duplicate: 'Duplicate Entity', contradiction: 'Priority Contradiction' };
  let type = 'Plan Approval';
  if (changes.length === 0 && conflictCount > 0) {
    const first = extractorConflicts[0];
    type = first ? (CONFLICT_TYPE[String(first.type).toLowerCase()] ?? 'Priority Contradiction') : 'Priority Contradiction';
  }

  const sections = [];
  if (changes.length) sections.push('TO APPROVE\n' + changes.map((p, i) =>
    `${i + 1}. [Level ${p.level}] ${p.summary}${p.evidence ? `\n   Evidence: "${p.evidence}"` : ''}`).join('\n'));
  if (conflictCount) sections.push('POSSIBLE CONFLICTS\n' + [
    ...extractorConflicts.map(c => `[${c.severity ?? 'unrated'}] ${c.description}`),
    ...reconcilerConflicts.map(p => p.summary),
  ].map((s, i) => `${i + 1}. ${s}`).join('\n'));
  if (questions.length) sections.push('QUESTIONS\n' + questions.map((q, i) => `${i + 1}. ${q.question.trim()}`).join('\n'));

  const recommendation = [
    changes.length ? 'Approve the changes that match what you meant, checking each against its quoted evidence.' : '',
    conflictCount ? 'For each conflict, say in Your Reasoning which side stands. The system never chooses for you.' : '',
    questions.length ? 'Answer each question in Your Reasoning. Where an answer is a decision, also record it in Decisions, because later syncs read Decisions, not this queue.' : '',
  ].filter(Boolean).join(' ');
  const rationale = [
    changes.length ? 'Changes to dates, targets, priorities, commitments or status are Level 2 or above, so code queued them instead of applying them. Agreement in a chat is not authorisation.' : '',
    conflictCount ? 'The sync found possible contradictions with existing records or recent decisions.' : '',
    questions.length ? 'The extractor could not settle these from the conversation and did not guess.' : '',
  ].filter(Boolean).join(' ');
  const options = [
    'Accepted: everything stands as listed. Costs nothing now; changes under TO APPROVE apply once Phase 7 is built.',
    'Modified: you resolve items your own way and write how in Your Reasoning. Use this for conflicts and questions.',
    'Rejected all: nothing changes. Records stay as they are, and the conversation brief keeps the detail.',
  ].join('\n');

  const areaIds = [...new Set(results
    .filter(r => (r.proposals ?? []).length && r.area !== null)
    .map(r => areaIdByName[r.area])
    .filter(id => typeof id === 'string'))];
  const affected = (db) => [...new Set(allProposals.filter(p => p.db === db && typeof p.target_id === 'string').map(p => p.target_id))];

  approvalBody = {
    parent: { data_source_id: C.dataSources.decisionQueue },
    properties: {
      Conflict: { title: rt(`Review sync: "${n.title}" (${parts.join(', ')})`) },
      Type: { select: { name: type } },
      Status: { select: { name: 'Awaiting You' } },
      Detected: { date: { start: today } },
      'Authority Level': { select: { name: anyL3 ? '3 — Never autonomous' : '2 — Ask first' } },
      Severity: { select: { name: severity } },
      Recommendation: { rich_text: rt(recommendation) },
      Rationale: { rich_text: rt(rationale) },
      'Competing Items': { rich_text: rt(`${sections.join('\n\n')}\n\nSource conversation: ${convUrl}`) },
      'Options & Costs': { rich_text: rt(options) },
      ...(areaIds.length ? { 'Affected Areas': { relation: areaIds.map(id => ({ id })) } } : {}),
      ...(affected('goals').length ? { 'Affected Goals': { relation: affected('goals').map(id => ({ id })) } } : {}),
      ...(affected('projects').length ? { 'Affected Projects': { relation: affected('projects').map(id => ({ id })) } } : {}),
      ...(n.sensitivity === 'Private' ? { Sensitivity: { select: { name: 'Private' } } } : {}),
    },
  };
}

return [{
  json: {
    conversationPageId: convId,
    summaryLine,
    counts,
    needsApproval,
    reviewParts: parts,
    settledQuestions: settledQuestions.length,
    heldBack: suggestions.length,
    appendBody,
    approvalBody,
    statusBody: { properties: { 'Sync Status': { select: { name: 'Reconciled' } } } },
  },
}];
