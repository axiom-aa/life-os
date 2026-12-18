// Node: Context  (sub_decompose_goal)  — Code, Run Once for All Items
// Constants only, plus the guard on the call contract. Copy the data source IDs from
// the Context node of 01_conversation_sync; add Capacity Profiles, Milestones and Tasks.
const t = $('When called').first().json;

if (t.user_id === undefined || t.user_id === null || t.user_id === '') fail('user_id is required');
if (!t.goal_id) fail('goal_id is required');
const mode = t.mode || 'initial';
if (!['initial', 'revise', 'import'].includes(mode)) fail(`mode "${mode}" is not built yet (next_milestone arrives in 4D)`);
if (mode === 'revise' && (!t.feedback || !t.previous_plan_json)) fail('revise needs feedback and previous_plan_json');
// Import mode (P2d): a plan the user made in another AI chat, to translate rather than draft afresh.
// Shape checked here; the text is capped so a long chat can't crowd out the prompt.
let imported = null;
if (mode === 'import') {
  const im = t.imported;
  if (!im || typeof im !== 'object') fail('import needs imported { label, milestones, first_steps, done_so_far, open_questions }');
  const s = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
  const num = v => (typeof v === 'number' && isFinite(v) && v > 0 ? v : null);
  const list = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);
  imported = {
    label: s(im.label, 120) || 'another chat',
    milestones: list(im.milestones, 20).map((m, i) => ({ seq: i + 1, title: s(m && m.title, 180), done_when: s(m && m.done_when, 500),
      est_hours: num(m && m.est_hours), status: s(m && m.status, 20) || 'not_started' })).filter(m => m.title),
    first_steps: list(im.first_steps, 20).map(x => ({ title: s(x && x.title, 180), done_when: s(x && x.done_when, 500), est_minutes: num(x && x.est_minutes) })).filter(x => x.title),
    done_so_far: list(im.done_so_far, 20).map(x => s(x, 300)).filter(Boolean),
    open_questions: list(im.open_questions, 10).map(x => s(x, 300)).filter(Boolean),
  };
  if (!imported.milestones.length && !imported.first_steps.length) fail('import needs at least one imported milestone or first step');
}

return [{ json: {
  user_id: t.user_id,
  goal_id: t.goal_id,
  mode,
  feedback: t.feedback || null,
  previous_plan_json: t.previous_plan_json || null,
  supersedes_dq_id: t.supersedes_dq_id || null,
  imported,
  timezone: 'Europe/London',
  notionVersion: '2026-03-11',
  dataSources: {
    goals: 'PASTE',
    milestones: 'PASTE',
    projects: 'PASTE',
    tasks: 'PASTE',
    areas: 'PASTE',
    decisions: 'PASTE',
    capacity: 'PASTE',      // Capacity Profiles
    dq: 'PASTE',            // Decision Queue
  },
  model: { decomposer: 'claude-opus-5-5', effort: 'high', maxTokens: 32000 },
  // Used only when the Capacity Profile's Allocatable Hrs/Wk is not a plain number
  // (a formula is not read: Handoff §5). null = dates are not proposed.
  capacityFallback: { allocatableHrsWk: null, planningTarget: 0.75 },
  limits: { decisions: 40, tasks: 60 },
  lib: LIB_VERSION,
}}];
