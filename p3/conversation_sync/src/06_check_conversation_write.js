// n8n Code node "Check conversation write" (01_conversation_sync). Runs inside n8n: $input, $(), $now and $runIndex are n8n globals.
// Check conversation write. Gate 3B.
// Reads back the page Notion returned from the property update.
// A write only counts once it is read back: if it doesn't match, the run fails loudly.

const page = $input.first().json;
const plan = $('Build conversation update').first().json;
const p = page.properties ?? {};

const status = p['Sync Status']?.select?.name ?? p['Sync Status']?.status?.name ?? null;
if (status !== 'Extracted') {
  throw new Error(`Read-back: Sync Status is ${status}, expected Extracted`);
}

const count = p['Items Extracted']?.number;
if (count !== plan.itemCount) {   // strict: 0 must read back as 0, not blank
  throw new Error(`Read-back: Items Extracted is ${JSON.stringify(count)}, expected ${plan.itemCount}`);
}

const objective = (p['North Star Objective']?.rich_text ?? []).map(t => t.plain_text ?? '').join('');
if (objective.trim() === '') {
  throw new Error('Read-back: North Star Objective is blank');
}

// Pass the validated extraction on to the reconciler (Gate 3C)
const v = $('Validate extraction').first().json;
return [{
  json: {
    conversationPageId: page.id,
    syncStatus: status,
    itemsExtracted: count,
    extraction: v.extraction,
  },
}];
