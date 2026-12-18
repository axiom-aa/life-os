// api-command · Import plan (P2d). After Read areas (import) and Find import:
//  preview → the items and what would happen to each (nothing written);
//  start   → the Conversations row to create for this import, and the job for import_chat.
// Output: { action: 'stop', status, body } → Finish;  { action: 'start', create_body, job, hash } → Create import row.
const R = $('Route').first().json;
const C = $('Import check').first().json;
const fail = (status, code, message, extra = {}) => [{ json: { action: 'stop', status, body: { error: { code, message, field: null, current: null, retryable: status === 503, ...extra } } } }];
const titleOf = p => { for (const v of Object.values(p.properties || {})) if (v && v.type === 'title') return (v.title || []).map(t => t.plain_text || '').join(''); return ''; };
const sel = (p, n) => { const v = (p.properties || {})[n]; return v && v.type === 'select' && v.select ? v.select.name : null; };
const ar = $('Read areas (import)').first().json || {};
const found = $('Find import').first().json || {};
if (!Array.isArray(ar.results) || !Array.isArray(found.results)) return fail(503, 'upstream_unavailable', 'Notion could not be read just now');
// Areas with known sensitivity only (as /session lists them)
const areas = ar.results.filter(p => !p.in_trash && !p.archived).map(p => ({ id: p.id, title: titleOf(p).trim(), s: sel(p, 'Default Sensitivity') }))
  .filter(a => a.title && (a.s === 'Private' || a.s === 'Normal')).map(a => ({ id: a.id, title: a.title, private: a.s === 'Private' }));
const before = found.results.filter(p => !p.in_trash && !p.archived)[0] || null;
const beforeDate = before ? ((((before.properties || {}).Date || {}).date || {}).start || String(before.created_time || '').slice(0, 10)) : null;
const duplicate = before ? { url: before.url, title: titleOf(before), on: beforeDate } : null;
const ctx = { today: R.today, app: R.args.app, label: R.args.label };

if (R.kind === 'preview') {
  const items = importItems(C.data, areas);
  const preview = { format: 'lifeos.import.v1', app: R.args.app, label: R.args.label || `${R.args.app} — ${C.data.source.chat_title || C.data.summary.slice(0, 60) || 'imported chat'}`,
    summary: C.data.summary || null, source: C.data.source, duplicate, items,
    counts: ['goal', 'project', 'task', 'decision', 'commitment', 'idea'].reduce((o, k) => (o[k] = items.filter(x => x.kind === k).length, o), {}) };
  const warnings = [...C.warnings];
  if (duplicate) warnings.unshift(`Already imported${duplicate.on ? ` on ${duplicate.on}` : ''}: importing it again would only match what it made.`);
  return [{ json: { action: 'stop', status: 200, body: { status: 'preview', verified: false, verifiedWhat: null, next: null, entity: null,
    preview, events: [], warnings, replayed: false } } }];
}

if (duplicate) return fail(422, 'validation_failed', `This answer was already imported${duplicate.on ? ` on ${duplicate.on}` : ''}. Open the import page to see what it made.`, { current: duplicate });
const j = importJob(C.data, areas, R.args.include, R.args.areas, ctx);
if (j.errors) return fail(422, 'validation_failed', j.errors.slice(0, 3).join(' '));
const job = j.job;
const rt = s => (s ? [{ type: 'text', text: { content: String(s).slice(0, 2000) } }] : []);
const create_body = { parent: { data_source_id: 'd607cb38-86b4-4efc-b667-55aada2396e7' }, properties: {
  Title: { title: rt(`Import — ${job.label}`) },
  Platform: { select: { name: R.args.app } },
  Date: { date: { start: R.today } },
  'Content Hash': { rich_text: rt(`import:${C.hash}`) },
  'Sync Status': { select: { name: 'Pending' } },
  'Conversation Type': { select: { name: 'Planning' } },
  'Extractor Version': { rich_text: rt('import-1.0') },
  'North Star Objective': { rich_text: rt(job.summary) },
  'Items Extracted': { number: job.count },
  ...(job.primaryAreaId ? { 'Primary Area': { relation: [{ id: job.primaryAreaId }] } } : {}),
  Sensitivity: { select: { name: job.private ? 'Private' : 'Normal' } },
} };
return [{ json: { action: 'start', create_body, job, hash: C.hash, private: job.private } }];
