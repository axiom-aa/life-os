// Node: Build reads (07_weekly_review) — Code. One Notion data-source query per item; "Query Notion" pages through
// each one and is set to retry 3× then stop the run (never a partial review).
const ctx = $('Context').first().json;
const DS = ctx.dataSources;
const sel = (property, op, value) => ({ property, select: { [op]: value } });
const q = (key, ds, filter) => ({ json: { key, ds: DS[ds], body: { page_size: ctx.pageSize, ...(filter ? { filter } : {}) } } });
return [
  q('goals', 'goals', { or: [sel('Status', 'equals', 'Active'), sel('Status', 'equals', 'Incubating')] }),
  q('projects', 'projects', sel('Status', 'equals', 'Active')),
  q('milestones', 'milestones'),
  q('openTasks', 'tasks', { and: [sel('Status', 'does_not_equal', 'Completed'), sel('Status', 'does_not_equal', 'Cancelled')] }),
  // No completion date exists: a Completed task's last edit is the proxy (as the briefing's momentum). 5 weeks back.
  q('doneTasks', 'tasks', { and: [sel('Status', 'equals', 'Completed'), { timestamp: 'last_edited_time', last_edited_time: { on_or_after: ctx.historyStart } }] }),
  q('commitments', 'commitments', sel('Status', 'equals', 'Open')),
  q('capacity', 'capacity', sel('Status', 'equals', 'Active')),
  q('areas', 'areas'),
  q('dq', 'dq', sel('Status', 'equals', 'Awaiting You')),
];
