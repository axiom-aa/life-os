// api-command · After reconcile (P2c). Reads sub_reconcile_item's fixed-shape answer (15 keys) and decides
//   the result the app gets, and any follow-up writes: a captured task is relabelled Created By "Human"
//   (the reconciler stamps "Extractor"); a promoted Inbox item is set Promoted with a line in its Detail;
//   a duplicate Inbox row the reconciler wrote for an unsure promote is put in Trash and the original marked to clarify.
// Output: { result | error, http, followups: [{ key, method, url, body, expect }], onFail: { key: warning } }
const R = $('Route').first().json;
const B = $('Build reconcile input').first().json;
let s = {};
try { s = $('Reconcile item').first().json || {}; } catch (e) { s = {}; }
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const D = `${Number(R.today.slice(8, 10))} ${MONTHS[Number(R.today.slice(5, 7)) - 1]}`;
const normId = v => String(v || '').replace(/-/g, '').toLowerCase();
const rt = str => ({ rich_text: (str.match(/[\s\S]{1,2000}/g) || []).slice(0, 100).map(c => ({ type: 'text', text: { content: c } })) });
const out = o => [{ json: { followups: [], onFail: {}, ...o } }];
const error = (http, code, message) => out({ http, error: { code, message, field: null, current: null, retryable: http === 503 } });

const errText = String((s.error && (s.error.message || s.error.description)) || s.error || '');
if (!s.outcome) {
  // The reconciler throws when its own read-back differs: the write may have landed.
  if (/Read-back for/i.test(errText)) return out({ http: 200, result: { status: 'unverified', verified: false, verifiedWhat: null, next: 'Refresh to see what Notion holds now.',
    entity: null, events: [], warnings: ['The reconciler wrote a record but could not confirm it'], replayed: false } });
  return error(503, 'upstream_unavailable', 'The reconciler could not be reached. Nothing was confirmed; try again.');
}
const LABEL = { goals: 'Goal', projects: 'Project', tasks: 'Task', decisions: 'Decision', people: 'Person', inbox: 'Inbox item' };
const AS = { GOAL: 'a goal', PROJECT: 'a project', TASK: 'a task', IDEA: 'an idea' };
// A new record's sensitivity: marked Private, or its Area's default; no Area → unknown → fail closed (private).
const entity = s.target_id ? { id: s.target_id, title: s.title || null, url: s.url || null, private: B.itemPrivate === true || B.areaPrivate !== false } : null;
const suggestions = (Array.isArray(s.proposals) ? s.proposals : []).map(p => String(p && p.summary || '')).filter(Boolean)
  .map(x => `Suggested, not applied: ${x}. Change it in Notion if you agree.`);
const res = (status, verifiedWhat, next = null, warnings = []) => ({ status, verified: true, verifiedWhat, next, entity, events: [], warnings: [...warnings, ...suggestions], replayed: false });
const created = { goals: 'created as Incubating', projects: 'created as Incubating', tasks: 'created with status Inbox' };

// ---------- capture.item
if (R.kind === 'capture') {
  const t = `"${s.title}"`;
  if (s.outcome === 'created') {
    const followups = [], onFail = {};
    if (s.db === 'tasks') {
      followups.push({ key: 'createdBy', method: 'PATCH', url: `https://api.notion.com/v1/pages/${s.target_id}`, body: { properties: { 'Created By': { select: { name: 'Human' } } } },
        expect: { prop: 'Created By', value: 'Human' } });
      onFail.createdBy = 'Created, but Created By still reads Extractor';
    }
    return out({ http: 200, result: res('applied', `${LABEL[s.db] || 'Record'} ${t} ${created[s.db] || 'created'}`,
      s.db === 'goals' ? 'Plan it when you are ready: the planner proposes milestones for your approval.' : null), followups, onFail });
  }
  if (s.outcome === 'inbox') {
    const what = R.args.ladder === 'IDEA' ? `Idea ${t} added to your Inbox`
      : `${t} added to your Inbox to check: ${s.reason || 'the reconciler was not sure where it belongs'}`;
    return out({ http: 200, result: res('applied', what) });
  }
  if (s.outcome === 'inbox_incremented') return out({ http: 200, result: res('matched_existing', `Already in your Inbox as ${t}; its mention count went up by one`) });
  if (s.outcome === 'matched' || s.outcome === 'updated') {
    return out({ http: 200, result: res('matched_existing', `Matched your existing ${(LABEL[s.db] || 'record').toLowerCase()} ${t}; nothing new was created`, null,
      s.outcome === 'updated' ? ['Its last activity or status was updated'] : []) });
  }
  if (s.outcome === 'queued') {
    return out({ http: 200, result: res('matched_existing', `Nothing was created: it may conflict with or change an existing ${(LABEL[s.db] || 'record').toLowerCase()}`, null,
      [s.reason ? `The reconciler says: ${s.reason}` : 'Check it in Notion']) });
  }
  return error(503, 'upstream_unavailable', `The reconciler gave an unexpected answer (${s.outcome})`);
}

// ---------- inbox.promote
const P = B.promoted;
const markPromoted = line => ({ key: 'item', method: 'PATCH', url: `https://api.notion.com/v1/pages/${P.id}`,
  body: { properties: { Status: { select: { name: 'Promoted' } }, Detail: rt(`${P.detail ? `${P.detail}\n\n` : ''}${line}`) } }, expect: { prop: 'Status', value: 'Promoted' } });
if (s.outcome === 'created' && s.db !== 'inbox') {
  const followups = [markPromoted(`Promoted from the app (${D}) to ${AS[R.args.ladder]}: ${s.url || s.target_id}`)];
  const onFail = { item: `Created, but this Inbox item could not be set to Promoted; set it in Notion` };
  if (s.db === 'tasks') {
    followups.push({ key: 'createdBy', method: 'PATCH', url: `https://api.notion.com/v1/pages/${s.target_id}`, body: { properties: { 'Created By': { select: { name: 'Human' } } } },
      expect: { prop: 'Created By', value: 'Human' } });
    onFail.createdBy = 'Created, but Created By still reads Extractor';
  }
  return out({ http: 200, result: res('applied', `Promoted: ${(LABEL[s.db] || 'record').toLowerCase()} "${s.title}" ${created[s.db] || 'created'}; the Inbox item reads Promoted`,
    s.db === 'goals' ? 'Plan it when you are ready: the planner proposes milestones for your approval.' : null), followups, onFail });
}
if ((s.outcome === 'matched' || s.outcome === 'updated') && s.db !== 'inbox') {
  return out({ http: 200, result: res('matched_existing', `Matched your existing ${(LABEL[s.db] || 'record').toLowerCase()} "${s.title}"; the Inbox item reads Promoted`),
    followups: [markPromoted(`Promoted from the app (${D}): matches existing ${(LABEL[s.db] || 'record').toLowerCase()} ${s.url || s.target_id}`)],
    onFail: { item: 'Matched, but this Inbox item could not be set to Promoted; set it in Notion' } });
}
// Unsure (a new Inbox row), a possible conflict, or anything else: nothing is promoted.
const followups = [];
if (s.outcome === 'inbox' && s.target_id && normId(s.target_id) !== normId(P.id)) {
  followups.push({ key: 'duplicate', method: 'PATCH', url: `https://api.notion.com/v1/pages/${s.target_id}`, body: { in_trash: true }, expect: { trashed: true } });
}
followups.push({ key: 'note', method: 'PATCH', url: `https://api.notion.com/v1/pages/${P.id}`,
  body: { properties: { 'Suggested Action': { select: { name: 'Clarify' } }, Detail: rt(`${P.detail ? `${P.detail}\n\n` : ''}Promote to ${AS[R.args.ladder]} from the app (${D}) stopped: ${s.reason || 'the reconciler was not sure'}`) } },
  expect: { prop: 'Suggested Action', value: 'Clarify' } });
return out({ http: 422, error: { code: 'validation_failed', message: `Not promoted: it may be the same as something you already have. ${s.reason || ''}`.trim() + ' The item is marked to clarify.',
  field: null, current: null, retryable: false }, followups, onFail: { duplicate: 'A duplicate Inbox row could not be put in Trash', note: 'The item could not be marked to clarify' } });
