// Node: Build reads (05_daily_briefing) — Code. One Notion data-source query per item.
// "Query Notion" pages through each one (start_cursor) and is set to retry 3× then stop the run.
const ctx = $('Context').first().json;
const DS = ctx.dataSources;
const sel = (property, op, value) => ({ property, select: { [op]: value } });
const sevenDaysAgo = new Date(Date.parse(ctx.today + 'T00:00:00Z') - 7 * 86400000).toISOString();
const q = (key, ds, filter, sorts) => ({ json: { key, ds: DS[ds], body: { page_size: ctx.pageSize, ...(filter ? { filter } : {}), ...(sorts ? { sorts } : {}) } } });

return [
  q('goals', 'goals', sel('Status', 'equals', 'Active')),
  q('projects', 'projects', sel('Status', 'equals', 'Active')),
  q('milestones', 'milestones'),
  q('openTasks', 'tasks', { and: [sel('Status', 'does_not_equal', 'Completed'), sel('Status', 'does_not_equal', 'Cancelled')] }),
  // Momentum: no completion date exists, so last edit of a Completed task is the proxy
  q('doneTasks', 'tasks', { and: [sel('Status', 'equals', 'Completed'), { timestamp: 'last_edited_time', last_edited_time: { on_or_after: sevenDaysAgo } }] }),
  q('commitments', 'commitments', { and: [sel('Status', 'equals', 'Open'), { property: 'Due Date', date: { on_or_before: addDays(ctx.today, 7) } }] }),
  q('dq', 'dq', sel('Status', 'equals', 'Awaiting You')),
  q('capacity', 'capacity', sel('Status', 'equals', 'Active')),
  q('rewardPlans', 'rewardPlans', sel('Achievement Status', 'equals', 'Approved')),
  q('areas', 'areas'),
];
