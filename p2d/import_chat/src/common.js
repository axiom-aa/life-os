// ===== import_chat shared helpers (P2d) =====
const IN = $('When called').first().json;
const JOB = IN.job;
const CONV = IN.conversation;
const ranI = n => { try { return $(n).isExecuted === true; } catch (e) { return false; } };
const DSI = {
  areas: '94d4a325-d0d7-4c5f-b57c-fa8c881e6dcd', goals: 'e9cce342-1db9-47e9-9c78-ce683dbee867', projects: '003df1d5-0b95-4942-895e-d1e29ff8834b',
  tasks: '677c42f7-3830-4a41-ab50-db4cd9d4496f', milestones: 'a857ad40-8a6a-48da-9c80-55402a9e5114', commitments: '15a4c97b-e023-47ff-b8ee-f6e1cb4c330c',
  decisions: '6591d564-f876-49b7-b994-bc28840e96d9', people: '9722d68f-82b1-4e1d-99e1-15cdd1477d20', inbox: '0764216a-e243-4b57-9344-4665f6f3433d',
  decisionQueue: '8cc5c6da-17b9-4c8c-918c-04963f44a4c1', conversations: 'd607cb38-86b4-4efc-b667-55aada2396e7'
};
// Results so far, by item key: what the reconciler did with each (an error from the subworkflow counts as "error")
function resultsOf(prepNode, execNode) {
  if (!ranI(execNode)) return [];
  const asked = $(prepNode).all().map(i => i.json), got = $(execNode).all().map(i => i.json || {});
  return asked.filter(a => !a.skip).map((a, i) => {
    const r = got[i] || {};
    const bad = r.error || typeof r.outcome !== 'string';
    return { key: a.item.temp_id, ladder: a.item.ladder, title: a.item.title, area: a.item.area,
      res: bad ? { outcome: 'error', reason: String((r.error && (r.error.message || r.error.description)) || r.error || 'no answer from the reconciler').slice(0, 200), proposals: [] } : r };
  });
}
function allResults() {
  return [...resultsOf('Prepare goals', 'Reconcile goals'), ...resultsOf('Prepare others', 'Reconcile others'), ...resultsOf('Prepare tasks', 'Reconcile tasks')];
}
// One sub_reconcile_item call, shaped as 01_conversation_sync shapes an extracted item: you confirmed it in the preview,
// so it is explicit, from you, at full confidence; the reconciler's own rules decide where it goes.
function reconcileCall(x, parent) {
  const areaIdByName = $('Prepare goals').first().json.areaIdByName || ($('Prepare goals').first().json.context || {}).areaIdByName;
  return {
    user_id: IN.user_id,
    conversation: { pageId: CONV.pageId, title: CONV.title, date: JOB.today, private: false },
    item: {
      temp_id: x.key, ladder: x.ladder, title: x.title, detail: x.detail || null, why: x.why || null, area: x.area || null,
      parent_ref: null, parent_kind: null, evidence: x.evidence, speaker: 'user', explicitness: 'explicit', confidence: 1,
      due: x.ladder === 'COMMITMENT' ? (x.due || null) : null, estimated_minutes: x.estMinutes || null, energy: null, success_criteria: null,
      blocked_by: [], people: x.people || [], metric_name: x.metricName || null, metric_baseline: null, metric_target: null, metric_unit: x.metricUnit || null,
      supersedes: null, proposed_action: 'CREATE', mark_private: false, needs_review: false,
      parent_id: parent ? parent.id : null, parent_db: parent ? parent.db : null, parent_title: parent ? parent.title : null, parent_note: null
    },
    context: { dataSources: DSI, model: { reconciler: 'claude-sonnet-5-5' }, areaIdByName, goalIndex: [], projectIndex: [], sameChatPageIds: [CONV.pageId] }
  };
}
function parentFor(x, done) {
  if (!x.parentKey) return null;
  const p = done.find(d => d.key === x.parentKey);
  if (!p || !p.res.target_id || !['goals', 'projects'].includes(p.res.db)) return null;
  return { id: p.res.target_id, db: p.res.db, title: p.title };
}
// ===== end helpers =====
