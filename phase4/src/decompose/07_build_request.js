// Node: Build decomposer request — Code. Decomposer prompt v2.0 (supersedes Prompt
// Pack §3 for the build): no dates or feasibility from the model (code computes them),
// Outcome Type, reward-worthy flags, decisions cited by id, existing tasks reused,
// _known flags for unknown numbers. Opus 5.5: no temperature, no prefill,
// adaptive thinking always on, effort via output_config.
const ctx = $('Context').first().json;
const S = $('Resolve schema').first().json.S;
const inp = $input.first().json.input;

const PROMPT_VERSION = 'decomposer-2.1';   // 2.1 (P2d): import mode, rule 16
const ENERGY = ['Deep', 'Shallow', 'Admin'];
const CONTEXTS = has(S, 'tasks', 'context') && S.tasks.options.context.length ? S.tasks.options.context : ['@anywhere'];

const SYSTEM = `You are the Life OS Goal Decomposition Agent.

You turn one goal into a sequence of milestones, and the FIRST milestone into concrete tasks, so the path from where the user is now to the goal is visible and measurable. You plan. You do not schedule, motivate, or give advice. Code turns your hour estimates into dates and a feasibility verdict, so you never produce dates.

INPUT: the goal (its Areas, status, and any metric fields already set), its projects, open tasks already recorded under those projects, the Decisions in force that touch it, and capacity facts. In revise mode you also get your previous plan and the user's requested changes. In import mode you also get a plan the user already made in another chat.

HARD RULES
1. Return one JSON object matching the schema. Nothing else.
2. Never invent facts about the user's situation: tools, accounts, people, deadlines, prior work, data. If the plan depends on something not in the input, write it in "assumptions". If the user must answer it before the plan is sound, write it in "questions" (at most 3, each answerable in one line).
3. Decisions in force are binding. Where a decision shapes the plan, cite its id in "decisions_applied" and say how in one sentence, and list the ids on the milestones they shape. Never plan work a decision ruled out. If the goal as stated conflicts with a decision, ask in "questions"; do not choose.
4. 3 to 7 milestones. Fewer than 3 is not a decomposition; more than 7 means you are listing tasks.
5. Every milestone has an OBSERVABLE definition of done that someone else could verify without asking: a thing that exists, runs, is sent, or is measured, with numbers where they apply.
     Bad:  "Literature review progressing"
     Good: "42 sources screened against inclusion criteria, extraction matrix complete, 3,000-word synthesis drafted"
6. estimated_hours is your honest effort estimate for the milestone. weight is its share of total effort: integers, each at least 5, summing to exactly 100, roughly proportional to estimated_hours. Weight by effort, not importance.
7. Sequence milestones 1..n. depends_on lists earlier sequence numbers only.
8. Decompose ONLY milestone 1 into tasks: 3 to 8 tasks, each 15 to 90 minutes, verb-first, with a done-state someone else could check. Together they should cover milestone 1. If they cannot within 8 tasks, milestone 1 is too big: split it. blocked_by lists earlier task sequence numbers only.
9. Never duplicate a recorded task. If an open task in the input already is one of milestone 1's steps, reuse it: reuses_existing_task true and existing_task_id set to its id (copy it exactly). Otherwise reuses_existing_task false and existing_task_id "".
10. next_action_sequence: the single highest-leverage task that is not blocked.
11. outcome_type classifies the goal. Milestone: a one-off state is reached. Creation: an artifact is built and working. Practice: a repeated behaviour is established. Competitive: a result against others or a ranking. Ongoing: something maintained indefinitely. If the goal already has an Outcome Type, return the same one.
12. metric measures distance to the goal. For Milestone and Creation goals with no natural count, return name "" (code then uses weighted milestone progress, 0 to 100 %). Unknown baseline or target: set the matching _known false and the number to 0; 0 never means unknown when _known is true. If the goal already has a metric, return it unchanged.
13. reward_worthy: flag at most 2 milestones whose completion is a real, felt achievement (usually the first working version, or the finish), with a one-line reward_reason. Never flag a milestone just for being large. Never suggest what the reward is. Otherwise false and "".
14. Banned as the substance of a task or definition of done: "research options", "look into", "explore", "think about", "figure out", "work on", "continue", "make progress".
15. In revise mode, apply the user's requested changes exactly unless one breaks a rule above; then keep the rule and say why in "questions".
16. In import mode, translate the imported plan; do not replace it. Keep its order and its checkpoints as milestones, merging or splitting only where a rule above requires it, and say so in "assumptions". Keep its hour estimates unless clearly impossible (then say why in "assumptions"). Leave out work listed as done so far and imported milestones marked done: plan only the remaining work. Use the imported first steps as milestone 1's tasks where they meet rule 8. Never add a milestone the imported plan does not imply without saying so in "assumptions". Gaps the user must settle, including the imported open questions that still matter, go in "questions".`;

const field = (label, v) => `${label}: ${v === null || v === undefined || v === '' ? '(not set)' : v}`;
const g = inp.goal;
const lines = [];
lines.push(`MODE: ${inp.mode}`, `TODAY: ${inp.today}`, '', '=== GOAL ===',
  field('id', g.id), field('title', g.title), field('status', g.status),
  field('primary area', g.primary_area), field('secondary areas', g.secondary_areas.join(', ')),
  field('why', g.why), field('priority', g.priority), field('time horizon', g.time_horizon),
  field('outcome type', g.outcome_type), field('metric', g.metric), field('baseline', g.baseline),
  field('target', g.target), field('unit', g.unit), field('target date', g.target_date));
lines.push('', '=== PROJECTS ===', inp.projects.length
  ? inp.projects.map(p => `- ${p.title} [${p.status}] id=${p.id}`).join('\n') : '(none)');
lines.push('', '=== OPEN TASKS UNDER THESE PROJECTS ===', inp.tasks.length
  ? inp.tasks.map(t => `- ${t.title} [${t.status}] id=${t.id}` + (t.est_minutes != null ? ` est=${t.est_minutes}m` : '') + (t.dod ? ` done-when: ${t.dod}` : '')).join('\n')
  : '(none)');
lines.push('', '=== DECISIONS IN FORCE ===', inp.decisions.length
  ? inp.decisions.map(d => `- id=${d.id} | ${d.title} | ${d.date || 'undated'} | areas: ${d.areas.join(', ') || '-'}` +
      (d.chosen ? `\n  chosen: ${d.chosen}` : '') + (d.reason ? `\n  reason: ${d.reason}` : '') +
      (d.alternatives ? `\n  alternatives considered: ${d.alternatives}` : '')).join('\n')
  : '(none)');
lines.push('', '=== CAPACITY ===',
  inp.capacity.weekly_hours_for_goal === null
    ? 'Weekly hours for this goal are unknown. Estimate effort honestly anyway.'
    : `About ${inp.capacity.weekly_hours_for_goal} focused hours a week are available for this goal (${inp.capacity.basis}). Use this only to judge how big milestone 1 should be; code computes dates.`);
// Import mode reads the imported plan from Context (Build decomposer input passes the same goal facts in every mode)
const im = inp.mode === 'import' ? $('Context').first().json.imported : null;
if (im) {
  lines.push('', `=== PLAN IMPORTED FROM ${im.label} (the user's own plan from another chat) ===`,
    im.milestones.length ? im.milestones.map(m => `M${m.seq} ${m.title}` + (m.est_hours ? ` (${m.est_hours}h)` : '') +
      (m.status !== 'not_started' ? ` [${m.status}]` : '') + (m.done_when ? `: ${m.done_when}` : '')).join('\n') : '(no milestones; first steps only)',
    '', 'First steps:', im.first_steps.length ? im.first_steps.map((x, i) => `S${i + 1} ${x.title}` + (x.est_minutes ? ` (${x.est_minutes}m)` : '') + (x.done_when ? ` done when: ${x.done_when}` : '')).join('\n') : '(none)',
    '', 'Done so far (do not plan again):', im.done_so_far.length ? im.done_so_far.map(x => `- ${x}`).join('\n') : '(none)',
    '', 'Open questions from that chat:', im.open_questions.length ? im.open_questions.map(x => `- ${x}`).join('\n') : '(none)');
}
if (inp.mode === 'revise') {
  const prev = inp.previous || {};
  lines.push('', '=== YOUR PREVIOUS PLAN ===',
    (prev.milestones || []).map(m => `M${m.seq} ${m.name} (w${m.weight}, ${m.est_hours}h): ${m.dod}`).join('\n'),
    (prev.tasks || []).map(t => `  T${t.seq} ${t.title} (${t.est_minutes}m)`).join('\n'),
    '', '=== THE USER\'S REQUESTED CHANGES (verbatim) ===', inp.feedback);
}

const SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['outcome_type', 'outcome_type_reason', 'metric', 'milestones', 'milestone_1_tasks',
    'next_action_sequence', 'decisions_applied', 'assumptions', 'risks', 'questions'],
  properties: {
    outcome_type: { type: 'string', enum: ['Milestone', 'Creation', 'Practice', 'Competitive', 'Ongoing'] },
    outcome_type_reason: { type: 'string' },
    metric: { type: 'object', additionalProperties: false,
      required: ['name', 'unit', 'baseline', 'baseline_known', 'target', 'target_known', 'reason'],
      properties: { name: { type: 'string' }, unit: { type: 'string' }, baseline: { type: 'number' },
        baseline_known: { type: 'boolean' }, target: { type: 'number' }, target_known: { type: 'boolean' },
        reason: { type: 'string' } } },
    milestones: { type: 'array', items: { type: 'object', additionalProperties: false,
      required: ['sequence', 'name', 'definition_of_done', 'weight', 'estimated_hours', 'depends_on',
        'reward_worthy', 'reward_reason', 'decision_ids'],
      properties: { sequence: { type: 'integer' }, name: { type: 'string' }, definition_of_done: { type: 'string' },
        weight: { type: 'integer' }, estimated_hours: { type: 'number' },
        depends_on: { type: 'array', items: { type: 'integer' } },
        reward_worthy: { type: 'boolean' }, reward_reason: { type: 'string' },
        decision_ids: { type: 'array', items: { type: 'string' } } } } },
    milestone_1_tasks: { type: 'array', items: { type: 'object', additionalProperties: false,
      required: ['sequence', 'title', 'definition_of_done', 'estimated_minutes', 'energy', 'context',
        'blocked_by', 'reuses_existing_task', 'existing_task_id'],
      properties: { sequence: { type: 'integer' }, title: { type: 'string' }, definition_of_done: { type: 'string' },
        estimated_minutes: { type: 'integer' }, energy: { type: 'string', enum: ENERGY },
        context: { type: 'array', items: { type: 'string', enum: CONTEXTS } },
        blocked_by: { type: 'array', items: { type: 'integer' } },
        reuses_existing_task: { type: 'boolean' }, existing_task_id: { type: 'string' } } } },
    next_action_sequence: { type: 'integer' },
    decisions_applied: { type: 'array', items: { type: 'object', additionalProperties: false,
      required: ['decision_id', 'effect'],
      properties: { decision_id: { type: 'string' }, effect: { type: 'string' } } } },
    assumptions: { type: 'array', items: { type: 'string' } },
    risks: { type: 'array', items: { type: 'string' } },
    questions: { type: 'array', items: { type: 'string' } },
  },
};

const request = {
  model: ctx.model.decomposer,
  max_tokens: ctx.model.maxTokens,
  system: SYSTEM,
  messages: [{ role: 'user', content: lines.join('\n') }],
  output_config: { effort: ctx.model.effort, format: { type: 'json_schema', schema: SCHEMA } },
};
return [{ json: { request, attempt: 1, prompt_version: PROMPT_VERSION, contexts: CONTEXTS } }];
