// Node: Build reads (sub_close_review) — Code. One page GET per distinct task in the open review items.
const rows = $('Read open').all().map(i => i.json || {}).filter(r => r.id);
const ids = [...new Set(rows.map(r => normId(r.task_id)))];
return ids.map(id => ({ json: { task_id: dash(id), url: `https://api.notion.com/v1/pages/${dash(id)}` } }));
