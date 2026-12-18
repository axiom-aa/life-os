// api-command · Import call (P2d). After Create import row: the row must exist and read as written, then import_chat
// is started (not waited for). Output: { ok: true, entity, user_id, conversation, job } → Start import;  { ok: false, why } → Finish (503, nothing queued).
const P = $('Import plan').first().json;
const R = $('Route').first().json;
const page = $input.first().json || {};
const title = page.object === 'page' ? Object.values(page.properties || {}).filter(v => v && v.type === 'title').map(v => (v.title || []).map(t => t.plain_text || '').join(''))[0] : null;
if (page.object !== 'page' || title !== P.create_body.properties.Title.title[0].text.content) {
  return [{ json: { ok: false, why: page.message || page.code || 'the import record was not created' } }];
}
// The item itself is import_chat's input (Start import passes it on whole)
return [{ json: { ok: true, entity: { id: page.id, title, url: page.url, private: P.private === true },
  user_id: 'owner', conversation: { pageId: page.id, url: page.url, title }, job: P.job, ...(R.is_test === true ? { is_test: true } : {}) } }];
