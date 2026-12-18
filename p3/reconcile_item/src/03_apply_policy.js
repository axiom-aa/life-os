// n8n Code node "Apply policy" (sub_reconcile_item). Runs inside n8n: $input, $(), $now and $runIndex are n8n globals.
// Apply policy. sub_reconcile_item, Gate 3C; distinct-chat counting added after Gate 3D.
// Turns the route and the Reconciler's decision into exactly one outcome:
// a Level 1 write (made by the next node and read back), Level 2/3 proposals
// (returned for the bundled review row), or a note. Authority is set here,
// in code, per action type. The model's action is only an input.
// Mention Count counts distinct CHATS, not syncs: a repeat from a chat that already
// counted (an earlier sync of the same conversation) does not raise it.

const D = $('Decide').first().json;
const r = $input.first().json;
const { item, plan, conversation: conv, context: ctx, candidates } = D;
const DS = ctx.dataSources;

const SAME = 0.90;      // above this: same entity
const DIFFERENT = 0.70; // below this: different entity; between: ambiguous

// ---------- Notion property helpers ----------
const rt = (s) => {
  if (typeof s !== 'string' || s.trim() === '') return [];
  const out = [];
  for (let i = 0; i < s.length && out.length < 100; i += 2000) out.push({ type: 'text', text: { content: s.slice(i, i + 2000) } });
  return out;
};
const titleProp = (s) => ({ title: rt(s) });
const text = (s) => ({ rich_text: rt(s) });
const select = (name) => ({ select: name === null ? null : { name } });
const rel = (ids) => ({ relation: ids.filter(id => typeof id === 'string' && id !== '').map(id => ({ id })) });
const date = (d) => ({ date: d === null ? null : { start: d } });
const number = (n) => ({ number: n });
const isNum = (n) => typeof n === 'number' && Number.isFinite(n);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const compact = (id) => (typeof id === 'string' ? id.replace(/-/g, '').toLowerCase() : '');

const areaId = item.area === null ? null : (ctx.areaIdByName[item.area] ?? null);
const isPrivate = item.mark_private === true || conv.private === true;
// Blank Sensitivity inherits the Area default; only ever write Private
const sens = isPrivate ? { Sensitivity: select('Private') } : {};
const parentGoal = item.parent_db === 'goals' ? item.parent_id : null;
const parentProject = item.parent_db === 'projects' ? item.parent_id : null;
const sameChat = new Set((Array.isArray(ctx.sameChatPageIds) ? ctx.sameChatPageIds : [conv.pageId]).map(compact));

// ---------- Result shape (identical on every path) ----------
const result = (outcome, extra = {}) => ({
  user_id: D.user_id,
  temp_id: item.temp_id,
  ladder: item.ladder,
  title: item.title,
  area: item.area,
  outcome,          // created | updated | matched | inbox | inbox_incremented | queued | noted
  db: null,
  target_id: null,
  url: null,
  level: null,
  similarity: null,
  reason: '',
  proposals: [],    // Level 2/3 changes for the bundled Decision Queue row
  noted: null,
  write: null,      // { method, url, body, expect } — made by "Write to Notion"
  ...extra,
});
const proposal = (level, summary, extra = {}) => ({
  level, summary, temp_id: item.temp_id, ladder: item.ladder, title: item.title, area: item.area,
  evidence: item.evidence, ...extra,
});
const dueProposal = (label, targetTitle) => (item.due === null ? [] : [proposal(2,
  `Set ${label} on "${targetTitle}" to ${item.due} (${item.explicitness === 'explicit' ? 'stated' : 'inferred'})`)]);

// ---------- Write builders ----------
const create = (db, properties, extra = {}) => ({
  method: 'POST',
  url: 'https://api.notion.com/v1/pages',
  body: { parent: { data_source_id: DS[db] }, properties },
  expect: { kind: 'title', value: item.title },
  ...extra,
});
const patch = (pageId, properties, expect) => ({
  method: 'PATCH',
  url: `https://api.notion.com/v1/pages/${pageId}`,
  body: { properties },
  expect,
});

const inboxWrite = (type, suggestedAction, reason, extraDetail = '') => create('inbox', {
  Item: titleProp(item.title),
  Type: select(type),
  Detail: text([item.detail, extraDetail, reason ? `Why it is here: ${reason}` : ''].filter(s => typeof s === 'string' && s !== '').join('\n\n')),
  Evidence: text(item.evidence),
  Confidence: number(item.confidence),
  ...(areaId !== null ? { 'Suggested Area': rel([areaId]) } : {}),
  ...(suggestedAction !== null ? { 'Suggested Action': select(suggestedAction) } : {}),
  Status: select('New'),
  'Mention Count': number(1),
  Created: date(conv.date),
  'Source Conversation': rel([conv.pageId]),
  ...sens,
});
const toInbox = (type, suggestedAction, reason, extraDetail = '', extra = {}) =>
  result('inbox', { db: 'inbox', level: 1, reason, write: inboxWrite(type, suggestedAction, reason, extraDetail), ...extra });

function createFor(db, decision) {
  const sup = decision?.supersedes_id ?? '';
  switch (db) {
    case 'goals': {
      const proposals = [];
      if (item.metric_baseline !== null) proposals.push(proposal(2, `Set Baseline on goal "${item.title}" to ${item.metric_baseline}`));
      if (item.metric_target !== null) proposals.push(proposal(2, `Set Target on goal "${item.title}" to ${item.metric_target}${item.metric_unit ? ' ' + item.metric_unit : ''}`));
      proposals.push(...dueProposal('Target Date', item.title));
      return { proposals, write: create('goals', {
        Goal: titleProp(item.title),
        Status: select('Incubating'),
        Area: rel([areaId]),
        Why: text(item.why),
        Metric: text(item.metric_name),
        Unit: text(item.metric_unit),
        'Source Conversation': rel([conv.pageId]),
        ...sens,
      }) };
    }
    case 'projects':
      return { proposals: dueProposal('Target Date', item.title), write: create('projects', {
        Project: titleProp(item.title),
        Status: select('Incubating'),
        Area: rel([areaId]),
        ...(parentGoal !== null ? { Goal: rel([parentGoal]) } : {}),
        'Last Activity': date(conv.date),
        'Source Conversation': rel([conv.pageId]),
        ...sens,
      }) };
    case 'tasks':
      return { proposals: dueProposal('Due Date', item.title), write: create('tasks', {
        Task: titleProp(item.title),
        Status: select('Inbox'),
        'Created By': select('Extractor'),
        Confidence: number(item.confidence),
        Area: rel([areaId]),
        ...(parentProject !== null ? { Project: rel([parentProject]) } : {}),
        ...(item.estimated_minutes !== null ? { 'Est. Minutes': number(item.estimated_minutes) } : {}),
        ...(item.energy !== null ? { Energy: select(cap(item.energy)) } : {}),
        'Definition of Done': text(item.success_criteria),
        'Source Conversation': rel([conv.pageId]),
        ...sens,
      }) };
    case 'decisions':
      return { proposals: [], write: create('decisions', {
        Decision: titleProp(item.title),
        Date: date(conv.date),
        Status: select('Active'),
        Reason: text(item.why),
        'Chosen Option': text(item.detail),
        Evidence: text(item.evidence),
        Confidence: number(item.confidence),
        Area: rel([areaId]),
        ...(parentGoal !== null ? { 'Related Goal': rel([parentGoal]) } : {}),
        ...(parentProject !== null ? { 'Related Project': rel([parentProject]) } : {}),
        // Old decision's Status is NOT changed here: Supersession Check flags it for you
        ...(sup !== '' ? { Supersedes: rel([sup]) } : {}),
        'Source Conversation': rel([conv.pageId]),
        ...sens,
      }) };
    case 'people':
      return { proposals: [], write: create('people', {
        Name: titleProp(item.title),
        Area: rel([areaId]),
        Context: text(item.detail),
        ...sens,
      }) };
    default:
      throw new Error(`No create rule for ${db}`);
  }
}

// ---------- Routes that never reach the model ----------
if (plan.route === 'noted') {
  return [{ json: result('noted', { reason: plan.reason, noted: { ladder: item.ladder, title: item.title, detail: item.detail } }) }];
}
if (plan.route === 'queue') {
  const who = item.people.length ? ` to ${item.people.join(', ')}` : '';
  const due = item.due !== null ? `, due ${item.due} (${item.explicitness === 'explicit' ? 'stated' : 'inferred'})` : '';
  return [{ json: result('queued', { level: 2, reason: plan.reason,
    proposals: [proposal(2, `Record commitment "${item.title}"${who}${due}`, { db: 'commitments' })] }) }];
}
if (plan.route === 'inbox') {
  return [{ json: toInbox(plan.inboxType, plan.suggestedAction ?? null, plan.reason) }];
}

// ---------- Match route: read the decision ----------
let decision = D.decision;
let problem = null;
if (D.needsModel) {
  if (r.stop_reason !== 'end_turn') {
    problem = `Reconciler stop_reason was ${r.stop_reason ?? 'missing'}`;
  } else {
    try {
      decision = JSON.parse((r.content ?? []).filter(b => b.type === 'text').map(b => b.text).join(''));
    } catch (e) {
      problem = `Reconciler output did not parse: ${e.message}`;
    }
  }
}
const ACTIONS = ['CREATE', 'UPDATE', 'MERGE', 'ARCHIVE', 'REVIEW', 'CONFLICT'];
const act = problem === null && typeof decision?.action === 'string' ? decision.action.trim().toUpperCase() : null;
const sim = problem === null && isNum(decision?.similarity) ? decision.similarity : null;
if (problem === null && (!ACTIONS.includes(act) || sim === null || sim < 0 || sim > 1)) {
  problem = `Reconciler returned action ${JSON.stringify(decision?.action)} with similarity ${JSON.stringify(decision?.similarity)}`;
}
const byId = new Map(candidates.map(c => [compact(c.id), c]));
const target = problem === null && decision.target_id ? byId.get(compact(decision.target_id)) ?? null : null;
if (problem === null && decision.target_id && target === null) problem = `Reconciler target ${decision.target_id} is not a candidate`;
const supCandidate = problem === null && decision.supersedes_id ? byId.get(compact(decision.supersedes_id)) ?? null : null;
const why = problem === null ? (decision.reasoning ?? '') : '';
const db = plan.db;
const isInboxDb = db === 'inbox';
const inboxTypeForNew = isInboxDb ? plan.inboxType : null;

const ambiguous = (reason) => toInbox('Ambiguous Match', 'Clarify', reason,
  target ? `Possible match: "${target.title}" ${target.url ?? ''}` : '', { similarity: sim });

if (problem !== null) {
  return [{ json: toInbox(isInboxDb ? inboxTypeForNew : 'Unclear', 'Clarify', problem) }];
}

// CONFLICT: never applied, always asked
if (act === 'CONFLICT') {
  if (target === null) return [{ json: ambiguous(`Possible conflict, no record named: ${why}`) }];
  return [{ json: result('queued', { db, target_id: target.id, url: target.url, level: 2, similarity: sim, reason: why,
    proposals: [proposal(2, `Possible conflict: "${item.title}" vs existing "${target.title}". ${why}`, { kind: 'conflict', target_id: target.id, db })] }) }];
}

// Ambiguous band or model unsure
if (act === 'REVIEW' || (sim >= DIFFERENT && sim <= SAME)) {
  return [{ json: ambiguous(`Similarity ${sim}: ${why}`) }];
}

// ---------- Same entity ----------
if (sim > SAME) {
  if (target === null || act === 'CREATE') {
    return [{ json: ambiguous(`Similarity ${sim} but action ${act}: ${why}`) }];
  }
  if (act === 'ARCHIVE') {
    const level = db === 'goals' ? 3 : 2;  // abandoning a goal is never autonomous
    const verb = db === 'goals' ? 'Abandon or mark achieved' : db === 'tasks' ? 'Close (completed or cancelled?)' : 'Archive or close';
    return [{ json: result('queued', { db, target_id: target.id, url: target.url, level, similarity: sim, reason: why,
      proposals: [proposal(level, `${verb} ${db.replace(/s$/, '')} "${target.title}". ${why}`, { kind: 'archive', target_id: target.id, db })] }) }];
  }

  // UPDATE or MERGE: split the requested changes by authority level
  const L2_FIELDS = ['due', 'due date', 'deadline', 'target date', 'target', 'baseline', 'priority', 'metric', 'unit'];
  const TASK_STATUS = ['Inbox', 'Next', 'Scheduled', 'In Progress', 'Waiting', 'Completed', 'Deferred', 'Cancelled'];
  const fields = Array.isArray(decision.fields_to_update) ? decision.fields_to_update : [];
  const proposals = [];
  const ignored = [];
  let taskStatus = null;
  for (const f of fields) {
    const k = typeof f?.field === 'string' ? f.field.trim().toLowerCase() : '';
    const v = typeof f?.value === 'string' ? f.value.trim() : '';
    if (k === '' || v === '') continue;
    if (k === 'status' && db === 'tasks') {
      const s = TASK_STATUS.find(o => o.toLowerCase() === v.toLowerCase());
      if (s !== undefined) taskStatus = s; else ignored.push(`status=${v}`);
    } else if (k === 'status' || L2_FIELDS.includes(k)) {
      proposals.push(proposal(2, `Change ${k} on ${db.replace(/s$/, '')} "${target.title}" to ${v}`, { kind: 'update', target_id: target.id, db }));
    } else {
      ignored.push(k);
    }
  }
  const reason = why + (ignored.length ? ` (not applied: ${ignored.join(', ')})` : '');
  const common = { db, target_id: target.id, url: target.url, similarity: sim, reason, proposals };

  if (isInboxDb) {
    const sources = Array.isArray(target.sourceIds) ? target.sourceIds : [];
    // Already counted from this chat (an earlier sync of the same conversation): no increment
    if (sources.some(id => sameChat.has(compact(id)))) {
      return [{ json: result('matched', { ...common, level: null,
        reason: `Already counted from an earlier sync of this chat. ${reason}`.trim() }) }];
    }
    const next = (target.mention_count === null ? 1 : target.mention_count) + 1; // null: it exists, so at least 1
    const newSources = [...new Map([...sources, conv.pageId].map(id => [compact(id), id])).values()];
    return [{ json: result('inbox_incremented', { ...common, level: 1,
      write: patch(target.id,
        { 'Mention Count': number(next), 'Source Conversation': rel(newSources) },
        { kind: 'number', prop: 'Mention Count', value: next }) }) }];
  }
  if (db === 'projects') {
    return [{ json: result('updated', { ...common, level: 1,
      write: patch(target.id, { 'Last Activity': date(conv.date) }, { kind: 'date', prop: 'Last Activity', value: conv.date }) }) }];
  }
  if (db === 'tasks' && taskStatus !== null) {
    return [{ json: result('updated', { ...common, level: 1,
      write: patch(target.id, { Status: select(taskStatus) }, { kind: 'select', prop: 'Status', value: taskStatus }) }) }];
  }
  return [{ json: result(proposals.length ? 'queued' : 'matched', { ...common, level: proposals.length ? 2 : null }) }];
}

// ---------- Different entity (below 0.70) ----------
if (act !== 'CREATE') {
  return [{ json: ambiguous(`Action ${act} with low similarity ${sim}: ${why}`) }];
}
if (isInboxDb) {
  return [{ json: toInbox(inboxTypeForNew, plan.suggestedAction ?? null, plan.reason, '', { similarity: sim }) }];
}
const decisionForCreate = { supersedes_id: supCandidate ? supCandidate.id : '' };
const built = createFor(db, decisionForCreate);
return [{ json: result('created', { db, level: 1, similarity: sim, reason: why || 'New record',
  proposals: built.proposals, write: built.write }) }];
