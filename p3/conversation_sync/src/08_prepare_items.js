// n8n Code node "Prepare items" (01_conversation_sync). Runs inside n8n: $input, $(), $now and $runIndex are n8n globals.
// Prepare items. Gate 3C; same-chat page ids added after Gate 3D.
// One n8n item per extracted item, in the shape sub_reconcile_item expects.
// Parents go first (goals, then projects, then milestones and decisions) so a
// task can link to a project created earlier in the same sync.
// sameChatPageIds: every Conversations row for this chat (all its syncs, including
// this one). The reconciler uses it so re-syncing a chat that has grown does not
// count the same mention twice.

const chk = $('Check conversation write').first().json;
const C = $('Context').first().json;
const bi = $('Build extractor input').first().json;
const n = $('Normalise').first().json;

const sameChatPageIds = [...new Set([
  chk.conversationPageId,
  ...$('Same-chat syncs').all().map(i => i.json).filter(j => typeof j.id === 'string').map(j => j.id),
])];

const RANK = { GOAL: 0, PROJECT: 1, MILESTONE: 2, DECISION: 3 };
const items = [...chk.extraction.items]
  .sort((a, b) => (RANK[a.ladder] ?? 4) - (RANK[b.ladder] ?? 4));

return items.map(item => ({
  json: {
    user_id: C.user_id,
    conversation: {
      pageId: chk.conversationPageId,
      title: n.title,
      date: String(n.capturedAt).slice(0, 10),
      private: n.sensitivity === 'Private',
    },
    item,
    context: {
      dataSources: C.dataSources,
      model: C.model,
      areaIdByName: bi.areaIdByName,
      goalIndex: bi.goalIndex,
      projectIndex: bi.projectIndex,
      sameChatPageIds,
    },
  },
}));
