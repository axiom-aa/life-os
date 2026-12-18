// Drives the built Code nodes the way n8n wires them, against FakeNotion and a fake
// model. Synthetic data only ("Zebra Lighthouse"), never real records.
const fs = require('fs');
const path = require('path');
const { FakeNotion } = require('./fake_notion');

const ROOT = path.join(__dirname, '..');
const libCode = fs.readFileSync(path.join(ROOT, 'src/lib.js'), 'utf8');
const { PROPS, REQUIRED_OPTIONS } = new Function(libCode + '; return { PROPS, REQUIRED_OPTIONS };')();

const DS = { goals: 'ds-goals', milestones: 'ds-ms', projects: 'ds-proj', tasks: 'ds-tasks', areas: 'ds-areas',
  decisions: 'ds-dec', capacity: 'ds-cap', dq: 'ds-dq' };
const EXTRA_OPTIONS = {
  'goals.status': ['Aspirational', 'Incubating', 'Active', 'Achieved', 'Abandoned', 'Superseded'],
  'goals.priority': ['Critical', 'High', 'Medium', 'Low'],
  'goals.timeHorizon': ['Quarter', 'Annual', '3-Year', 'Life'],
  'milestones.status': ['Not Started', 'In Progress', 'Blocked', 'Done'],
  'projects.status': ['Incubating', 'Active', 'Blocked', 'Stalled', 'Paused', 'Completed', 'Archived'],
  'tasks.status': ['Inbox', 'Next', 'Scheduled', 'In Progress', 'Waiting', 'Completed', 'Deferred', 'Cancelled'],
  'tasks.energy': ['Deep', 'Shallow', 'Admin', 'Social', 'Physical'],
  'tasks.context': ['@laptop', '@library', '@phone', '@errand', '@anywhere'],
  'tasks.createdBy': ['Human', 'Extractor', 'Decomposer', 'Scheduler'],
  'decisions.status': ['Active', 'Reversed', 'Superseded', 'Validated', 'Invalidated'],
  'capacity.status': ['Active', 'Superseded', 'Draft'],
  'dq.type': ['Capacity', 'Review sync', 'Plan Approval'],
  'dq.status': ['Awaiting You', 'Decided', 'Applied', 'Expired'],
  'dq.severity': ['Blocking', 'High', 'Medium', 'Low'],
  'dq.yourDecision': ['Accepted', 'Chose alternative', 'Modified', 'Rejected all'],
};
function buildSchemas(opts = {}) {
  const schemas = {};
  for (const [db, spec] of Object.entries(PROPS)) {
    const properties = {};
    for (const [key, [cands, types]] of Object.entries(spec)) {
      if ((opts.drop || []).includes(`${db}.${key}`)) continue;
      let type = types[0];
      if ((opts.formula || []).includes(`${db}.${key}`)) type = 'formula';
      properties[cands[0]] = { name: cands[0], type, options: EXTRA_OPTIONS[`${db}.${key}`] || (REQUIRED_OPTIONS[db] || {})[key] || [] };
    }
    if (db === 'goals') properties['Progress %'] = { name: 'Progress %', type: 'rollup' };
    schemas[DS[db]] = { key: db, properties };
  }
  return schemas;
}

// ---- n8n-like runner
function makeRunner() {
  const outputs = {};
  const $ = name => ({
    first: () => { if (!outputs[name]) throw new Error(`node "${name}" has not run`); return outputs[name][0]; },
    all: () => { if (!outputs[name]) throw new Error(`node "${name}" has not run`); return outputs[name]; },
    get isExecuted() { return !!outputs[name]; },
  });
  const rt = items => JSON.parse(JSON.stringify(items));
  return {
    outputs,
    code(name, file, input) {
      const src = fs.readFileSync(path.join(ROOT, 'nodes', file), 'utf8');
      const items = input || [];
      const res = new Function('$input', '$', src)({ all: () => items, first: () => items[0] }, $);
      outputs[name] = rt(res); return outputs[name];
    },
    http(name, input, fn) { outputs[name] = rt(input.map(i => ({ json: fn(i.json) }))); return outputs[name]; },
    set(name, items) { outputs[name] = rt(items); return outputs[name]; },
  };
}

// ---- The decomposer, wired as sub_decompose_goal
function runDecompose(N, trigger, model, ctxPatch) {
  const r = makeRunner();
  const D = 'sub_decompose_goal/';
  r.set('When called', [{ json: trigger }]);
  r.code('Context', D + '01_context.js');
  // Patch the constants the way the user pastes them
  const c = r.outputs.Context[0].json; c.dataSources = Object.assign({}, DS); Object.assign(c, ctxPatch || {});
  r.code('Schema items', D + '02_schema_items.js');
  r.http('Get schemas', r.outputs['Schema items'], j => N.schemaResponse(j.id));
  r.code('Resolve schema', D + '03_resolve_schema.js', r.outputs['Get schemas']);
  r.http('Get goal', [{ json: {} }], () => N.get(trigger.goal_id));
  r.code('Build queries', D + '04_build_queries.js', r.outputs['Get goal']);
  r.http('Query data sources', r.outputs['Build queries'], j => N.query(j.ds, j.body));
  r.code('Task query', D + '05_task_query.js', r.outputs['Query data sources']);
  if (r.outputs['Task query'][0].json.hasProjects) r.http('Query tasks', r.outputs['Task query'], j => N.query(j.ds, j.body));
  const bi = r.code('Build decomposer input', D + '06_build_input.js', r.outputs['Query tasks'] || r.outputs['Task query']);
  if (bi[0].json.skip) return { r, result: bi[0].json.result };
  r.code('Build decomposer request', D + '07_build_request.js', bi);
  r.http('Call decomposer', r.outputs['Build decomposer request'], j => model(j.request, 1));
  let v = r.code('Validate plan', D + '08_validate_plan.js', r.outputs['Call decomposer']);
  if (!v[0].json.ok) {
    r.code('Build retry request', D + '09_build_retry_request.js', v);
    r.http('Call decomposer (retry)', r.outputs['Build retry request'], j => model(j.request, 2));
    v = r.code('Validate plan (retry)', D + '08_validate_plan.js', r.outputs['Call decomposer (retry)']);
    if (!v[0].json.ok) return { r, result: v[0].json.result };
  }
  r.code('Render plan row', D + '10_render_plan_row.js', v);
  r.http('Create plan row', r.outputs['Render plan row'], j => N.create(j.create_body));
  r.http('Append plan body', r.outputs['Create plan row'], j => (N.markdown = N.markdown || {}, N.markdown[j.id] = r.outputs['Render plan row'][0].json.markdown, { object: 'page_markdown' }));
  r.http('Read plan row', r.outputs['Append plan body'], () => N.get(r.outputs['Create plan row'][0].json.id));
  const chk = r.code('Check plan row', D + '11_check_plan_row.js', r.outputs['Read plan row']);
  return { r, result: chk[0].json.result };
}

// ---- The apply workflow, wired as 04b_apply_plan
function runApply(N, model, userId) {
  const r = makeRunner();
  const A = '04b_apply_plan/';
  r.code('Context', A + '01_context.js');
  const c = r.outputs.Context[0].json; c.dataSources = Object.assign({}, DS); c.user_id = userId;
  r.code('Schema items', A + '02_schema_items.js');
  r.http('Get schemas', r.outputs['Schema items'], j => N.schemaResponse(j.id));
  r.code('Resolve schema', A + '03_resolve_schema.js', r.outputs['Get schemas']);
  r.code('Find decided plans', A + '04_find_decided.js');
  r.http('Query decided plans', r.outputs['Find decided plans'], j => N.query(j.ds, j.body));
  const pk = r.code('Pick plan row', A + '05_pick_plan_row.js', r.outputs['Query decided plans']);
  if (!pk[0].json.skip) {
    r.http('Query state', pk, j => N.query(j.ds, j.body));
    r.http('Get goal (apply)', [pk[0]], j => N.get(j.pick.plan.goal_id));
  }
  const d = r.code('Decide action', A + '06_decide_action.js', r.outputs['Query state'] || pk)[0].json;
  let upd = null, sub = null;
  if (d.action === 'none') return { r, action: 'none' };
  if (d.action === 'reject' || d.action === 'invalid') upd = d.row_update;
  if (d.action === 'revise') {
    sub = runDecompose(N, d.call, model);
    r.set('Revise plan', [{ json: sub.result }]);
    upd = r.code('After revise', A + '07_after_revise.js', r.outputs['Revise plan'])[0].json.row_update;
  }
  if (d.action === 'apply') {
    const mw = r.code('Milestone writes', A + '08_milestone_writes.js', r.outputs['Decide action']);
    if (!mw[0].json.skip) r.http('Create milestones', mw, j => N.create(j.body));
    const tw = r.code('Task writes', A + '09_task_writes.js', r.outputs['Create milestones'] || mw);
    if (!tw[0].json.skip) r.http('Create tasks', tw, j => N.create(j.body));
    const lw = r.code('Link writes', A + '10_link_writes.js', r.outputs['Create tasks'] || tw);
    if (!lw[0].json.skip) r.http('Patch links', lw, j => N.patch(j.page_id, j.body));
    const vr = r.code('Verify reads', A + '11_verify_reads.js', r.outputs['Patch links'] || lw);
    r.http('Query verify', vr, j => N.query(j.ds, j.body));
    const vp = r.code('Verify page ids', A + '12_verify_page_ids.js', r.outputs['Query verify']);
    r.http('Get pages (verify)', vp, j => N.get(j.page_id));
    upd = r.code('Verify & report', A + '13_verify_report.js', r.outputs['Get pages (verify)'])[0].json.row_update;
  }
  const ru = r.code('Row update', A + '14_row_update.js', [{ json: { row_update: upd } }])[0].json;
  r.set('Update row', [{ json: N.patch(ru.row_id, ru.patch_body) }]);
  N.markdown = N.markdown || {}; N.markdown[upd.row_id] = (N.markdown[upd.row_id] || '') + upd.markdown;
  return { r, action: d.action, upd, sub, decide: d };
}

module.exports = { buildSchemas, DS, runDecompose, runApply, PROPS };
