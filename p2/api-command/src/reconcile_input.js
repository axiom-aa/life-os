// api-command · Build reconcile input (P2c). Turns capture.item / inbox.promote into one sub_reconcile_item call,
// shaped as 01_conversation_sync shapes an extracted item, so the reconciler runs unchanged.
// Output: { action: 'call', call } → Reconcile item;  { action: 'stop', status, body } → Finish answers.
const R = $('Route').first().json;
const normId = v => String(v || '').replace(/-/g, '').toLowerCase();
const DS = {
  areas: '94d4a325-d0d7-4c5f-b57c-fa8c881e6dcd', goals: 'e9cce342-1db9-47e9-9c78-ce683dbee867', projects: '003df1d5-0b95-4942-895e-d1e29ff8834b',
  tasks: '677c42f7-3830-4a41-ab50-db4cd9d4496f', milestones: 'a857ad40-8a6a-48da-9c80-55402a9e5114', commitments: '15a4c97b-e023-47ff-b8ee-f6e1cb4c330c',
  decisions: '6591d564-f876-49b7-b994-bc28840e96d9', people: '9722d68f-82b1-4e1d-99e1-15cdd1477d20', inbox: '0764216a-e243-4b57-9344-4665f6f3433d',
  decisionQueue: '8cc5c6da-17b9-4c8c-918c-04963f44a4c1', conversations: 'd607cb38-86b4-4efc-b667-55aada2396e7'
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const shortDate = d => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;
function readProp(p) {
  if (!p || typeof p !== 'object') return undefined;
  switch (p.type) {
    case 'select': return p.select ? p.select.name : null;
    case 'rich_text': return (p.rich_text || []).map(t => t.plain_text || '').join('');
    case 'title': return (p.title || []).map(t => t.plain_text || '').join('');
    case 'relation': return (p.relation || []).map(r => r.id);
    case 'number': return p.number;
    case 'formula': { const f = p.formula || {}; const v = f[f.type]; return v === undefined ? null : v; }
    default: return null;
  }
}
const titleOf = page => { for (const v of Object.values(page.properties || {})) if (v && v.type === 'title') return readProp(v) || ''; return ''; };
const stop = (status, code, message, extra = {}) => [{ json: { action: 'stop', status, body: { error: { code, message, field: null, current: null, retryable: status === 503, ...extra } } } }];

// Areas: the closed list, name ↔ id, with each Area's default sensitivity
const areasRes = $('Read areas').first().json || {};
if (!Array.isArray(areasRes.results)) return stop(503, 'upstream_unavailable', 'Notion could not be read just now');
const areas = areasRes.results.filter(p => !p.in_trash && !p.archived).map(p => ({ id: p.id, name: titleOf(p).trim(),
  priv: readProp((p.properties || {})['Default Sensitivity']) === 'Private' })).filter(a => a.name);
const areaIdByName = Object.fromEntries(areas.map(a => [a.name, a.id]));
const areaById = id => areas.find(a => normId(a.id) === normId(id)) || null;

const D = shortDate(R.today);
let item, conversation, promoted = null;
if (R.kind === 'capture') {
  const a = R.args.area ? areaById(R.args.area) : null;
  if (R.args.area && !a) return stop(400, 'invalid_args', 'That Area was not found', { field: 'area' });
  item = { title: R.args.title, detail: null, why: R.args.why, area: a ? a.name : null, evidence: `Captured in the app on ${D}`, private: false };
  conversation = { pageId: null, title: null, date: R.today, private: false };
} else {
  const page = $('Read item').first().json || {};
  if (page.error || page.object === 'error' || page.object !== 'page') {
    if (page.status === 404 || page.code === 'object_not_found') return stop(404, 'not_found', 'That record no longer exists');
    return stop(503, 'upstream_unavailable', 'Notion could not be read just now');
  }
  const P = page.properties || {};
  const v = n => { const x = readProp(P[n]); return x === undefined ? null : x; };
  if (page.in_trash || page.archived || normId(page.parent && page.parent.data_source_id) !== normId(DS.inbox)) return stop(404, 'not_found', 'That record no longer exists');
  const sens = v('Effective Sensitivity');
  if (typeof sens !== 'string' || /failing closed|unknown|missing/i.test(sens) || !/private|normal/i.test(sens)) return stop(404, 'not_found', 'That record no longer exists');
  const status = v('Status');
  const E = R.expected || {};
  if (typeof E.status === 'string' && E.status !== status) return stop(409, 'stale', 'This item changed since you opened it', { field: 'status', current: { status } });
  if (status === 'Promoted') return stop(422, 'validation_failed', 'This item has already been promoted');
  if (status !== 'New' && status !== 'Reviewed') return stop(422, 'validation_failed', `This item is ${status || 'not set'}. Undo that first, or change it in Notion.`);
  const suggested = (v('Suggested Area') || [])[0] || null;
  const a = areaById(R.args.area || suggested);
  if (R.args.area && !a) return stop(400, 'invalid_args', 'That Area was not found', { field: 'area' });
  // Without an Area the reconciler files goals, projects and tasks back into the Inbox: it would match this item itself.
  if (!a) return stop(422, 'validation_failed', 'Choose an Area: goals, projects and tasks are filed by Area', { field: 'area' });
  const detail = (v('Detail') || '').trim();
  item = { title: titleOf(page).trim() || 'Untitled', detail: detail || null, why: null, area: a.name,
    evidence: (v('Evidence') || '').trim() || `Promoted from the Inbox in the app on ${D}`, private: /private/i.test(sens) };
  const sources = v('Source Conversation') || [];
  conversation = { pageId: sources[0] || null, title: null, date: R.today, private: false };
  promoted = { id: page.id, url: page.url, title: item.title, status, detail };
}
const ladder = R.kind === 'capture' ? R.args.ladder : R.args.ladder;
const call = {
  user_id: 'owner', conversation,
  item: {
    temp_id: R.kind === 'capture' ? 'app-capture' : 'app-promote', ladder, title: item.title, detail: item.detail, why: item.why, area: item.area,
    parent_ref: null, parent_kind: null, evidence: item.evidence,
    // You wrote it yourself, explicitly: full confidence, so the reconciler's own rules decide where it goes.
    speaker: 'user', explicitness: 'explicit', confidence: 1, due: null, estimated_minutes: null, energy: null, success_criteria: null,
    blocked_by: [], people: [], metric_name: null, metric_baseline: null, metric_target: null, metric_unit: null, supersedes: null,
    proposed_action: 'CREATE', mark_private: item.private, needs_review: false, parent_id: null, parent_db: null, parent_title: null, parent_note: null
  },
  context: { dataSources: DS, model: { reconciler: 'claude-sonnet-5-5' }, areaIdByName, goalIndex: [], projectIndex: [], sameChatPageIds: [] }
};
const areaPrivate = item.area ? areas.find(a => a.name === item.area).priv : null;
return [{ json: { action: 'call', call, promoted, areaPrivate, itemPrivate: item.private } }];
