// n8n Code node "Check reconciled" (01_conversation_sync). Runs inside n8n: $input, $(), $now and $runIndex are n8n globals.
// Check reconciled. Last node of the sync. Gate 3C.
// Reads back Sync Status, and the approval row if one was due.

const page = $input.first().json;
const S = $('Summarise reconciliation').first().json;

const status = page.properties?.['Sync Status']?.select?.name ?? null;
if (status !== 'Reconciled') {
  throw new Error(`Read-back: Sync Status is ${status}, expected Reconciled`);
}
if (S.needsApproval) {
  const dq = $('Create approval request').first().json;
  if (dq.object !== 'page' || typeof dq.id !== 'string') {
    throw new Error('Approval request was due but Notion did not return a page');
  }
}

return [{
  json: {
    conversationPageId: page.id,
    syncStatus: status,
    summary: S.summaryLine,
    counts: S.counts,
    approvalRequested: S.needsApproval,
  },
}];
