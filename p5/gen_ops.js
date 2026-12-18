// Writes ops.json: the update_workflow operations that add the write path to the live 05_daily_briefing draft.
// Run after build.sh. Never touches "Ping healthchecks" once it exists (Austin's pasted URL lives there).
const fs = require('fs'), path = require('path');
const N = f => fs.readFileSync(path.join(__dirname, 'nodes', f), 'utf8');
const NOTION = { httpHeaderAuth: { id: '4eQKZQZjNTzS8iA1', name: 'Notion bearer (HTTP)' } };
const PG = { postgres: { id: 'tHjIlzrQVlVvPUO3', name: 'Life OS Postgres (lifeos_n8n)' } };
const TEST_OPTIONS = `// Node: Test options — Code. Manual runs only. Edit, then run "Manual test".
// asOf: 'YYYY-MM-DD' plans as if it were that day (null = today). pageSize: Notion page size (100; 5 tests pagination).
// allowWrites: true lets this manual run store the briefing and set Scheduled For like the 06:30 run
// (only once writes are switched on in Context, and never with asOf set).
return [{ json: { asOf: null, pageSize: 100, allowWrites: false } }];
`;
const iff = js => ({ conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'strict' },
  conditions: [{ leftValue: `={{ ${js} }}`, operator: { type: 'boolean', operation: 'true', singleValue: true } }], combinator: 'and' }, options: {} });
const notionHttp = (method, url, extra = {}) => ({ method, url, authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth',
  sendHeaders: true, headerParameters: { parameters: [{ name: 'Notion-Version', value: '2026-03-11' }] }, ...extra,
  options: { batching: { batch: { batchSize: 1, batchInterval: 400 } }, timeout: 60000 } });
const X = 2912, Y = 96;
const nodes = [
  ['Writes?', 'n8n-nodes-base.if', 2.2, [X, Y], iff('$json.writes_on')],
  ['Read earlier briefing', 'n8n-nodes-base.postgres', 2.6, [X + 224, Y - 96], { operation: 'executeQuery',
    query: 'SELECT scheduled_ids::text[] AS ids, replaced_count FROM briefings WHERE user_id = $1 AND briefing_date = $2::date AND NOT is_test;',
    options: { queryReplacement: '={{ [$json.user_id, $json.briefing_date] }}' } }, PG],
  ['Plan writes', 'n8n-nodes-base.code', 2, [X + 448, Y - 96], { jsCode: N('06_plan_writes.js') }],
  ['Nothing to check?', 'n8n-nodes-base.if', 2.2, [X + 672, Y - 96], iff('$json.none === true')],
  ['Read task', 'n8n-nodes-base.httpRequest', 4.2, [X + 896, Y - 192], notionHttp('GET', '=https://api.notion.com/v1/pages/{{ $json.task_id }}'), NOTION],
  ['Decide writes', 'n8n-nodes-base.code', 2, [X + 1120, Y - 192], { jsCode: N('07_decide_writes.js') }],
  ['Nothing to write?', 'n8n-nodes-base.if', 2.2, [X + 1344, Y - 192], iff('$json.none === true')],
  ['Write Scheduled For', 'n8n-nodes-base.httpRequest', 4.2, [X + 1568, Y - 288], notionHttp('PATCH', '=https://api.notion.com/v1/pages/{{ $json.task_id }}',
    { sendBody: true, specifyBody: 'json', jsonBody: '={{ JSON.stringify($json.body) }}' }), NOTION],
  ['Read back', 'n8n-nodes-base.httpRequest', 4.2, [X + 1792, Y - 288], notionHttp('GET', "=https://api.notion.com/v1/pages/{{ $('Decide writes').item.json.task_id }}"), NOTION],
  ['Check writes', 'n8n-nodes-base.code', 2, [X + 2016, Y - 288], { jsCode: N('08_check_writes.js') }],
  ['Collect writes', 'n8n-nodes-base.code', 2, [X + 2240, Y - 96], { jsCode: N('09_collect_writes.js') }],
  ['Store briefing', 'n8n-nodes-base.postgres', 2.6, [X + 2464, Y - 96], { operation: 'executeQuery',
    query: "INSERT INTO briefings (user_id, briefing_date, run_kind, briefing, inputs, model, prompt_version, scheduled_ids) VALUES ($1, $2::date, $3, $4::jsonb, $5::jsonb, NULLIF($6, ''), $7, $8::uuid[]) ON CONFLICT (user_id, briefing_date) DO UPDATE SET generated_at = now(), run_kind = EXCLUDED.run_kind, briefing = EXCLUDED.briefing, inputs = EXCLUDED.inputs, model = EXCLUDED.model, prompt_version = EXCLUDED.prompt_version, scheduled_ids = EXCLUDED.scheduled_ids, replaced_count = briefings.replaced_count + 1 WHERE NOT briefings.is_test RETURNING replaced_count, cardinality(scheduled_ids) AS scheduled;",
    options: { queryReplacement: '={{ $json.params.map(x => x === null ? "" : x) }}' } }, PG],
  ['Result', 'n8n-nodes-base.code', 2, [X + 2688, Y], { jsCode: N('10_result.js') }],
  ['Ping?', 'n8n-nodes-base.if', 2.2, [X + 2912, Y], iff('$json.ping')],
  ['Ping healthchecks', 'n8n-nodes-base.httpRequest', 4.2, [X + 3136, Y - 96], { method: 'GET', url: '=PASTE_PING_URL_HERE{{ $json.suffix }}', options: { timeout: 10000 } }],
  ['Failed?', 'n8n-nodes-base.if', 2.2, [X + 3360, Y], iff("$('Result').first().json.failed === true")],
  ['Stop and Error', 'n8n-nodes-base.stopAndError', 1, [X + 3584, Y - 96], { errorMessage: "={{ $('Result').first().json.message }}" }],
  ['Done', 'n8n-nodes-base.noOp', 1, [X + 3584, Y + 96], {}],
];
const settings = {
  'Read earlier briefing': { executeOnce: true, alwaysOutputData: true, onError: 'stopWorkflow' },
  'Read task': { retryOnFail: true, maxTries: 3, waitBetweenTries: 5000, onError: 'stopWorkflow' },
  'Write Scheduled For': { onError: 'continueRegularOutput' },
  'Read back': { onError: 'continueRegularOutput' },
  'Store briefing': { executeOnce: true, alwaysOutputData: true, onError: 'stopWorkflow' },
  'Ping healthchecks': { onError: 'continueRegularOutput', retryOnFail: true, maxTries: 3, waitBetweenTries: 2000 },
};
const conn = (source, target, sourceIndex = 0) => ({ type: 'addConnection', source, target, sourceIndex, targetIndex: 0 });
const ops = [
  { type: 'setNodeParameter', nodeName: 'Context', path: '/jsCode', value: N('01_context.js') },
  { type: 'setNodeParameter', nodeName: 'Assemble briefing', path: '/jsCode', value: N('05_assemble.js') },
  { type: 'setNodeParameter', nodeName: 'Test options', path: '/jsCode', value: TEST_OPTIONS },
  { type: 'removeNode', nodeName: 'Result' },
  ...nodes.map(([name, type, typeVersion, position, parameters, credentials]) => ({ type: 'addNode', node: { name, type, typeVersion, position, parameters, ...(credentials ? { credentials } : {}) } })),
  ...Object.entries(settings).map(([nodeName, s]) => ({ type: 'setNodeSettings', nodeName, settings: s })),
  conn('Assemble briefing', 'Writes?'),
  conn('Writes?', 'Read earlier briefing', 0), conn('Writes?', 'Result', 1),
  conn('Read earlier briefing', 'Plan writes'), conn('Plan writes', 'Nothing to check?'),
  conn('Nothing to check?', 'Collect writes', 0), conn('Nothing to check?', 'Read task', 1),
  conn('Read task', 'Decide writes'), conn('Decide writes', 'Nothing to write?'),
  conn('Nothing to write?', 'Collect writes', 0), conn('Nothing to write?', 'Write Scheduled For', 1),
  conn('Write Scheduled For', 'Read back'), conn('Read back', 'Check writes'), conn('Check writes', 'Collect writes'),
  conn('Collect writes', 'Store briefing'), conn('Store briefing', 'Result'),
  conn('Result', 'Ping?'), conn('Ping?', 'Ping healthchecks', 0), conn('Ping?', 'Failed?', 1), conn('Ping healthchecks', 'Failed?'),
  conn('Failed?', 'Stop and Error', 0), conn('Failed?', 'Done', 1),
];
fs.writeFileSync(path.join(__dirname, 'ops.json'), JSON.stringify(ops));
console.log(ops.length, 'ops', JSON.stringify(ops).length, 'chars');
