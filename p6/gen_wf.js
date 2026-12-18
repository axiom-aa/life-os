// Writes wf_review.js and wf_close.js: Workflow SDK code for 06_end_of_day_review and sub_close_review, Code nodes inlined.
// Run after build.sh: node gen_wf.js
const fs = require('fs'), path = require('path');
const N = f => JSON.stringify(fs.readFileSync(path.join(__dirname, 'nodes', f), 'utf8'));
const PG = "{ postgres: { id: 'tHjIlzrQVlVvPUO3', name: 'Life OS Postgres (lifeos_n8n)' } }";
const NOTION = "{ httpHeaderAuth: { id: '4eQKZQZjNTzS8iA1', name: 'Notion bearer (HTTP)' } }";
const SENDER = 'vS1j0eLUwx0QVS1W';
const code = (name, src) => `node({ type: 'n8n-nodes-base.code', version: 2, config: { name: '${name}', parameters: { jsCode: ${src} } } })`;
const ifExpr = (name, js) => `ifElse({ version: 2.2, config: { name: '${name}', parameters: { conditions: {
  options: { caseSensitive: true, leftValue: '', typeValidation: 'strict' },
  conditions: [{ leftValue: expr(${JSON.stringify('{{ ' + js + ' }}')}), operator: { type: 'boolean', operation: 'true', singleValue: true } }], combinator: 'and' } } } })`;
const notion = (name, method, urlExpr, bodyExpr, extra = '') => `node({ type: 'n8n-nodes-base.httpRequest', version: 4.2, config: { name: '${name}', ${extra}
  parameters: { method: '${method}', url: expr(${JSON.stringify(urlExpr)}),
    authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth',
    sendHeaders: true, headerParameters: { parameters: [{ name: 'Notion-Version', value: '2026-03-11' }] },
    ${bodyExpr ? `sendBody: true, specifyBody: 'json', jsonBody: expr(${JSON.stringify(bodyExpr)}),` : ''}
    options: { batching: { batch: { batchSize: 1, batchInterval: 400 } }, timeout: 60000${extra.includes('fullResponse') ? '' : ''} } },
  credentials: ${NOTION} } })`;
const pg = (name, query, params, extra = "executeOnce: true, alwaysOutputData: true, onError: 'stopWorkflow',") => `node({ type: 'n8n-nodes-base.postgres', version: 2.6, config: { name: '${name}', ${extra}
  parameters: { operation: 'executeQuery', query: ${JSON.stringify(query)}, options: { queryReplacement: ${JSON.stringify(params)} } },
  credentials: ${PG} } })`;

// ---------------- 06_end_of_day_review ----------------
const TEST_OPTIONS = `// Node: Test options — Code. Manual runs only. Edit, then run "Manual test".
// asOf: 'YYYY-MM-DD' reviews as if it were that day (null = today; never writes).
// allowWrites: true lets this manual run store review_items and send the push like the 20:30 run.
return [{ json: { asOf: null, allowWrites: false } }];
`;
const STORE = `INSERT INTO review_items (user_id, review_date, task_id, planned_reason, completed, est_minutes, actual_minutes, day_over_capacity, is_test)
SELECT $1, $2::date, x.task_id, x.planned_reason, x.completed, x.est_minutes, x.actual_minutes, x.day_over_capacity, false
FROM jsonb_to_recordset($3::jsonb) AS x(task_id uuid, planned_reason text, completed boolean, est_minutes int, actual_minutes int, day_over_capacity boolean)
ON CONFLICT (user_id, review_date, task_id) DO UPDATE SET completed = EXCLUDED.completed, est_minutes = EXCLUDED.est_minutes,
  actual_minutes = EXCLUDED.actual_minutes
WHERE review_items.closed_at IS NULL
RETURNING task_id;`;
const review = `import { workflow, node, trigger, ifElse, expr } from '@n8n/workflow-sdk';

const evening = trigger({ type: 'n8n-nodes-base.scheduleTrigger', version: 1.2, config: { name: '20:30 daily',
  parameters: { rule: { interval: [{ field: 'cronExpression', expression: '30 20 * * *' }] } } } });
const manual = trigger({ type: 'n8n-nodes-base.manualTrigger', version: 1, config: { name: 'Manual test' } });
const testOptions = ${code('Test options', JSON.stringify(TEST_OPTIONS))};
const context = ${code('Context', N('review/01_context.js'))};
const queryTasks = node({ type: 'n8n-nodes-base.httpRequest', version: 4.2, config: { name: 'Query tasks',
  retryOnFail: true, maxTries: 3, waitBetweenTries: 5000, onError: 'stopWorkflow',
  parameters: { method: 'POST', url: expr('https://api.notion.com/v1/data_sources/{{ $json.tasksDs }}/query'),
    authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth',
    sendHeaders: true, headerParameters: { parameters: [{ name: 'Notion-Version', value: '2026-03-11' }] },
    sendBody: true, specifyBody: 'json', jsonBody: expr('{{ JSON.stringify($json.query) }}'),
    options: { timeout: 60000,
      pagination: { pagination: { paginationMode: 'updateAParameterInEachRequest',
        parameters: { parameters: [{ type: 'body', name: 'start_cursor', value: '={{ $response.body.next_cursor }}' }] },
        paginationCompleteWhen: 'other', completeExpression: '={{ $response.body.has_more !== true }}',
        limitPagesFetched: true, maxRequests: 10, requestInterval: 350 } } } },
  credentials: ${NOTION} } });
const readBriefing = ${pg('Read briefing', 'SELECT (SELECT briefing FROM briefings WHERE user_id = $1 AND briefing_date = $2::date AND NOT is_test) AS briefing, EXISTS (SELECT 1 FROM weekly_reviews WHERE user_id = $1 AND week_end = $2::date AND NOT is_test) AS weekly_ready;',
  "={{ [$('Context').first().json.user_id, $('Context').first().json.today] }}")};
const buildItems = ${code('Build items', N('review/02_build_items.js'))};
const storeQ = ${ifExpr('Store?', '$json.writes_on === true && $json.items.length > 0')};
const store = ${pg('Store items', STORE, '={{ [$json.user_id, $json.review_date, $json.items_json] }}')};
const sendQ = ${ifExpr('Send?', "$('Build items').first().json.writes_on === true && $('Build items').first().json.send === true")};
const message = ${code('Message', N('review/04_message.js'))};
const sendReview = node({ type: 'n8n-nodes-base.executeWorkflow', version: 1.2, config: { name: 'Send review', onError: 'continueRegularOutput',
  parameters: { source: 'database', workflowId: { __rl: true, mode: 'id', value: '${SENDER}' }, mode: 'once', options: { waitForSubWorkflow: true } } } });
const result = ${code('Result', N('review/03_result.js'))};
const pingQ = ${ifExpr('Ping?', "$('Context').first().json.run_kind === 'scheduled'")};
// Austin pastes the healthchecks ping URL for "lifeos 06_end_of_day_review" in place of PASTE_PING_URL_HERE (never in chat).
const ping = node({ type: 'n8n-nodes-base.httpRequest', version: 4.2, config: { name: 'Ping healthchecks', onError: 'continueRegularOutput', retryOnFail: true, maxTries: 3, waitBetweenTries: 2000,
  parameters: { method: 'GET', url: '=PASTE_PING_URL_HERE{{ $json.suffix }}', options: { timeout: 10000 } } } });
const failedQ = ${ifExpr('Failed?', "$('Result').first().json.failed === true")};
const stop = node({ type: 'n8n-nodes-base.stopAndError', version: 1, config: { name: 'Stop and Error', parameters: { errorMessage: expr("{{ $('Result').first().json.message }}") } } });
const done = node({ type: 'n8n-nodes-base.noOp', version: 1, config: { name: 'Done' } });

export default workflow('06-end-of-day-review', '06_end_of_day_review')
  .add(evening).to(context)
  .add(manual).to(testOptions).to(context)
  .add(context).to(queryTasks).to(readBriefing).to(buildItems).to(storeQ
    .onTrue(store.to(sendQ
      .onTrue(message.to(sendReview).to(result))
      .onFalse(result)))
    .onFalse(sendQ))
  .add(result).to(pingQ
    .onTrue(ping.to(failedQ.onTrue(stop).onFalse(done)))
    .onFalse(failedQ));
`;

// ---------------- sub_close_review ----------------
const READ_OPEN = `SELECT id, review_date, task_id, completed, answer, day_over_capacity, defer_counted FROM review_items
WHERE user_id = $1 AND is_test = $3::boolean AND closed_at IS NULL AND review_date < $2::date AND review_date >= $2::date - 7
ORDER BY review_date, id;`;
const CLOSE = `UPDATE review_items r SET completed = x.completed, classification = x.classification,
  defer_counted = r.defer_counted OR x.defer_counted, closed_at = now()
FROM jsonb_to_recordset($1::jsonb) AS x(id bigint, completed boolean, classification text, defer_counted boolean)
WHERE r.id = x.id AND r.closed_at IS NULL RETURNING r.id;`;
const close = `import { workflow, node, trigger, ifElse, expr } from '@n8n/workflow-sdk';

const inT = trigger({ type: 'n8n-nodes-base.executeWorkflowTrigger', version: 1.1, config: { name: 'In', parameters: { inputSource: 'passthrough' } } });
const prepare = ${code('Prepare', N('close/01_prepare.js'))};
const readOpen = ${pg('Read open', READ_OPEN, "={{ [$json.user_id, $json.today, $json.is_test] }}")};
const anyQ = ${ifExpr('Anything open?', "$('Read open').all().some(i => i.json && i.json.id)")};
const buildReads = ${code('Build reads', N('close/02_build_reads.js'))};
const getPages = ${notion('Get pages', 'GET', '{{ $json.url }}', null, "onError: 'continueRegularOutput', retryOnFail: true, maxTries: 3, waitBetweenTries: 3000,")};
const plan = ${code('Plan close', N('close/03_plan_close.js'))};
const writeQ = ${ifExpr('Defer writes?', '$json.skip !== true')};
const writeDefer = ${notion('Write Defer Count', 'PATCH', '{{ $json.url }}', '{{ JSON.stringify($json.body) }}', "onError: 'continueRegularOutput',")};
const readBack = ${notion('Read back', 'GET', "https://api.notion.com/v1/pages/{{ $('Plan close').item.json.task_id }}", null, "onError: 'continueRegularOutput',")};
const finish = ${code('Finish close', N('close/04_finish_close.js'))};
const closeQ = ${ifExpr('Close?', '$json.updates.length > 0')};
const closeItems = ${pg('Close items', CLOSE, '={{ [$json.updates_json] }}')};
const rowsQ = ${ifExpr('Reviews rows?', "$('Finish close').first().json.reviewRows.length > 0")};
const splitRows = ${code('Split rows', JSON.stringify("return $('Finish close').first().json.reviewRows.map(r => ({ json: r }));\n"))};
const createRows = ${notion('Create Reviews rows', 'POST', 'https://api.notion.com/v1/pages', '{{ JSON.stringify($json.body) }}', "onError: 'continueRegularOutput',")};
const escQ = ${ifExpr('Escalate?', "$('Finish close').first().json.escalations.length > 0")};
const splitEsc = ${code('Split escalations', JSON.stringify("return $('Finish close').first().json.escalations.map(r => ({ json: r }));\n"))};
const createEsc = ${notion('Create escalations', 'POST', 'https://api.notion.com/v1/pages', '{{ JSON.stringify($json.body) }}', "onError: 'continueRegularOutput',")};
const out = ${code('Out', N('close/05_out.js'))};

export default workflow('sub-close-review', 'sub_close_review')
  .add(inT).to(prepare).to(readOpen).to(anyQ
    .onTrue(buildReads.to(getPages).to(plan).to(writeQ
      .onTrue(writeDefer.to(readBack).to(finish))
      .onFalse(finish)))
    .onFalse(out))
  .add(finish).to(closeQ
    .onTrue(closeItems.to(rowsQ
      .onTrue(splitRows.to(createRows).to(escQ
        .onTrue(splitEsc.to(createEsc).to(out))
        .onFalse(out)))
      .onFalse(escQ)))
    .onFalse(rowsQ));
`;
fs.writeFileSync(path.join(__dirname, 'wf_review.js'), review);
fs.writeFileSync(path.join(__dirname, 'wf_close.js'), close);
console.log('wf_review.js', review.length, 'wf_close.js', close.length);
