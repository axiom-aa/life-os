// Node: Build queries — Code. Runs after "Get goal". One item per query; feeds
// "Query data sources" (HTTP POST https://api.notion.com/v1/data_sources/{{ $json.ds }}/query,
//  body JSON {{ JSON.stringify($json.body) }}, Notion bearer (HTTP), Notion-Version,
//  Batching 1 item / 400 ms).
const ctx = $('Context').first().json;
const S = $('Resolve schema').first().json.S;
const goal = $input.first().json;

if (!goal || goal.object !== 'page') fail(`goal ${ctx.goal_id} not found (${goal && (goal.message || goal.code)})`);
if (goal.in_trash || goal.archived) fail(`goal ${ctx.goal_id} is in the trash`);
const primary = rd(S, 'goals', 'area', goal) || [];
if (primary.length !== 1) fail(`goal must have exactly one primary Area (has ${primary.length})`);

const q = (key, db, filter) => ({ json: { key, ds: S[db].ds, body: filter ? { filter, page_size: 100 } : { page_size: 100 } } });

const inForce = ['Active', 'Validated'].filter(o => (S.decisions.options.status || []).some(x => lc(x) === lc(o)));
const outItems = [
  q('milestones', 'milestones', fEq(S, 'milestones', 'goal', ctx.goal_id)),
  q('projects', 'projects', fEq(S, 'projects', 'goal', ctx.goal_id)),
  q('areas', 'areas', null),
  q('decisions', 'decisions', { or: inForce.map(o => fEq(S, 'decisions', 'status', o)) }),
  q('capacity', 'capacity', fEq(S, 'capacity', 'status', 'Active')),
  q('dqOpen', 'dq', { and: [
    fEq(S, 'dq', 'type', 'Plan Approval'),
    { or: [fEq(S, 'dq', 'status', 'Awaiting You'), fEq(S, 'dq', 'status', 'Decided')] },
  ] }),
  q('goalsSameArea', 'goals', { and: [
    fEq(S, 'goals', 'area', primary[0]),
    fEq(S, 'goals', 'status', 'Active'),
  ] }),
];
return outItems;
