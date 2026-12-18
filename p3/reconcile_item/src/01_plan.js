// n8n Code node "Plan" (sub_reconcile_item). Runs inside n8n: $input, $(), $now and $runIndex are n8n globals.
// Plan. sub_reconcile_item, Gate 3C.
// Chooses each item's route BEFORE any model call and builds the candidate query.
// Confidence and routing rules live here, in code. The model never decides them.

const input = $input.first().json;
if (typeof input.user_id !== 'string' || input.user_id.trim() === '') {
  throw new Error('sub_reconcile_item: user_id missing');
}
const item = input.item;
const ctx = input.context;
if (!item || typeof item.ladder !== 'string') throw new Error('sub_reconcile_item: item missing');
if (!ctx || !ctx.dataSources) throw new Error('sub_reconcile_item: context missing');
const DS = ctx.dataSources;

const APPLY_AT = 0.85;  // confidence needed before anything is applied (Build Guide 4.4)
const INBOX_LOW = 0.60; // below this, Inbox is flagged Low Confidence

const NOTED = ['KNOWLEDGE', 'EVENT', 'PREFERENCE', 'CONSTRAINT', 'REFLECTION', 'METRIC'];
const ALWAYS_INBOX = { IDEA: 'Idea', ASPIRATION: 'Aspiration', REWARD: 'Reward Idea' };
const MATCH_DB = { GOAL: 'goals', PROJECT: 'projects', TASK: 'tasks', DECISION: 'decisions', PERSON: 'people' };

// Every Inbox-bound item is matched against open Inbox rows first, so a repeat
// (for example after re-syncing a conversation that grew) raises Mention Count
// instead of adding a duplicate row.
const toInbox = (inboxType, suggestedAction, reason) =>
  ({ route: 'match', db: 'inbox', inboxType, suggestedAction, reason });

let plan;
if (NOTED.includes(item.ladder)) {
  plan = { route: 'noted', reason: 'No database for this rung yet; kept in the conversation record' };
} else if (ALWAYS_INBOX[item.ladder] !== undefined) {
  plan = toInbox(ALWAYS_INBOX[item.ladder], null, `${item.ladder} always goes to Inbox`);
} else if (item.area === null) {
  plan = toInbox('Unclear', 'Clarify', 'No Area fits this item');
} else if (item.needs_review === true) {
  plan = toInbox('Unclear', 'Clarify', 'The validator repaired this item; check it');
} else if (item.confidence < INBOX_LOW) {
  plan = toInbox('Low Confidence', 'Clarify', `Confidence ${item.confidence} is below ${INBOX_LOW}`);
} else if (item.confidence < APPLY_AT) {
  plan = toInbox('Unclear', 'Clarify', `Confidence ${item.confidence} is below ${APPLY_AT}`);
} else if (item.ladder === 'COMMITMENT') {
  plan = { route: 'queue', reason: 'Commitments are Level 2' };
} else if (item.ladder === 'MILESTONE') {
  plan = toInbox('Unclear', 'Promote', 'Milestones are created by the Phase 4 decomposer');
} else if (MATCH_DB[item.ladder] !== undefined) {
  plan = { route: 'match', db: MATCH_DB[item.ladder] };
} else {
  plan = toInbox('Unclear', 'Clarify', `No route for ${item.ladder}`);
}

// ---------- Candidate query (match route only) ----------
const STOP = new Set(['the', 'and', 'for', 'with', 'from', 'into', 'that', 'this', 'then', 'than',
  'about', 'after', 'before', 'over', 'under', 'your', 'their', 'what', 'when', 'will', 'would',
  'should', 'could', 'have', 'make', 'more', 'less', 'some', 'start', 'finish', 'work', 'next',
  'first', 'second', 'last', 'new', 'get', 'set', 'add', 'use', 'via', 'per', 'out', 'off']);
const keywords = (minLen, ...texts) => {
  const words = texts.join(' ').toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, ' ').split(/\s+/)
    .filter(w => w.length >= minLen && !STOP.has(w));
  return [...new Set(words)].sort((a, b) => b.length - a.length).slice(0, 4);
};
const TITLE_PROP = { goals: 'Goal', projects: 'Project', tasks: 'Task', decisions: 'Decision', people: 'Name', inbox: 'Item' };
const sel = (prop, op, value) => ({ property: prop, select: { [op]: value } });

let query = null;
if (plan.route === 'match') {
  const t = TITLE_PROP[plan.db];
  const kws = keywords(plan.db === 'people' ? 2 : 4, item.title, item.supersedes ?? '');
  const byKeyword = kws.length ? { or: kws.map(k => ({ property: t, title: { contains: k } })) } : null;
  let filter = null;
  let always = false; // goals and projects are compared in full, whatever the wording
  switch (plan.db) {
    case 'goals':
      filter = { and: ['Achieved', 'Abandoned', 'Superseded'].map(s => sel('Status', 'does_not_equal', s)) };
      always = true; break;
    case 'projects':
      filter = { and: ['Completed', 'Archived'].map(s => sel('Status', 'does_not_equal', s)) };
      always = true; break;
    case 'tasks':
      filter = byKeyword && { and: [sel('Status', 'does_not_equal', 'Completed'),
        sel('Status', 'does_not_equal', 'Cancelled'), byKeyword] }; break;
    case 'decisions':
      filter = byKeyword && { and: [{ or: [sel('Status', 'equals', 'Active'), sel('Status', 'equals', 'Validated')] }, byKeyword] };
      break;
    case 'people':
      filter = byKeyword; break;
    case 'inbox':
      filter = byKeyword && { and: [sel('Status', 'does_not_equal', 'Promoted'),
        sel('Status', 'does_not_equal', 'Discarded'), byKeyword] }; break;
  }
  if (filter !== null || always) {
    if (typeof DS[plan.db] !== 'string') throw new Error(`No data source id for ${plan.db}`);
    query = {
      url: `https://api.notion.com/v1/data_sources/${DS[plan.db]}/query`,
      body: { filter, page_size: always ? 100 : 25 },
    };
  }
  plan.keywords = kws;
}

return [{ json: { ...input, plan, query, needsQuery: query !== null } }];
