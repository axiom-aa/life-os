// Writes wf.js: the n8n Workflow SDK code for 05_daily_briefing, with the built Code nodes inlined.
// Run after build.sh: node gen_wf.js
const fs = require('fs');
const path = require('path');
const N = f => JSON.stringify(fs.readFileSync(path.join(__dirname, 'nodes', f), 'utf8'));
const TEST_OPTIONS = `// Node: Test options — Code. Manual runs only. Edit, then run "Manual test".
// asOf: 'YYYY-MM-DD' plans as if it were that day (null = today). pageSize: Notion page size (100; 5 tests pagination).
// allowWrites: true lets this manual run store the briefing and set Scheduled For like the 06:30 run
// (only once writes are switched on in Context, and never with asOf set).
return [{ json: { asOf: null, pageSize: 100, allowWrites: false } }];
`;
const PG = "{ postgres: { id: 'tHjIlzrQVlVvPUO3', name: 'Life OS Postgres (lifeos_n8n)' } }";
const NOTION = "{ httpHeaderAuth: { id: '4eQKZQZjNTzS8iA1', name: 'Notion bearer (HTTP)' } }";
const ANTHROPIC = "{ anthropicApi: { id: 'h2wgcM7ttoTEVC4o', name: 'Anthropic account' } }";
const callModel = name => `node({ type: 'n8n-nodes-base.httpRequest', version: 4.2, config: { name: '${name}', onError: 'continueRegularOutput',
  parameters: { method: 'POST', url: 'https://api.anthropic.com/v1/messages', authentication: 'predefinedCredentialType', nodeCredentialType: 'anthropicApi',
    sendHeaders: true, headerParameters: { parameters: [{ name: 'anthropic-version', value: '2023-06-01' }] },
    sendBody: true, specifyBody: 'json', jsonBody: expr('{{ JSON.stringify($json.request) }}'), options: { timeout: 300000 } },
  credentials: ${ANTHROPIC} } })`;
const code = (name, src) => `node({ type: 'n8n-nodes-base.code', version: 2, config: { name: '${name}', parameters: { jsCode: ${src} } } })`;
const ifExpr = (name, js) => `ifElse({ version: 2.2, config: { name: '${name}', parameters: { conditions: {
  options: { caseSensitive: true, leftValue: '', typeValidation: 'strict' },
  conditions: [{ leftValue: expr(${JSON.stringify('{{ ' + js + ' }}')}), operator: { type: 'boolean', operation: 'true', singleValue: true } }], combinator: 'and' } } } })`;
const ifTrue = (name, field) => `ifElse({ version: 2.2, config: { name: '${name}', parameters: { conditions: {
  options: { caseSensitive: true, leftValue: '', typeValidation: 'strict' },
  conditions: [{ leftValue: expr('{{ $json.${field} }}'), operator: { type: 'boolean', operation: 'true', singleValue: true } }], combinator: 'and' } } } })`;

const wf = `import { workflow, node, trigger, ifElse, expr } from '@n8n/workflow-sdk';

const daily = trigger({ type: 'n8n-nodes-base.scheduleTrigger', version: 1.2, config: { name: '06:30 daily',
  parameters: { rule: { interval: [{ field: 'cronExpression', expression: '30 6 * * *' }] } } } });
const manual = trigger({ type: 'n8n-nodes-base.manualTrigger', version: 1, config: { name: 'Manual test' } });
const testOptions = ${code('Test options', JSON.stringify(TEST_OPTIONS))};
const context = ${code('Context', N('01_context.js'))};
const buildReads = ${code('Build reads', N('02_build_reads.js'))};
const queryNotion = node({ type: 'n8n-nodes-base.httpRequest', version: 4.2, config: { name: 'Query Notion',
  retryOnFail: true, maxTries: 3, waitBetweenTries: 5000, onError: 'stopWorkflow',
  parameters: { method: 'POST', url: expr('https://api.notion.com/v1/data_sources/{{ $json.ds }}/query'),
    authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth',
    sendHeaders: true, headerParameters: { parameters: [{ name: 'Notion-Version', value: '2026-03-11' }] },
    sendBody: true, specifyBody: 'json', jsonBody: expr('{{ JSON.stringify($json.body) }}'),
    options: { batching: { batch: { batchSize: 1, batchInterval: 400 } }, timeout: 60000,
      pagination: { pagination: { paginationMode: 'updateAParameterInEachRequest',
        parameters: { parameters: [{ type: 'body', name: 'start_cursor', value: '={{ $response.body.next_cursor }}' }] },
        paginationCompleteWhen: 'other', completeExpression: '={{ $response.body.has_more !== true }}',
        limitPagesFetched: true, maxRequests: 20, requestInterval: 350 } } } },
  credentials: ${NOTION} } });
const buildCandidates = ${code('Build candidates', N('03_build_candidates.js'))};
const needModel = ${ifTrue('Call model?', 'callModel')};
const callCos = ${callModel('Call Chief of Staff')};
const validate = ${code('Validate', N('04_validate.js'))};
const retry = ${ifTrue('Retry?', 'retry')};
const callCosRetry = ${callModel('Call Chief of Staff (retry)')};
const validateRetry = ${code('Validate (retry)', N('04_validate.js'))};
const assemble = ${code('Assemble briefing', N('05_assemble.js'))};
// ---- Write path (P5-3): store the briefing row; Scheduled For on the top 3; clear what an earlier run today set and dropped
const writesQ = ${ifTrue('Writes?', 'writes_on')};
const readEarlier = node({ type: 'n8n-nodes-base.postgres', version: 2.6, config: { name: 'Read earlier briefing', executeOnce: true, alwaysOutputData: true, onError: 'stopWorkflow',
  parameters: { operation: 'executeQuery',
    query: 'SELECT scheduled_ids::text[] AS ids, replaced_count FROM briefings WHERE user_id = $1 AND briefing_date = $2::date AND NOT is_test;',
    options: { queryReplacement: '={{ [$json.user_id, $json.briefing_date] }}' } },
  credentials: ${PG} } });
const planWrites = ${code('Plan writes', N('06_plan_writes.js'))};
const nothingToCheck = ${ifExpr('Nothing to check?', '$json.none === true')};
const readTask = node({ type: 'n8n-nodes-base.httpRequest', version: 4.2, config: { name: 'Read task',
  retryOnFail: true, maxTries: 3, waitBetweenTries: 5000, onError: 'stopWorkflow',
  parameters: { method: 'GET', url: expr('https://api.notion.com/v1/pages/{{ $json.task_id }}'),
    authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth',
    sendHeaders: true, headerParameters: { parameters: [{ name: 'Notion-Version', value: '2026-03-11' }] },
    options: { batching: { batch: { batchSize: 1, batchInterval: 400 } }, timeout: 60000 } },
  credentials: ${NOTION} } });
const decideWrites = ${code('Decide writes', N('07_decide_writes.js'))};
const nothingToWrite = ${ifExpr('Nothing to write?', '$json.none === true')};
const writeSched = node({ type: 'n8n-nodes-base.httpRequest', version: 4.2, config: { name: 'Write Scheduled For', onError: 'continueRegularOutput',
  parameters: { method: 'PATCH', url: expr('https://api.notion.com/v1/pages/{{ $json.task_id }}'),
    authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth',
    sendHeaders: true, headerParameters: { parameters: [{ name: 'Notion-Version', value: '2026-03-11' }] },
    sendBody: true, specifyBody: 'json', jsonBody: expr('{{ JSON.stringify($json.body) }}'),
    options: { batching: { batch: { batchSize: 1, batchInterval: 400 } }, timeout: 60000 } },
  credentials: ${NOTION} } });
const readBack = node({ type: 'n8n-nodes-base.httpRequest', version: 4.2, config: { name: 'Read back', onError: 'continueRegularOutput',
  retryOnFail: false,
  parameters: { method: 'GET', url: expr("https://api.notion.com/v1/pages/{{ $('Decide writes').item.json.task_id }}"),
    authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth',
    sendHeaders: true, headerParameters: { parameters: [{ name: 'Notion-Version', value: '2026-03-11' }] },
    options: { batching: { batch: { batchSize: 1, batchInterval: 400 } }, timeout: 60000 } },
  credentials: ${NOTION} } });
const checkWrites = ${code('Check writes', N('08_check_writes.js'))};
const collectWrites = ${code('Collect writes', N('09_collect_writes.js'))};
const store = node({ type: 'n8n-nodes-base.postgres', version: 2.6, config: { name: 'Store briefing', executeOnce: true, alwaysOutputData: true, onError: 'stopWorkflow',
  parameters: { operation: 'executeQuery',
    query: "INSERT INTO briefings (user_id, briefing_date, run_kind, briefing, inputs, model, prompt_version, scheduled_ids) VALUES ($1, $2::date, $3, $4::jsonb, $5::jsonb, NULLIF($6, ''), $7, $8::uuid[]) ON CONFLICT (user_id, briefing_date) DO UPDATE SET generated_at = now(), run_kind = EXCLUDED.run_kind, briefing = EXCLUDED.briefing, inputs = EXCLUDED.inputs, model = EXCLUDED.model, prompt_version = EXCLUDED.prompt_version, scheduled_ids = EXCLUDED.scheduled_ids, replaced_count = briefings.replaced_count + 1 WHERE NOT briefings.is_test RETURNING replaced_count, cardinality(scheduled_ids) AS scheduled;",
    options: { queryReplacement: '={{ $json.params.map(x => x === null ? "" : x) }}' } },
  credentials: ${PG} } });
const result = ${code('Result', N('10_result.js'))};
const pingQ = ${ifTrue('Ping?', 'ping')};
// Austin pastes the healthchecks ping URL for "lifeos 05_daily_briefing" in place of PASTE_PING_URL_HERE (never in chat).
const ping = node({ type: 'n8n-nodes-base.httpRequest', version: 4.2, config: { name: 'Ping healthchecks', onError: 'continueRegularOutput', retryOnFail: true, maxTries: 3, waitBetweenTries: 2000,
  parameters: { method: 'GET', url: '=PASTE_PING_URL_HERE{{ $json.suffix }}', options: { timeout: 10000 } } } });
const failedQ = ${ifExpr('Failed?', "$('Result').first().json.failed === true")};
const stop = node({ type: 'n8n-nodes-base.stopAndError', version: 1, config: { name: 'Stop and Error', parameters: { errorMessage: expr("{{ $('Result').first().json.message }}") } } });
const done = node({ type: 'n8n-nodes-base.noOp', version: 1, config: { name: 'Done' } });

export default workflow('05-daily-briefing', '05_daily_briefing')
  .add(daily).to(context)
  .add(manual).to(testOptions).to(context)
  .add(context).to(buildReads).to(queryNotion).to(buildCandidates).to(needModel
    .onTrue(callCos.to(validate))
    .onFalse(validate))
  .add(validate).to(retry
    .onTrue(callCosRetry.to(validateRetry.to(assemble)))
    .onFalse(assemble))
  .add(assemble).to(writesQ
    .onTrue(readEarlier.to(planWrites).to(nothingToCheck
      .onTrue(collectWrites)
      .onFalse(readTask.to(decideWrites).to(nothingToWrite
        .onTrue(collectWrites)
        .onFalse(writeSched.to(readBack).to(checkWrites).to(collectWrites))))))
    .onFalse(result))
  .add(collectWrites).to(store).to(result)
  .add(result).to(pingQ
    .onTrue(ping.to(failedQ.onTrue(stop).onFalse(done)))
    .onFalse(failedQ));
`;
fs.writeFileSync(path.join(__dirname, 'wf.js'), wf);
console.log('wf.js', wf.length, 'chars');
