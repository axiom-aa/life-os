// Synthetic Notion pages in the raw API shape ("Zebra Lighthouse"). Never real records.
const DS = {
  goals: 'e9cce342-1db9-47e9-9c78-ce683dbee867', milestones: 'a857ad40-8a6a-48da-9c80-55402a9e5114',
  projects: '003df1d5-0b95-4942-895e-d1e29ff8834b', tasks: '677c42f7-3830-4a41-ab50-db4cd9d4496f',
  areas: '94d4a325-d0d7-4c5f-b57c-fa8c881e6dcd', capacity: '01412124-b8f7-4daa-b7fe-9f66316f3167',
  dq: '8cc5c6da-17b9-4c8c-918c-04963f44a4c1', commitments: '15a4c97b-e023-47ff-b8ee-f6e1cb4c330c',
  rewardPlans: 'b539e31c-2614-4b15-b6ab-522b4d173aaa',
};
let seq = 0;
const id = () => { seq += 1; const h = seq.toString(16).padStart(12, '0'); return `00000000-0000-4000-8000-${h}`; };
const P = {
  title: s => ({ type: 'title', title: [{ plain_text: s }] }),
  text: s => ({ type: 'rich_text', rich_text: s ? [{ plain_text: s }] : [] }),
  sel: s => ({ type: 'select', select: s ? { name: s } : null }),
  num: n => ({ type: 'number', number: n === undefined ? null : n }),
  date: d => ({ type: 'date', date: d ? { start: d } : null }),
  rel: ids => ({ type: 'relation', relation: (ids || []).map(i => ({ id: i })), has_more: false }),
  check: b => ({ type: 'checkbox', checkbox: !!b }),
  fstr: s => ({ type: 'formula', formula: { type: 'string', string: s === undefined ? null : s } }),
  fnum: n => ({ type: 'formula', formula: { type: 'number', number: n === undefined ? null : n } }),
};
const page = (ds, props, extra = {}) => { const i = extra.id || id(); return { object: 'page', id: i, url: `https://app.notion.com/p/${i.replace(/-/g, '')}`,
  parent: { type: 'data_source_id', data_source_id: DS[ds] }, in_trash: false, created_time: '2026-11-20T10:00:00.000Z', properties: props }; };
const sens = s => P.fstr(s === undefined ? 'Normal — from area' : s);

function area(name, opts = {}) { return page('areas', { Name: P.title(name), 'Default Sensitivity': P.sel(opts.sens || 'Normal') }); }
function goal(name, o = {}) {
  return page('goals', { Goal: P.title(name), Status: P.sel(o.status || 'Active'), Priority: P.sel(o.priority || 'High'), 'Time Horizon': P.sel(o.horizon || 'Quarter'),
    Health: P.fstr(o.health === undefined ? '🟢 On Track' : o.health), 'Variance pp': P.fnum(o.variance === undefined ? 0 : o.variance),
    'Hours To Recover': P.fnum(o.htr === undefined ? 0 : o.htr), 'Target Date': P.date(o.target || '2027-01-10'),
    'Effective Sensitivity': sens(o.sens), Area: P.rel(o.area ? [o.area] : []) });
}
function project(name, o = {}) {
  return page('projects', { Project: P.title(name), Status: P.sel(o.status || 'Active'), Goal: P.rel(o.goal ? [o.goal] : []),
    'Next Action': P.rel(o.next ? [o.next] : []), 'Effective Sensitivity': sens(o.sens) });
}
function milestone(name, o = {}) { return page('milestones', { Milestone: P.title(name), Goal: P.rel(o.goal ? [o.goal] : []), 'Target Date': P.date(o.target || null), Status: P.sel(o.status || 'Not Started') }); }
function task(name, o = {}) {
  return page('tasks', { Task: P.title(name), Status: P.sel(o.status || 'Next'), Project: P.rel(o.project ? [o.project] : []), Milestone: P.rel(o.milestone ? [o.milestone] : []),
    Area: P.rel(o.area ? [o.area] : []), 'Est. Minutes': P.num(o.est === undefined ? 30 : o.est), Energy: P.sel(o.energy === undefined ? 'Shallow' : o.energy),
    'Due Date': P.date(o.due), 'Scheduled For': P.date(o.scheduled), 'Blocked By': P.rel(o.blockedBy), 'Defer Count': P.num(o.defers === undefined ? null : o.defers),
    'Created By': P.sel(o.createdBy || 'Decomposer'), 'Effective Sensitivity': o.sens === null ? P.fstr(null) : sens(o.sens), 'Fixed Commitment': P.check(o.fixed), 'Actual Minutes': P.num(null), 'Plan Ref': P.text(o.planRef || '') }, o.id ? { id: o.id } : {});
}
function capacity(o = {}) {
  return page('capacity', { 'Profile Name': P.title(o.name || 'v1 — Zebra baseline'), Status: P.sel('Active'),
    'Deep Hrs — Weekday': P.num(o.dw === undefined ? 3.5 : o.dw), 'Shallow Hrs — Weekday': P.num(o.sw === undefined ? 3 : o.sw),
    'Deep Hrs — Weekend Day': P.num(o.de === undefined ? 2 : o.de), 'Shallow Hrs — Weekend Day': P.num(o.se === undefined ? 1 : o.se),
    'Planning Capacity Target %': P.num(o.target === undefined ? 75 : o.target), 'Effective From': P.date(o.from || '2026-10-01'), 'Effective To': P.date(null),
    'Peak Window': P.text('08:00–12:00'), 'No Deep Work After': P.text('18:00') });
}
function commitment(name, o = {}) {
  return page('commitments', { Commitment: P.title(name), 'Due Date': P.date(o.due), Type: P.sel(o.type || 'External'), 'Related Project': P.rel(o.project ? [o.project] : []),
    'Effective Sensitivity': sens(o.sens), 'To Whom': P.rel(o.toWhom ? [o.toWhom] : []), Status: P.sel('Open') });
}
function dq(name, o = {}) { return page('dq', { Conflict: P.title(name), Severity: P.sel(o.severity || 'Medium'), Status: P.sel('Awaiting You') }); }
function rewardPlan(name, o = {}) {
  return page('rewardPlans', { 'Reward Plan': P.title(name), Goal: P.rel(o.goal ? [o.goal] : []), Project: P.rel(o.project ? [o.project] : []),
    Milestone: P.rel(o.milestone ? [o.milestone] : []), Task: P.rel(o.task ? [o.task] : []), 'Effective Sensitivity': sens(o.sens), 'Achievement Status': P.sel('Approved') });
}
module.exports = { DS, P, page, area, goal, project, milestone, task, capacity, commitment, dq, rewardPlan };
