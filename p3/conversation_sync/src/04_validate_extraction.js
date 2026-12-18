// n8n Code node "Validate extraction" (01_conversation_sync). Runs inside n8n: $input, $(), $now and $runIndex are n8n globals.
// Validate extraction. Gate 3A; conflict checks and assistant-suggestion hold-back added after Gate 3D.
// Nothing unvalidated goes past this node.
//  - An idea, aspiration, goal, decision, commitment, project, milestone, task or reward
//    whose speaker is the assistant is a suggestion, not something the user said. It is
//    held back (extraction.assistant_suggestions), never reconciled, and listed on the
//    conversation page so nothing is silently lost. Facts from the assistant (knowledge,
//    events, metrics, people) still pass.
//  - Hard failures return ok:false  → Inbox "Extraction Failed" + Stop and Error
//  - Repairable item problems are repaired, flagged needs_review, and logged in warnings
//  - Unknown values become null. Test them with === null, never !value or ||
//    (0 is a real value for minutes, baselines, targets and confidence)
//  - A flagged conflict must name a real record (a listed goal, project or decision,
//    or an item in this output). Otherwise it is dropped and logged: the extractor may
//    not invent a decision in order to conflict with it.
//  - A duplicate conflict about an item already linked to an existing record is dropped:
//    matching duplicates is the reconciler's job.

const res = $input.first().json;
const ctx = $('Build extractor input').first().json;
const version = $('Build extractor request').first().json.extractorVersion;

const fail = (error) => [{
  json: { ok: false, error, stopReason: res.stop_reason ?? null, usage: res.usage ?? null },
}];

// ---------- 1. Did the call finish? ----------
if (res.stop_reason !== 'end_turn') {
  const why = res.stop_reason === 'max_tokens'
    ? 'output truncated; raise MAX_TOKENS in Build extractor request'
    : 'no usable output';
  return fail(`stop_reason was ${res.stop_reason ?? 'missing'}: ${why}`);
}

// ---------- 2. Parse the text block(s); thinking blocks are ignored ----------
const text = (Array.isArray(res.content) ? res.content : [])
  .filter(b => b.type === 'text')
  .map(b => b.text)
  .join('');
let x;
try {
  x = JSON.parse(text);
} catch (e) {
  return fail(`JSON parse failed: ${e.message}`);
}

// ---------- helpers ----------
const warnings = [];
const isText = (s) => typeof s === 'string' && s.trim() !== '';
const orNull = (s) => (isText(s) ? s.trim() : null);
const isNum = (n) => typeof n === 'number' && Number.isFinite(n);
const textList = (a) => (Array.isArray(a) ? a.filter(isText).map(s => s.trim()) : []);
// Enum casing is not guaranteed by the API: map case-insensitively to the canonical value
const canon = (list) => {
  const m = new Map(list.map(v => [v.toLowerCase(), v]));
  return (v) => (typeof v === 'string' ? (m.get(v.trim().toLowerCase()) ?? null) : null);
};

const LADDER = ['IDEA', 'ASPIRATION', 'GOAL', 'DECISION', 'COMMITMENT', 'PROJECT', 'MILESTONE',
  'TASK', 'KNOWLEDGE', 'PERSON', 'EVENT', 'PREFERENCE', 'CONSTRAINT', 'REFLECTION', 'METRIC', 'REWARD'];
const areaOf = canon(ctx.areaNames);
const ladderOf = canon(LADDER);
const actionOf = canon(['CREATE', 'UPDATE', 'MERGE', 'ARCHIVE', 'REVIEW']);
const energyOf = canon(['deep', 'shallow', 'admin', 'social', 'physical']); // "none" → null
const typeOf = canon(['planning', 'decision', 'exploration', 'troubleshooting', 'learning', 'processing', 'admin']);
const speakerOf = canon(['user', 'assistant']);
const explicitOf = canon(['explicit', 'implied', 'inferred']);
const conflictTypeOf = canon(['capacity', 'deadline', 'priority', 'duplicate', 'contradiction']);
const existingIds = new Set([
  ...ctx.goalIndex.map(g => g.id),
  ...ctx.projectIndex.map(p => p.id),
]);

// ---------- 3. North star and brief ----------
const ns = x.north_star ?? {};
if (!isText(ns.objective)) return fail('North star objective is blank');
if (!isText(x.narrative_brief)) return fail('Narrative brief is blank');

const primaryArea = isText(ns.primary_area) ? areaOf(ns.primary_area) : null;
if (isText(ns.primary_area) && primaryArea === null) {
  return fail(`Unknown primary area: ${ns.primary_area}`);
}
const secondaryAreas = [];
for (const a of textList(ns.secondary_areas)) {
  const c = areaOf(a);
  if (c === null) warnings.push(`north star: unknown secondary area "${a}" dropped`);
  else if (c !== primaryArea && !secondaryAreas.includes(c)) secondaryAreas.push(c);
}

const northStar = {
  objective: ns.objective.trim(),
  why_now: orNull(ns.why_now),
  conversation_type: typeOf(ns.conversation_type),
  primary_area: primaryArea,
  secondary_areas: secondaryAreas,
  state_change: orNull(ns.state_change),
  constraints: textList(ns.constraints),
  non_goals: textList(ns.non_goals),
  open_questions: textList(ns.open_questions),
};

// ---------- 4. Items ----------
const rawItems = Array.isArray(x.items) ? x.items : [];
const nothing = x.nothing_to_extract === true;
if (!nothing && rawItems.length === 0) {
  return fail('No items extracted and nothing_to_extract is false');
}
if (nothing && rawItems.length > 0) {
  warnings.push('nothing_to_extract is true but items were returned; items kept');
}

// First pass: temp ids (parent_ref may point at a later item)
const tempIds = new Set();
for (const [i, it] of rawItems.entries()) {
  const tid = orNull(it.temp_id) ?? `t${i + 1}`;
  if (tempIds.has(tid)) return fail(`item ${i + 1}: duplicate temp_id ${tid}`);
  tempIds.add(tid);
}

// Rungs that are something the USER intends or decided. From the assistant, they are suggestions.
const USER_ONLY = new Set(['IDEA', 'ASPIRATION', 'GOAL', 'DECISION', 'COMMITMENT', 'PROJECT', 'MILESTONE', 'TASK', 'REWARD']);
const suggestions = [];
const heldBack = new Set();

const items = [];
for (const [i, it] of rawItems.entries()) {
  const tag = `item ${i + 1}`;
  let needsReview = false;

  const ladder = ladderOf(it.ladder);
  if (ladder === null) return fail(`${tag}: unknown ladder rung "${it.ladder}"`);

  const title = orNull(it.title);
  if (title === null) return fail(`${tag}: blank title`);

  // Checked before the other item checks, so a malformed suggestion cannot fail the whole sync
  if (speakerOf(it.speaker) === 'assistant' && USER_ONLY.has(ladder)) {
    const tid = orNull(it.temp_id) ?? `t${i + 1}`;
    heldBack.add(tid);
    suggestions.push({ temp_id: tid, ladder, title, detail: orNull(it.detail) });
    warnings.push(`${tag}: assistant suggestion held back, not recorded: ${ladder} "${title}"`);
    continue;
  }

  const area = isText(it.area) ? areaOf(it.area) : null;
  if (isText(it.area) && area === null) return fail(`${tag}: unknown area "${it.area}"`);
  if (area === null) needsReview = true;

  if (!isNum(it.confidence) || it.confidence < 0 || it.confidence > 1) {
    return fail(`${tag}: confidence ${JSON.stringify(it.confidence)} is outside 0–1`);
  }

  const action = actionOf(it.proposed_action);
  if (action === null) return fail(`${tag}: unknown proposed_action "${it.proposed_action}"`);

  let due = orNull(it.due);
  if (due !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(due) || Number.isNaN(Date.parse(due)))) {
    warnings.push(`${tag}: invalid due "${due}" dropped`);
    due = null;
    needsReview = true;
  }

  let parentRef = orNull(it.parent_ref);
  let parentKind = null;
  if (parentRef !== null) {
    if (tempIds.has(parentRef)) parentKind = 'temp';
    else if (existingIds.has(parentRef)) parentKind = 'existing';
    else {
      warnings.push(`${tag}: parent_ref "${parentRef}" matches nothing; cleared`);
      parentRef = null;
      needsReview = true;
    }
  }

  // Numbers: the _known flag decides, never the value. Unknown → null.
  const known = (flag, value, name) => {
    if (flag !== true) return null;
    if (!isNum(value)) {
      warnings.push(`${tag}: ${name} marked known but not a number; set to null`);
      needsReview = true;
      return null;
    }
    return value;
  };
  const estimatedMinutes = known(it.estimated_minutes_known, it.estimated_minutes, 'estimated_minutes');
  if (ladder === 'TASK' && estimatedMinutes !== null && estimatedMinutes > 90) {
    warnings.push(`${tag}: task estimated at ${estimatedMinutes} min (over 90) — oversized`);
  }

  items.push({
    temp_id: orNull(it.temp_id) ?? `t${i + 1}`,
    ladder,
    title,
    detail: orNull(it.detail),
    why: orNull(it.why),
    area,
    parent_ref: parentRef,
    parent_kind: parentKind,
    evidence: orNull(it.evidence),
    speaker: speakerOf(it.speaker),
    explicitness: explicitOf(it.explicitness),
    confidence: it.confidence,
    due,
    estimated_minutes: estimatedMinutes,
    energy: energyOf(it.energy),
    success_criteria: orNull(it.success_criteria),
    blocked_by: textList(it.blocked_by),
    people: textList(it.people),
    metric_name: orNull(it.metric_name),
    metric_baseline: known(it.metric_baseline_known, it.metric_baseline, 'metric_baseline'),
    metric_target: known(it.metric_target_known, it.metric_target, 'metric_target'),
    metric_unit: orNull(it.metric_unit),
    supersedes: orNull(it.supersedes),
    proposed_action: action,
    mark_private: it.mark_private === true,
    needs_review: needsReview,
  });
}

// A child of a held-back suggestion loses that parent (it was never created)
for (const it of items) {
  if (it.parent_kind === 'temp' && heldBack.has(it.parent_ref)) {
    warnings.push(`${it.temp_id}: parent ${it.parent_ref} was an assistant suggestion; parent cleared`);
    it.parent_ref = null;
    it.parent_kind = null;
    it.needs_review = true;
  }
}

// ---------- 5. Conflicts: must name a real record ----------
const titleKey = (s) => s.trim().toLowerCase().replace(/\s+/g, ' ');
const knownTitles = new Set([
  ...ctx.goalIndex.map(g => g.title),
  ...ctx.projectIndex.map(p => p.title),
  ...(Array.isArray(ctx.decisionIndex) ? ctx.decisionIndex.map(d => d.title) : []),
].filter(isText).map(titleKey));
// Items already tied to an existing record: the reconciler handles their duplicates
const linked = new Set(items
  .filter(it => it.parent_kind === 'existing' || it.proposed_action === 'UPDATE' || it.proposed_action === 'MERGE')
  .map(it => it.temp_id));

const conflicts = [];
for (const c of (Array.isArray(x.conflicts_flagged) ? x.conflicts_flagged : [])) {
  if (!isText(c?.description)) continue;
  const desc = c.description.trim();
  const withRef = orNull(c.conflicts_with);
  const type = conflictTypeOf(c.type);
  const involves = textList(c.involves);
  if (withRef === null) {
    warnings.push(`conflict dropped, names no record: ${desc}`);
    continue;
  }
  if (heldBack.has(withRef) || (involves.length > 0 && involves.every(t => heldBack.has(t)))) {
    warnings.push(`conflict dropped, it is about an assistant suggestion: ${desc}`);
    continue;
  }
  const isTemp = tempIds.has(withRef);
  if (!isTemp && !knownTitles.has(titleKey(withRef))) {
    warnings.push(`conflict dropped, "${withRef}" is not a listed goal, project or decision: ${desc}`);
    continue;
  }
  if (type === 'duplicate' && (involves.some(t => linked.has(t)) || (isTemp && linked.has(withRef)))) {
    warnings.push(`duplicate conflict dropped, item already linked to an existing record: ${desc}`);
    continue;
  }
  conflicts.push({ type, conflicts_with: withRef, description: desc, involves, severity: orNull(c.severity) });
}

const questions = (Array.isArray(x.requires_confirmation) ? x.requires_confirmation : [])
  .filter(q => isText(q?.question))
  .map(q => ({ temp_id: orNull(q.temp_id), question: q.question.trim() }))
  .filter(q => {
    if (q.temp_id !== null && heldBack.has(q.temp_id)) {
      warnings.push(`question dropped, it is about an assistant suggestion: ${q.question}`);
      return false;
    }
    return true;
  });

const byLadder = {};
for (const it of items) byLadder[it.ladder] = (byLadder[it.ladder] ?? 0) + 1;

return [{
  json: {
    ok: true,
    extractorVersion: version,
    warnings,
    usage: res.usage ?? null,
    counts: { items: items.length, byLadder, conflicts: conflicts.length, questions: questions.length, heldBack: suggestions.length },
    extraction: {
      north_star: northStar,
      narrative_brief: x.narrative_brief.trim(),
      items,
      conflicts_flagged: conflicts,
      requires_confirmation: questions,
      assistant_suggestions: suggestions,
      nothing_to_extract: nothing,
    },
  },
}];
