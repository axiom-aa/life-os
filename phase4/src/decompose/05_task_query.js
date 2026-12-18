// Node: Task query — Code. Builds the open-task query for the goal's projects.
// Followed by "Has projects?" (If: {{ $json.hasProjects }} is true) → "Query tasks"
// (same HTTP settings as "Query data sources"). Both If branches go to
// "Build decomposer input".
const S = $('Resolve schema').first().json.S;
const asked = $('Build queries').all().map(i => i.json);
const got = $input.all().map(i => i.json);
const idx = asked.findIndex(a => a.key === 'projects');
const projects = ((got[idx] && got[idx].results) || []).filter(p => !p.in_trash && !p.archived);
const ids = projects.map(p => p.id);

if (ids.length === 0) return [{ json: { hasProjects: false } }];
const statusName = N(S, 'tasks', 'status');
const closed = (S.tasks.options.status || []).filter(o => CLOSED_TASK.includes(lc(o)));
const filter = { and: [
  { or: ids.map(id => fEq(S, 'tasks', 'project', id)) },
  ...closed.map(o => S.tasks.types.status === 'status'
    ? { property: statusName, status: { does_not_equal: o } }
    : { property: statusName, select: { does_not_equal: o } }),
] };
return [{ json: { hasProjects: true, key: 'tasks', ds: S.tasks.ds, body: { filter, page_size: 100 } } }];
