import { workflow, node, trigger, expr } from '@n8n/workflow-sdk';
const PG = { postgres: { id: 'tHjIlzrQVlVvPUO3', name: 'Life OS Postgres (lifeos_n8n)' } };
const q = (name, query, params) => node({ type: 'n8n-nodes-base.postgres', version: 2.6, config: { name, executeOnce: true, alwaysOutputData: true, onError: 'continueRegularOutput',
  parameters: { operation: 'executeQuery', query, options: params ? { queryReplacement: params } : {} }, credentials: PG } });
const manual = trigger({ type: 'n8n-nodes-base.manualTrigger', version: 1, config: { name: 'Run tests' } });
const dates = node({ type: 'n8n-nodes-base.code', version: 2, config: { name: 'Dates', parameters: { jsCode:
  "const f = d => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(d);\nconst now = new Date();\nreturn [{ json: { today: f(now), yesterday: f(new Date(now.getTime() - 86400000)) } }];\n" } } });
const clean0 = q('Clean before', "DELETE FROM review_items WHERE is_test RETURNING id;");
const seed = q('Seed test rows', "INSERT INTO review_items (user_id, review_date, task_id, planned_reason, completed, est_minutes, day_over_capacity, is_test) VALUES ('owner', $1::date, '00000000-0000-4000-8000-0000000000a1', 'briefing_top', false, 60, false, true), ('owner', $1::date, '00000000-0000-4000-8000-0000000000a2', 'scheduled', true, 30, false, true) RETURNING id;", "={{ [$('Dates').first().json.yesterday] }}");
const r1a = q('R1 answer columns', "UPDATE review_items SET answer = 'out_of_time', classification = 'failure', answered_at = now() WHERE is_test AND task_id = '00000000-0000-4000-8000-0000000000a1' RETURNING id, answer, classification;");
const r1b = q('R1 task_id denied', "UPDATE review_items SET task_id = '00000000-0000-4000-8000-0000000000a9' WHERE is_test AND task_id = '00000000-0000-4000-8000-0000000000a1' RETURNING id;");
const r1c = q('R1 bad answer rejected', "UPDATE review_items SET answer = 'tired' WHERE is_test AND task_id = '00000000-0000-4000-8000-0000000000a1' RETURNING id;");
const r2 = q('R2 real rows not deletable', "DO $$ DECLARE rid bigint; BEGIN INSERT INTO review_items (user_id, review_date, task_id, planned_reason, completed, is_test) VALUES ('owner', DATE '2000-01-01', '00000000-0000-4000-8000-0000000000b1', 'due', false, false) RETURNING id INTO rid; DELETE FROM review_items WHERE id = rid; END $$;");
const r2check = q('R2 nothing left behind', "SELECT count(*)::int AS n FROM review_items WHERE review_date = DATE '2000-01-01';");
const r3 = q('R3 duplicate rejected', "INSERT INTO review_items (user_id, review_date, task_id, planned_reason, completed, is_test) VALUES ('owner', $1::date, '00000000-0000-4000-8000-0000000000a1', 'due', false, true) RETURNING id;", "={{ [$('Dates').first().json.yesterday] }}");
const closeIn = node({ type: 'n8n-nodes-base.code', version: 2, config: { name: 'Close input', parameters: { jsCode:
  "return [{ json: { user_id: 'owner', today: $('Dates').first().json.today, is_test: true } }];\n" } } });
const callClose = node({ type: 'n8n-nodes-base.executeWorkflow', version: 1.2, config: { name: 'Call sub_close_review', onError: 'continueRegularOutput',
  parameters: { source: 'database', workflowId: { __rl: true, mode: 'id', value: 'iEcGKYFzic3Z1nAe' }, mode: 'once', options: { waitForSubWorkflow: true } } } });
const after = q('Rows after close', "SELECT count(*)::int AS open FROM review_items WHERE is_test AND closed_at IS NULL;");
const clean = q('Clean after', "DELETE FROM review_items WHERE is_test RETURNING id;");
const summary = node({ type: 'n8n-nodes-base.code', version: 2, config: { name: 'Summary', parameters: { jsCode: `
const one = n => $(n).first().json || {};
const all = n => $(n).all().map(i => i.json || {});
const err = j => !!(j.error || j.message && /denied|violat|only test|duplicate|check/i.test(String(j.message)));
const c = one('Call sub_close_review');
const t = [
  ['seed 2 test rows', all('Seed test rows').filter(r => r.id).length === 2],
  ['R1 answer/classification/answered_at update works', all('R1 answer columns').some(r => r.answer === 'out_of_time')],
  ['R1 task_id update denied', err(one('R1 task_id denied'))],
  ['R1 unknown answer rejected', err(one('R1 bad answer rejected'))],
  ['R2 real row delete refused', err(one('R2 real rows not deletable'))],
  ['R2 nothing left behind', one('R2 nothing left behind').n === 0],
  ['R3 duplicate user/date/task rejected', err(one('R3 duplicate rejected'))],
  ['close: unreadable tasks keep their day open, nothing written', c.open === 2 && c.keptOpen === 2 && c.unreadable === 2 && c.deferWrites === 0 && c.reviewRows === 0 && c.escalations === 0],
  ['close: both rows still open afterwards', one('Rows after close').open === 2],
  ['cleanup', all('Clean after').filter(r => r.id).length === 2],
];
return [{ json: { passed: t.filter(x => x[1]).length, of: t.length, failed: t.filter(x => !x[1]).map(x => x[0]),
  close: { status: c.status, open: c.open, keptOpen: c.keptOpen, unreadable: c.unreadable } } }];
` } } });
export default workflow('zz-6a-tests', 'zz_6a_tests')
  .add(manual).to(dates).to(clean0).to(seed).to(r1a).to(r1b).to(r1c).to(r2).to(r2check).to(r3).to(closeIn).to(callClose).to(after).to(clean).to(summary);
