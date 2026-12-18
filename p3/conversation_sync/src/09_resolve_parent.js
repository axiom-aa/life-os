// n8n Code node "Resolve parent" (01_conversation_sync). Runs inside n8n: $input, $(), $now and $runIndex are n8n globals.
// Resolve parent. Inside the loop, before sub_reconcile_item. Gate 3C.
// Turns parent_ref into a Notion page id:
//  - an existing goal or project id from the extractor's lists, or
//  - a temp_id whose record was created or matched earlier in this same loop.

const cur = $input.first().json;
const ctx = cur.context;
const item = { ...cur.item };

let parentId = null;
let parentDb = null;
let parentTitle = null;
let note = null;

if (item.parent_kind === 'existing') {
  const g = ctx.goalIndex.find(x => x.id === item.parent_ref);
  const p = ctx.projectIndex.find(x => x.id === item.parent_ref);
  if (g !== undefined) { parentId = g.id; parentDb = 'goals'; parentTitle = g.title; }
  else if (p !== undefined) { parentId = p.id; parentDb = 'projects'; parentTitle = p.title; }
  else note = `parent ${item.parent_ref} is not a known goal or project`;
} else if (item.parent_kind === 'temp') {
  // Outputs of 'Reconcile item' from earlier iterations of this loop
  const earlier = [];
  for (let run = 0; run < $runIndex; run++) {
    try {
      earlier.push(...$('Reconcile item').all(0, run).map(i => i.json));
    } catch (e) {
      // that run produced no output; skip it
    }
  }
  const parent = earlier.find(res => res.temp_id === item.parent_ref);
  if (parent === undefined) {
    note = `parent ${item.parent_ref} was not processed before this item`;
  } else if ((parent.db === 'goals' || parent.db === 'projects') && typeof parent.target_id === 'string') {
    parentId = parent.target_id; parentDb = parent.db; parentTitle = parent.title;
  } else {
    note = `parent "${parent.title}" went to ${parent.outcome}, so this item is not linked to it`;
  }
}

item.parent_id = parentId;
item.parent_db = parentDb;
item.parent_title = parentTitle;
item.parent_note = note;

return [{ json: { ...cur, item } }];
