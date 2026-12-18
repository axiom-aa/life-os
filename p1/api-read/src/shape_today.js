// api-read · Shape today (contract 1.5, Phase 5A). Answers /views/today from the row 05_daily_briefing stored in
// lifeos.briefings. Nothing is recomputed: the briefing was built, and its sensitivity applied, when it was stored.
// Input: "Read briefing" (Postgres). Output: { viaWebhook, status, body } like Shape.
const C = $('Route').first().json;
const respond = (status, body) => [{ json: { viaWebhook: C.viaWebhook, status, body } }];
const unavailable = (message, retryable) => respond(503, { error: { code: 'upstream_unavailable', message, retryable, requestId: C.requestId } });
const rows = $input.all().map(i => i.json || {});
if (rows.some(r => r.error)) return unavailable('The briefing could not be read just now', true);
const row = rows.find(r => Object.hasOwn(r, 'briefing'));
let brief = null;
try { brief = row ? (typeof row.briefing === 'string' ? JSON.parse(row.briefing) : row.briefing) : null; }
catch (e) { return unavailable('The stored briefing could not be read', false); }
if (row && (!brief || typeof brief !== 'object' || !Array.isArray(brief.top) || !Array.isArray(brief.deferred) || !brief.generatedAt || !Number.isInteger(brief.omitted?.sensitivityUnknown) || brief.omitted.sensitivityUnknown < 0))
  return unavailable('Invalid stored briefing', false);
const now = new Date().toISOString();
return respond(200, { schemaVersion: '1.0', resource: 'today', generatedAt: now,
  sourceSyncedAt: brief && brief.generatedAt ? brief.generatedAt : now, stale: false, cacheAgeSeconds: 0,
  data: brief, omitted: { sensitivityUnknown: brief ? (brief.omitted?.sensitivityUnknown ?? null) : 0 },
  warnings: brief ? [] : [{ code: 'no_briefing', message: 'No briefing yet today. It is made at 06:30.' }] });
