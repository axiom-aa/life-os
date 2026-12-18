// sub_record_event · Build inserts. One SQL statement per event, run in one transaction.
// Progress Spec §6.1; S3 carry-over: a retried explanation_added is caught by (request_id, kind, explains_event_id).
const inp = $input.first().json;
const KINDS = ['plan_applied','plan_revised','milestone_added','milestone_removed','estimate_revised','completion_changed','banked','banked_corrected','reopened','rebanked','obsolete_adjusted','outcome_observed','display_rescaled','unexplained_change','explanation_added'];
const SOURCES = ['pwa','decomposer','apply_workflow','banking_step','snapshot_detected','manual_test'];
const COLS = ['user_id','kind','source','actor','goal_id','milestone_id','detected_on','field','before','after','reason','note','explains_event_id','plan_id','decision_row_id','request_id','is_test'];
const user = inp.user_id;
if (typeof user !== 'string' || !user.trim()) throw new Error('sub_record_event: user_id is required');
const events = Array.isArray(inp.events) ? inp.events : [];
const items = [], invalid = [];
events.forEach((e, idx) => {
  const errs = [];
  if (!e || typeof e !== 'object' || Array.isArray(e)) { invalid.push({ idx, errors: ['not an object'] }); return; }
  for (const k of Object.keys(e)) if (!COLS.includes(k)) errs.push('unknown field ' + k);
  if (e.user_id !== undefined && e.user_id !== user) errs.push('user_id differs from the call');
  if (!KINDS.includes(e.kind)) errs.push('kind');
  if (!SOURCES.includes(e.source)) errs.push('source');
  if (!['owner', 'system'].includes(e.actor)) errs.push('actor');
  for (const k of ['goal_id', 'milestone_id', 'explains_event_id', 'decision_row_id', 'request_id'])
    if (e[k] != null && !isUuid(e[k])) errs.push(k + ' is not a uuid');
  if (e.reason != null && (typeof e.reason !== 'string' || !e.reason.trim() || e.reason.length > 500)) errs.push('reason must be 1-500 characters');
  if (e.note != null && (typeof e.note !== 'string' || e.note.length > 500)) errs.push('note over 500 characters');
  if (e.detected_on != null && !isDate(e.detected_on)) errs.push('detected_on');
  for (const k of ['before', 'after']) if (e[k] != null && (typeof e[k] !== 'object' || Array.isArray(e[k]))) errs.push(k + ' must be an object');
  if (e.kind !== 'explanation_added' && e.goal_id == null && e.milestone_id == null) errs.push('goal_id or milestone_id required');
  if (errs.length) { invalid.push({ idx, kind: e.kind, errors: errs }); return; }
  const row = {};
  for (const c of COLS) row[c] = e[c] === undefined ? null : e[c];
  row.user_id = user; row.is_test = e.is_test === true;
  const json = JSON.stringify(row);
  // Plain SQL string literal: quotes doubled, and every '$' sent as the JSON escape \u0024 so the
  // statement contains no '$' at all (n8n's Postgres node formats queries with pg-promise).
  const lit = "'" + json.replace(/\$/g, '\\u0024').replace(/'/g, "''") + "'";
  const ins = COLS.join(', ');
  const sql =
`WITH x AS (SELECT * FROM jsonb_populate_record(NULL::planning_events, ${lit}::jsonb)),
ins AS (
  INSERT INTO planning_events (${ins})
  SELECT ${COLS.map(c => c === 'is_test' ? 'coalesce(x.is_test, false)' : 'x.' + c).join(', ')} FROM x
  WHERE NOT (x.kind = 'explanation_added' AND x.request_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM planning_events e WHERE e.request_id = x.request_id AND e.kind = x.kind AND e.explains_event_id = x.explains_event_id))
  ON CONFLICT DO NOTHING
  RETURNING event_id)
SELECT ${idx} AS idx, (SELECT event_id::text FROM ins) AS new_id,
  (SELECT e.event_id::text FROM planning_events e, x WHERE x.request_id IS NOT NULL AND e.request_id = x.request_id AND e.kind = x.kind
     AND CASE WHEN x.kind = 'explanation_added' THEN e.explains_event_id = x.explains_event_id
              ELSE coalesce(e.milestone_id, e.goal_id) = coalesce(x.milestone_id, x.goal_id) END LIMIT 1) AS existing_id;`;
  items.push({ json: { idx, sql, skip: false } });
});
const meta = { total: events.length, sent: items.length, invalid };
if (!items.length) return [{ json: { skip: true, ...meta } }];
return items.map(i => ({ json: { ...i.json, ...meta } }));
