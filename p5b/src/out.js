const ran = n => { try { return $(n).isExecuted; } catch (e) { return false; } };
const D = $(ran('Recheck') ? 'Recheck' : 'Decide').first().json;
let status = D.status;
if (ran('Record delivery')) status = ($('Record delivery').first().json || {}).status || 'unknown';
else if (ran('Return to hold')) status = $('Return to hold').first().json.status || 'unknown';
else if (ran('Hold')) status = ($('Hold').first().json || {}).status || 'unknown';
return [{ json: { outbox_id: D.outbox_id, status, action: D.action, reason: D.reason } }];

