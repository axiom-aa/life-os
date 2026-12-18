// fail() prefix for this subworkflow
// Node: Prepare (sub_close_review) — Code. Called at the start of 05_daily_briefing (before it reads tasks, so it
// sees the new Defer Counts) with { user_id, today, is_test }. Closes every unclosed review day before today (last 7).
const i = $input.first().json || {};
if (!/^\d{4}-\d{2}-\d{2}$/.test(String(i.today || ''))) throw new Error('[sub_close_review] close needs today (YYYY-MM-DD)');
return [{ json: { user_id: i.user_id || 'owner', today: i.today, is_test: i.is_test === true, notionVersion: '2026-03-11',
  dataSources: { tasks: '677c42f7-3830-4a41-ab50-db4cd9d4496f', reviews: '74f22c3f-5661-4580-adac-1b493903e845', dq: '8cc5c6da-17b9-4c8c-918c-04963f44a4c1' } } }];
