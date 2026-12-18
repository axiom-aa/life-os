// n8n Code node "Decide" (sub_reconcile_item). Runs inside n8n: $input, $(), $now and $runIndex are n8n globals.
// Decide. sub_reconcile_item, Gate 3C; sourceIds added after Gate 3D.
// Shapes the candidate records, then either decides locally (no candidates: create)
// or builds the Reconciler request. Runs after "Query candidates" or straight from
// "Needs query?" (false), so it reads the plan from the Plan node, not from its input.

const P = $('Plan').first().json;
const r = $input.first().json;
const { item, plan, context: ctx } = P;

const areaNameById = Object.fromEntries(Object.entries(ctx.areaIdByName).map(([n, id]) => [id, n]));
const titleOf = (page) => {
  for (const v of Object.values(page.properties ?? {})) {
    if (v.type === 'title') return (v.title ?? []).map(t => t.plain_text ?? '').join('');
  }
  return '';
};
const relIds = (page, name) => (page.properties?.[name]?.relation ?? []).map(x => x.id);
const statusOf = (page) => page.properties?.Status?.select?.name ?? page.properties?.Status?.status?.name ?? null;

const fromQuery = r.object === 'list';
const candidates = fromQuery
  ? (Array.isArray(r.results) ? r.results : [])
      .map(pg => ({
        id: pg.id,
        title: titleOf(pg),
        status: statusOf(pg),
        areas: relIds(pg, plan.db === 'inbox' ? 'Suggested Area' : 'Area').map(id => areaNameById[id] ?? 'other'),
        mention_count: pg.properties?.['Mention Count']?.number ?? null,
        sourceIds: relIds(pg, 'Source Conversation'),  // which conversations already mentioned it
        url: pg.url ?? null,
      }))
      .filter(c => c.title.trim() !== '')
  : [];

const base = { ...P, candidates };

if (plan.route !== 'match') {
  return [{ json: { ...base, needsModel: false, decision: null, decisionSource: null } }];
}
if (candidates.length === 0) {
  return [{ json: { ...base, needsModel: false, decisionSource: 'code',
    decision: { action: 'CREATE', target_id: '', supersedes_id: '', similarity: 0, fields_to_update: [],
      reasoning: 'No candidate records found' } } }];
}

// ---------- Reconciler request ----------
const str = { type: 'string' };
const obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const schema = obj({
  action: { type: 'string', enum: ['CREATE', 'UPDATE', 'MERGE', 'ARCHIVE', 'REVIEW', 'CONFLICT'] },
  target_id: str,
  supersedes_id: str,
  similarity: { type: 'number' },
  fields_to_update: { type: 'array', items: obj({ field: str, value: str }) },
  reasoning: str,
});

const SYSTEM = `You are the Life OS Reconciliation Agent.

You receive ONE newly extracted item and a list of candidate existing records from the same database. Decide what should happen to the item. Your output is constrained to a JSON schema.

ACTIONS
  CREATE    No existing record represents this. Make a new one.
  UPDATE    An existing record represents this; some fields may need to change.
  MERGE     An existing record already covers this; fold the detail in, no new record.
  ARCHIVE   This item retracts or completes an existing record.
  REVIEW    Genuinely ambiguous. Send to the human.
  CONFLICT  This contradicts an existing record or commitment.

SIMILARITY is 0 to 1: how likely the item and target_id are the SAME entity.
  above 0.90   Same entity: UPDATE, MERGE or ARCHIVE
  0.70–0.90    Ambiguous: REVIEW (never CREATE in this band)
  below 0.70   Different: CREATE
When you CREATE, report the similarity of the closest candidate.

RULES
1. Prefer updating over creating. Duplicates are the primary failure mode of this system.
2. Two records are the SAME entity if they describe the same underlying outcome, even with different wording. "PhD Paper on Blockchain Governance" and "Paper 1 — Governance" are the same project.
3. target_id is the id of exactly one candidate, copied exactly, or "" when you CREATE with no relevant candidate.
4. fields_to_update lists only changes the item actually states, as field and value pairs, for example {"field": "status", "value": "Completed"} or {"field": "due", "value": "2026-11-20"}. Never invent values. Use [] when nothing changes.
5. If the item replaces or reverses an existing record, for example a new decision that reverses an old one, put that record's id in supersedes_id. Otherwise "".
6. If the item contradicts a candidate decision or commitment, return CONFLICT with that candidate as target_id, and describe both sides in reasoning. Do not choose between them.
7. A candidate in a different Area can still be the same entity. If you match across Areas, say so in reasoning.
8. reasoning is one or two sentences.

You do not decide authority, approval or whether anything is applied. Code does that.`;

const newItem = {
  ladder: item.ladder, title: item.title, detail: item.detail, why: item.why, area: item.area,
  evidence: item.evidence, due: item.due, metric_name: item.metric_name,
  metric_baseline: item.metric_baseline, metric_target: item.metric_target, metric_unit: item.metric_unit,
  supersedes: item.supersedes, proposed_action: item.proposed_action, parent: item.parent_title ?? null,
};
const userMessage = `NEW ITEM\n${JSON.stringify(newItem, null, 2)}\n\nCANDIDATES (same database)\n${JSON.stringify(
  candidates.map(c => ({ id: c.id, title: c.title, status: c.status, areas: c.areas })), null, 2)}`;

const requestBody = {
  model: ctx.model?.reconciler ?? 'claude-sonnet-5-5',
  max_tokens: 4000,
  system: SYSTEM,
  messages: [{ role: 'user', content: userMessage }],
  output_config: { effort: 'medium', format: { type: 'json_schema', schema } },
};

return [{ json: { ...base, needsModel: true, decisionSource: 'model', decision: null, requestBody } }];
