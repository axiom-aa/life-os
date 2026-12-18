// Node: Verify reads — Code. Re-reads what the plan should have produced.
// → "Query verify" (POST query, Batching) → "Verify page ids" → "Get pages (verify)"
// (HTTP GET https://api.notion.com/v1/pages/{{ $json.page_id }}) → "Verify & report".
const S = $('Resolve schema').first().json.S;
const plan = $('Decide action').first().json.plan;
return [
  { json: { key: 'milestones', ds: S.milestones.ds, body: { filter: fStarts(S, 'milestones', 'planRef', plan.plan_id + '#'), page_size: 100 } } },
  { json: { key: 'tasks', ds: S.tasks.ds, body: { filter: fStarts(S, 'tasks', 'planRef', plan.plan_id + '#'), page_size: 100 } } },
];
