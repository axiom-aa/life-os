// api-command · Plan check (P2c, goal.plan). The decomposer's own pre-checks, asked first so the app can answer
// at once; then a planning run is queued (api_goal_plan → sub_decompose_goal, one AI call, minutes).
// Output: { action: 'queue', call } or { action: 'stop', http, result | error }.
const R = $('Route').first().json;
const normId = v => String(v || '').replace(/-/g, '').toLowerCase();
const GOALS = 'e9cce3421db947e99c78ce683dbee867';
function readProp(p) {
  if (!p || typeof p !== 'object') return undefined;
  switch (p.type) {
    case 'select': return p.select ? p.select.name : null;
    case 'title': return (p.title || []).map(t => t.plain_text || '').join('');
    case 'relation': return (p.relation || []).map(r => r.id);
    case 'number': return p.number;
    case 'rollup': { const r = p.rollup || {}; return r.type === 'number' ? r.number : null; }
    case 'formula': { const f = p.formula || {}; const v = f[f.type]; return v === undefined ? null : v; }
    default: return null;
  }
}
const titleOf = page => { for (const v of Object.values(page.properties || {})) if (v && v.type === 'title') return readProp(v) || 'Untitled'; return 'Untitled'; };
const stop = (http, code, message, extra = {}) => [{ json: { action: 'stop', http, error: { code, message, field: null, current: null, retryable: http === 503, ...extra } } }];

const g = $('Read goal').first().json || {};
if (g.error || g.object === 'error' || g.object !== 'page') {
  if (g.status === 404 || g.code === 'object_not_found') return stop(404, 'not_found', 'That goal no longer exists');
  return stop(503, 'upstream_unavailable', 'Notion could not be read just now');
}
if (g.in_trash || g.archived || normId(g.parent && g.parent.data_source_id) !== GOALS) return stop(404, 'not_found', 'That goal no longer exists');
const P = g.properties || {};
const v = n => { const x = readProp(P[n]); return x === undefined ? null : x; };
const sens = v('Effective Sensitivity');
if (typeof sens !== 'string' || /failing closed|unknown|missing/i.test(sens) || !/private|normal/i.test(sens)) return stop(404, 'not_found', 'That goal no longer exists');
const entity = { id: g.id, title: titleOf(g), url: g.url, private: /private/i.test(sens) };
const status = v('Status');
if (['Achieved', 'Abandoned', 'Superseded'].includes(status)) return stop(422, 'validation_failed', `This goal is ${status}, so there is nothing to plan`);
const msCount = v('Milestone Count') || 0;
if (msCount > 0) return stop(422, 'validation_failed', `This goal already has ${msCount} milestone${msCount === 1 ? '' : 's'}. To change the plan, answer its Plan Approval row with Modified.`);
const areas = v('Area') || [];
if (areas.length !== 1) return stop(422, 'validation_failed', areas.length ? 'The planner needs exactly one Area on the goal; it has more. Set one in Notion.' : 'The planner needs the goal to have an Area. Set one in Notion.');

const rows = $('Find plan rows').first().json || {};
if (!Array.isArray(rows.results)) return stop(503, 'upstream_unavailable', 'Notion could not be read just now');
const open = rows.results.filter(r => !r.in_trash && !r.archived);
if (open.length) {
  const r = open[0];
  const rs = readProp((r.properties || {}).Status);
  return [{ json: { action: 'stop', http: 200, result: { status: 'matched_existing', verified: true,
    verifiedWhat: `A plan for this goal is already in Decisions (${rs === 'Decided' ? 'answered, being applied' : 'waiting for your answer'}); no new plan was started`,
    next: null, entity: { id: r.id, title: titleOf(r), url: r.url, private: entity.private }, events: [], warnings: [], replayed: false } } }];
}
// A plan started in the last 20 minutes and not yet written (the row appears only when the run finishes).
const sd = $getWorkflowStaticData('global');
sd.planning = sd.planning || {};
const now = Date.now();
for (const [k, t] of Object.entries(sd.planning)) if (now - t > 20 * 60 * 1000) delete sd.planning[k];
const key = normId(g.id);
if (sd.planning[key]) {
  const at = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' }).format(new Date(sd.planning[key]));
  return [{ json: { action: 'stop', http: 202, result: { status: 'queued', verified: false, verifiedWhat: null,
    next: `A plan for this goal is already being drafted (started ${at}); it appears in Decisions when ready`, entity, events: [], warnings: [], replayed: false } } }];
}
sd.planning[key] = now;
return [{ json: { action: 'queue', key, entity, call: { user_id: 'owner', goal_id: g.id, mode: 'initial' } } }];
