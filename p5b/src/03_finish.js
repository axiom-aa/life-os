// Node: Finish — Code. After the adapters. Final status from what the adapters recorded: every adapter that ran
// delivered → sent; some → partial; none → failed. "Skipped" (push with no device subscribed) doesn't count either
// way. No adapter ran → sent with a "skipped" delivery, so the PWA Notifications list still shows it.
const D = $('Decide').first().json;
const ran = n => { try { return $(n).isExecuted; } catch (e) { return false; } };
const results = [];
let mixed = false;
if (ran('Send email')) {
  const e = $('Send email').first().json || {};
  const ok = Array.isArray(e.accepted) && e.accepted.length > 0 && !e.error;
  results.push({ adapter: 'email', status: ok ? 'delivered' : 'failed', detail: ok ? `accepted ${e.accepted.length}` : ('email not confirmed: ' + String((e.error && (e.error.message || e.error)) || 'no response').replace(/[^\s<>@]+@[^\s<>@]+/g, '<address>')).slice(0, 300) });
}
if (ran('Send push')) {
  // Gateway /internal/deliver answers { devices, sent, failed, revoked } (gateway 0.4.0); full response, never throws.
  const r = $('Send push').first().json || {};
  const b = r.body && typeof r.body === 'object' ? r.body : {};
  if (r.statusCode === 200 && [b.devices, b.failed, b.revoked, b.sent].every(v => Number.isSafeInteger(v) && v >= 0) &&
      b.devices === b.sent + b.failed + b.revoked) {
    // Expired endpoints are no longer subscribers. A live device failure or uncertain tracking degrades success.
    mixed = b.sent > 0 && (b.failed > 0 || b.trackingFailed === true);
    if (b.devices === 0) results.push({ adapter: 'push', status: 'skipped', detail: 'no device has notifications on' });
    else results.push({ adapter: 'push', status: b.sent > 0 ? 'delivered' : 'failed', detail: `${b.sent} of ${b.devices} device${b.devices === 1 ? '' : 's'}${b.revoked ? `, ${b.revoked} revoked` : ''}` });
  } else {
   const raw = b.error?.code || r.error?.code;
    const code = ['ECONNREFUSED','ETIMEDOUT','text_not_allowed','push_error','push_unavailable'].includes(raw) ? raw : '';
    results.push({ adapter: 'push', status: 'failed', detail: `gateway ${r.statusCode || 'no answer'}${code ? ` ${code}` : ''}`.slice(0, 300) });
  }
}
const counted = results.filter(x => x.status !== 'skipped');
const delivered = counted.filter(x => x.status === 'delivered').length;
const status = mixed ? 'partial' : !counted.length ? 'sent' : delivered === counted.length ? 'sent' : delivered ? 'partial' : 'failed';
const deliveries = results.length ? results : [{ adapter: 'push', status: 'skipped', detail: 'no adapter configured for this message yet' }];
return [{ json: { outbox_id: D.outbox_id, status, deliveries } }];
