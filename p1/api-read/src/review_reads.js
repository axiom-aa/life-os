// api-read · Review reads (contract 1.6, Phase 6A). After "Read review items" picked the day: one Notion query for
// the tasks planned that day (Scheduled For or Due Date on it), plus any task edited since that day began, so a task
// moved to another day after 20:30 is still found. Shape reviews keeps only those that belong.
const row = ($input.first() || {}).json || {};
const d = typeof row.review_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.review_date) ? row.review_date : $('Route').first().json.today;
return [{ json: { url: 'https://api.notion.com/v1/data_sources/677c42f7-3830-4a41-ab50-db4cd9d4496f/query', body: { page_size: 100, filter: { or: [
  { property: 'Scheduled For', date: { equals: d } },
  { property: 'Due Date', date: { equals: d } },
  { timestamp: 'last_edited_time', last_edited_time: { on_or_after: d } },
] } } } }];
