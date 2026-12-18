// n8n Code node "Build conversation update" (01_conversation_sync). Runs inside n8n: $input, $(), $now and $runIndex are n8n globals.
// Build conversation update. Gate 3B.
// Prepares two Notion API bodies for the Conversations row:
//   briefBody       → PATCH /v1/pages/{id}/markdown   (narrative brief into the page body)
//   propertiesBody  → PATCH /v1/pages/{id}            (north star fields, Areas, counts, status)
// The brief is written first; Sync Status = Extracted is set only after it succeeds.

// ---- Property types. Check these three in Notion and change if they differ. ----
const PROP_TYPES = {
  syncStatus: 'select',          // 'select' or 'status'
  conversationType: 'select',    // 'select'
  extractorVersion: 'rich_text', // 'rich_text' (Text) or 'select'
};

const v = $input.first().json;                      // Validate extraction output
const ex = v.extraction;
const ns = ex.north_star;
const ctx = $('Build extractor input').first().json;
const pageId = $('Create a database page').first().json.id;

if (typeof pageId !== 'string' || pageId.trim() === '') {
  throw new Error('No Conversations page id from Create a database page');
}

// ---- helpers ----
// Notion rich text: max 2,000 characters per text object, max 100 objects
const rt = (s) => {
  if (typeof s !== 'string' || s.trim() === '') return [];
  const out = [];
  for (let i = 0; i < s.length && out.length < 100; i += 2000) {
    out.push({ type: 'text', text: { content: s.slice(i, i + 2000) } });
  }
  return out;
};
const bullets = (arr) => (arr.length ? arr.map(s => `- ${s}`).join('\n') : '');
const named = (type, name) => (name === null ? { [type]: null } : { [type]: { name } });
const areaId = (name) => {
  if (name === null) return null;
  const id = ctx.areaIdByName[name];
  if (typeof id !== 'string') throw new Error(`No Area id for "${name}"`);
  return id;
};

// ---- page body: brief, plus open questions for the user ----
let markdown = ex.narrative_brief;
if (ex.requires_confirmation.length > 0) {
  markdown += '\n\n## Questions to confirm\n\n'
    + ex.requires_confirmation.map(q => `- ${q.question}`).join('\n');
}
const briefBody = {
  markdown_version: 'v2',
  type: 'replace_content',             // idempotent: a re-run replaces, never duplicates
  replace_content: { new_str: markdown },
};

// ---- properties ----
const primaryId = areaId(ns.primary_area);
const secondaryIds = ns.secondary_areas.map(areaId);
const itemCount = ex.items.length;   // 0 is a real count when nothing_to_extract is true

const properties = {
  'North Star Objective': { rich_text: rt(ns.objective) },
  'Why Now': { rich_text: rt(ns.why_now) },
  'State Change': { rich_text: rt(ns.state_change) },
  'Constraints': { rich_text: rt(bullets(ns.constraints)) },
  'Non-Goals': { rich_text: rt(bullets(ns.non_goals)) },
  'Open Questions': { rich_text: rt(bullets(ns.open_questions)) },
  // Notion options are capitalised (Planning, Decision, …); select names are case-sensitive
  'Conversation Type': named(PROP_TYPES.conversationType, ns.conversation_type === null ? null
    : ns.conversation_type.charAt(0).toUpperCase() + ns.conversation_type.slice(1)),
  'Primary Area': { relation: primaryId === null ? [] : [{ id: primaryId }] },
  'Secondary Areas': { relation: secondaryIds.map(id => ({ id })) },
  'Items Extracted': { number: itemCount },
  'Extractor Version': PROP_TYPES.extractorVersion === 'select'
    ? { select: { name: v.extractorVersion } }
    : { rich_text: rt(v.extractorVersion) },
  'Sync Status': { [PROP_TYPES.syncStatus]: { name: 'Extracted' } },
};

return [{
  json: {
    pageId,
    itemCount,
    briefChars: markdown.length,
    briefBody,
    propertiesBody: { properties },
  },
}];
