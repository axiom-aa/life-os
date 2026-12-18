// api-read · Shape notifications (contract 1.5, Phase 5C). Answers /views/notifications from lifeos.outbox:
// the last 30 days of messages (not tests, not cancelled, not de-duplicated repeats), newest first, at most 50.
// Push text and email subjects never hold record text (fixed phrases); the email body is not returned.
// Input: "Read notifications" (Postgres, one row). Output: { viaWebhook, status, body } like Shape.
const C = $('Route').first().json;
const respond = (status, body) => [{ json: { viaWebhook: C.viaWebhook, status, body } }];
const row = ($input.first() || {}).json || {};
if (typeof row.items === 'string') { try { row.items = JSON.parse(row.items); } catch (e) { row.items = null; } }
if (row.error || !Array.isArray(row.items) || (row.quiet_until != null && !Number.isFinite(Date.parse(row.quiet_until)))) return respond(503, { error: { code: 'upstream_unavailable', message: 'Notifications could not be read just now', retryable: true, requestId: C.requestId } });
const hm = t => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' }).format(new Date(t));
const ROUTE = { briefing: 'today', review: 'reviews', blocking: 'decisions', nudge: 'today', system: 'today' };
const label = x => {
  const sent = (x.deliveries || []).filter(d => d.status === 'delivered').map(d => d.adapter);
  switch (x.status) {
    case 'sent': return sent.length ? `Sent by ${sent.join(' and ')}` : 'In app only';
    case 'partial': return `Partly sent${sent.length ? ` (${sent.join(' and ')} worked)` : ''}`;
    case 'failed': return 'Not delivered';
    case 'held_quiet': return x.release_after ? `Held for quiet time until ${hm(x.release_after)}` : 'Held for quiet time';
    case 'held_budget': return x.release_after ? `Waiting for the ${hm(x.release_after)} slot` : 'Waiting for the next slot';
    case 'sending': return 'Sending';
    default: return 'Queued';
  }
};
const items = row.items.map(x => ({
  id: x.id, createdAt: x.created_at, localDate: x.local_date, kind: x.kind, text: x.push_text, subject: x.email_subject || null,
  status: x.status, statusLabel: label(x), heldUntil: /^held_/.test(x.status) ? x.release_after || null : null,
  read: !!x.read_at, readAt: x.read_at || null, route: ROUTE[x.kind] || 'today', privateOmitted: x.private_omitted ?? null,
  channels: (x.deliveries || []).map(d => ({ adapter: d.adapter, status: d.status, at: d.at }))
}));
const quiet = row.quiet_until && new Date(row.quiet_until) > new Date() ? row.quiet_until : null;
const now = new Date().toISOString();
return respond(200, { schemaVersion: '1.0', resource: 'notifications', generatedAt: now, sourceSyncedAt: now, stale: false, cacheAgeSeconds: 0,
  data: { notifications: items, unreadCount: items.filter(i => !i.read).length, quietUntil: quiet },
  omitted: { sensitivityUnknown: 0 }, warnings: [] });
