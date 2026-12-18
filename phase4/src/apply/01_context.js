// Node: Context  (04b_apply_plan) — Code. Constants only. Same data source IDs as
// sub_decompose_goal's Context. This workflow is single-user for now: user_id is the
// constant from 01_conversation_sync's Context.
return [{ json: {
  user_id: 'PASTE',
  timezone: 'Europe/London',
  notionVersion: '2026-03-11',
  dataSources: {
    goals: 'PASTE', milestones: 'PASTE', projects: 'PASTE', tasks: 'PASTE',
    areas: 'PASTE', decisions: 'PASTE', capacity: 'PASTE', dq: 'PASTE',
  },
  lib: LIB_VERSION,
}}];
