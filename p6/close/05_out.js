// Node: Out (sub_close_review) — Code. Counts only.
const ran = n => { try { return $(n).isExecuted; } catch (e) { return false; } };
if (!ran('Finish close')) return [{ json: { status: 'nothing_to_close', open: 0 } }];
const F = $('Finish close').first().json;
const closed = ran('Close items') ? $('Close items').all().filter(i => i.json && i.json.id).length : 0;
const rowsOk = ran('Create Reviews rows') ? $('Create Reviews rows').all().filter(i => i.json && i.json.object === 'page').length : 0;
const escOk = ran('Create escalations') ? $('Create escalations').all().filter(i => i.json && i.json.object === 'page').length : 0;
const failed = F.counts.deferFailed > 0 || closed !== F.updates.length || rowsOk !== F.reviewRows.length || escOk !== F.escalations.length;
return [{ json: { status: failed ? 'partial' : 'closed', ...F.counts, closed, reviewRowsWritten: rowsOk, escalationsWritten: escOk } }];
