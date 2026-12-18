// import_chat · Check. The import page reads the status set; otherwise the run fails loudly (Server error alerts).
const S = $('Summarise').first().json;
const page = $input.first().json || {};
const v = ((page.properties || {})['Sync Status'] || {}).select;
if (page.object !== 'page' || !v || v.name !== S.status) throw new Error(`import_chat: the import page did not read ${S.status} after the update (${page.message || page.code || (v && v.name) || 'no page'})`);
const ap = $('Append summary').first().json || {};
return [{ json: { ok: S.status === 'Reconciled', status: S.status, counts: S.counts, summaryWritten: !(ap.object === 'error' || ap.error) } }];
