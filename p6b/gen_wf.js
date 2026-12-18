// Writes wf.js: Workflow SDK code for 07_weekly_review with the built Code nodes inlined. Run after build_slim.js.
const fs = require('fs'), path = require('path');
const N = f => JSON.stringify(fs.readFileSync(path.join(__dirname, 'nodes', f), 'utf8'));
const PG = "{ postgres: { id: 'tHjIlzrQVlVvPUO3', name: 'Life OS Postgres (lifeos_n8n)' } }";
const NOTION = "{ httpHeaderAuth: { id: '4eQKZQZjNTzS8iA1', name: 'Notion bearer (HTTP)' } }";
const ANTHROPIC = "{ anthropicApi: { id: 'h2wgcM7ttoTEVC4o', name: 'Anthropic account' } }";
const TEST_OPTIONS = `// Node: Test options — Code. Manual runs only. Edit, then run "Manual test".
// asOf: 'YYYY-MM-DD' reviews the week containing that day (null = this week; never writes).
// allowWrites: true lets this manual run store the review and write the Notion row like the Sunday run.
// callModel: false skips the AI call (the review in code; free).
return [{ json: { asOf: null, allowWrites: false, callModel: true } }];
`;
const code = (name, src) => `node({ type: 'n8n-nodes-base.code', version: 2, config: { name: '${name}', parameters: { jsCode: ${src} } } })`;
const ifExpr = (name, js) => `ifElse({ version: 2.2, config: { name: '${name}', parameters: { conditions: {
  options: { caseSensitive: true, leftValue: '', typeValidation: 'strict' },
  conditions: [{ leftValue: expr(${JSON.stringify('{{ ' + js + ' }}')}), operator: { type: 'boolean', operation: 'true', singleValue: true } }], combinator: 'and' } } } })`;
const callModel = name => `node({ type: 'n8n-nodes-base.httpRequest', version: 4.2, config: { name: '${name}', onError: 'continueRegularOutput',
  parameters: { method: 'POST', url: 'https://api.anthropic.com/v1/messages', authentication: 'predefinedCredentialType', nodeCredentialType: 'anthropicApi',
    sendHeaders: true, headerParameters: { parameters: [{ name: 'anthropic-version', value: '2023-06-01' }] },
    sendBody: true, specifyBody: 'json', jsonBody: expr('{{ JSON.stringify($json.request) }}'), options: { timeout: 300000 } },
  credentials: ${ANTHROPIC} } })`;
const pg = (name, query, params, extra = "executeOnce: true, alwaysOutputData: true, onError: 'stopWorkflow',") => `node({ type: 'n8n-nodes-base.postgres', version: 2.6, config: { name: '${name}', ${extra}
  parameters: { operation: 'executeQuery', query: ${JSON.stringify(query)}, options: { queryReplacement: ${JSON.stringify(params)} } },
  credentials: ${PG} } })`;
const READ_WEEK = `SELECT
  coalesce((SELECT json_agg(json_build_object('date', review_date::text, 'task_id', task_id::text, 'completed', completed, 'answer', answer,
      'classification', classification, 'closed', closed_at IS NOT NULL, 'planned_reason', planned_reason, 'day_over_capacity', day_over_capacity) ORDER BY review_date, id)
    FROM review_items WHERE user_id = $1 AND NOT is_test AND review_date BETWEEN $2::date AND $3::date), '[]'::json) AS items,
  coalesce((SELECT json_agg(x) FROM (SELECT DISTINCT ON (goal_id) goal_id::text AS goal_id, snapshot_date::text AS d, notion_values
    FROM progress_snapshots WHERE user_id = $1 AND NOT is_test AND snapshot_date < $2::date AND snapshot_date >= $2::date - 7
    ORDER BY goal_id, snapshot_date DESC) x), '[]'::json) AS before,
  coalesce((SELECT json_agg(x ORDER BY x.week_start DESC) FROM (SELECT week_start::text AS week_start, facts->'atRisk' AS at_risk
    FROM weekly_reviews WHERE user_id = $1 AND NOT is_test AND week_start < $2::date ORDER BY week_start DESC LIMIT 4) x), '[]'::json) AS previous,
  (SELECT min(review_date)::text FROM review_items WHERE user_id = $1 AND NOT is_test) AS first_review_date,
  (SELECT row_to_json(w) FROM (SELECT id, notion_page_id::text AS notion_page_id, replaced_count FROM weekly_reviews
    WHERE user_id = $1 AND week_start = $2::date AND NOT is_test) w) AS existing;`;
const STORE = `INSERT INTO weekly_reviews (user_id, week_start, week_end, run_kind, source, model, prompt_version, review, facts)
VALUES ($1, $2::date, $3::date, $4, $5, NULLIF($6, ''), $7, $8::jsonb, $9::jsonb)
ON CONFLICT (user_id, week_start) DO UPDATE SET generated_at = now(), run_kind = EXCLUDED.run_kind, source = EXCLUDED.source, model = EXCLUDED.model,
  prompt_version = EXCLUDED.prompt_version, review = EXCLUDED.review, facts = EXCLUDED.facts, replaced_count = weekly_reviews.replaced_count + 1
WHERE NOT weekly_reviews.is_test
RETURNING id, notion_page_id::text AS notion_page_id, replaced_count;`;
const SAVE_ID = `UPDATE weekly_reviews SET notion_page_id = $2::uuid WHERE id = $1 AND $2::uuid <> '00000000-0000-0000-0000-000000000000'::uuid RETURNING id;`;

const wf = `import { workflow, node, trigger, ifElse, expr } from '@n8n/workflow-sdk';

const sunday = trigger({ type: 'n8n-nodes-base.scheduleTrigger', version: 1.2, config: { name: 'Sunday 19:00',
  parameters: { rule: { interval: [{ field: 'cronExpression', expression: '0 19 * * 0' }] } } } });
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
const readWeek = ${pg('Read week', READ_WEEK, "={{ [$('Context').first().json.user_id, $('Context').first().json.weekStart, $('Context').first().json.weekEnd] }}")};
const buildFacts = ${code('Build facts', N('03_build_facts.js'))};
const needModel = ${ifExpr('Call model?', '$json.callModel === true')};
const callCos = ${callModel('Call Chief of Staff')};
const validate = ${code('Validate', N('04_validate.js'))};
const retry = ${ifExpr('Retry?', '$json.retry === true')};
const callCosRetry = ${callModel('Call Chief of Staff (retry)')};
const validateRetry = ${code('Validate (retry)', N('04_validate.js'))};
const assemble = ${code('Assemble review', N('05_assemble.js'))};
const writesQ = ${ifExpr('Writes?', '$json.writes_on === true')};
const store = ${pg('Store review', STORE, '={{ $json.params }}')};
const writeRow = node({ type: 'n8n-nodes-base.httpRequest', version: 4.2, config: { name: 'Write Reviews row', onError: 'continueRegularOutput', retryOnFail: false,
  parameters: { method: expr("{{ $('Assemble review').first().json.notion.method }}"), url: expr("{{ $('Assemble review').first().json.notion.url }}"),
    authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth',
    sendHeaders: true, headerParameters: { parameters: [{ name: 'Notion-Version', value: '2026-03-11' }] },
    sendBody: true, specifyBody: 'json', jsonBody: expr("{{ JSON.stringify($('Assemble review').first().json.notion.body) }}"),
    options: { timeout: 60000 } },
  credentials: ${NOTION} } });
const saveId = ${pg('Save page id', SAVE_ID, "={{ [$('Store review').first().json.id, $json.object === 'page' ? $json.id : '00000000-0000-0000-0000-000000000000'] }}", "executeOnce: true, alwaysOutputData: true, onError: 'continueRegularOutput',")};
const result = ${code('Result', N('06_result.js'))};
const pingQ = ${ifExpr('Ping?', "$('Context').first().json.run_kind === 'scheduled'")};
// Austin pastes the healthchecks ping URL for "lifeos 07_weekly_review" in place of PASTE_PING_URL_HERE (never in chat).
const ping = node({ type: 'n8n-nodes-base.httpRequest', version: 4.2, config: { name: 'Ping healthchecks', onError: 'continueRegularOutput', retryOnFail: true, maxTries: 3, waitBetweenTries: 2000,
  parameters: { method: 'GET', url: '=PASTE_PING_URL_HERE{{ $json.suffix }}', options: { timeout: 10000 } } } });
const failedQ = ${ifExpr('Failed?', "$('Result').first().json.failed === true")};
const stop = node({ type: 'n8n-nodes-base.stopAndError', version: 1, config: { name: 'Stop and Error', parameters: { errorMessage: expr("{{ $('Result').first().json.message }}") } } });
const done = node({ type: 'n8n-nodes-base.noOp', version: 1, config: { name: 'Done' } });

export default workflow('07-weekly-review', '07_weekly_review')
  .add(sunday).to(context)
  .add(manual).to(testOptions).to(context)
  .add(context).to(buildReads).to(queryNotion).to(readWeek).to(buildFacts).to(needModel
    .onTrue(callCos.to(validate))
    .onFalse(validate))
  .add(validate).to(retry
    .onTrue(callCosRetry.to(validateRetry.to(assemble)))
    .onFalse(assemble))
  .add(assemble).to(writesQ
    .onTrue(store.to(writeRow).to(saveId).to(result))
    .onFalse(result))
  .add(result).to(pingQ
    .onTrue(ping.to(failedQ.onTrue(stop).onFalse(done)))
    .onFalse(failedQ));
`;
fs.writeFileSync(path.join(__dirname, 'wf.js'), wf);
console.log('wf.js', wf.length, 'chars');
