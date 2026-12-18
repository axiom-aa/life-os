// 04b_apply_plan · Build plan events (Progress Spec §8 node 15). Runs after Verify & report.
// Only a verified apply is recorded: plan_applied on the goal, one milestone_added per milestone, and
// the goal's first track scale. `after` holds what the apply wrote, so the nightly diff matches it.
const V = $input.first().json;
const pass = () => [{ json: { hasEvents: false, verify: V } }];
if (!V || V.ok !== true) return pass();
const d = $('Decide action').first().json;
const ctx = $('Context').first().json;
const plan = d.plan || {}, pick = d.pick || {};
// Decide action passes on only the row id and decision; the reasoning is on Pick plan row
const picked = ($('Pick plan row').first().json || {}).pick || {};
// Deterministic request id per (plan, row): a re-run of the same apply records nothing twice
const h32 = (s, seed) => { let x = seed >>> 0; for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619) >>> 0; } return x.toString(16).padStart(8, '0'); };
const key = `${plan.plan_id}|${pick.row_id}|apply`;
const hex = [2166136261, 3735928559, 2654435761, 1597334677].map(s => h32(key, s)).join('');
const requestId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${'89ab'[parseInt(hex[16], 16) % 4]}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
// Milestone page ids from the verify read (Plan Ref = <plan_id>#M<seq>)
const asked = $('Verify reads').all().map(i => i.json);
const got = $('Query verify').all().map(i => i.json);
const r = got[asked.findIndex(a => a.key === 'milestones')];
const rows = r && Array.isArray(r.results) ? r.results.filter(p => !p.in_trash && !p.archived) : [];
const refOf = p => (((p.properties || {})['Plan Ref'] || {}).rich_text || []).map(t => t.plain_text || '').join('');
const idBySeq = {};
for (const p of rows) { const ref = refOf(p); if (ref.startsWith(plan.plan_id + '#M')) idBySeq[Number(ref.slice(plan.plan_id.length + 2))] = p.id; }
const isTest = /^ZZ TEST/.test(plan.goal_title || '');
const reasonRaw = (picked.reasoning || '').trim();
const reason = reasonRaw ? reasonRaw.slice(0, 500) : null;
const total = plan.schedule && typeof plan.schedule.total_hours === 'number' ? plan.schedule.total_hours : null;
const base = { source: 'apply_workflow', actor: 'owner', goal_id: plan.goal_id, reason, plan_id: plan.plan_id, decision_row_id: pick.row_id, request_id: requestId, is_test: isTest };
const before = { totalHours: null }, after = { totalHours: total };
for (const u of plan.goal_updates || []) { before[u.key] = u.from === undefined ? null : u.from; after[u.key] = u.to; }
const events = [Object.assign({ kind: 'plan_applied', milestone_id: null, field: null, before, after }, base)];
for (const m of plan.milestones || []) {
  const id = idBySeq[m.seq];
  if (!id) continue;
  events.push(Object.assign({ kind: 'milestone_added', milestone_id: id, field: '_exists', before: { _exists: false },
    after: { _exists: true, status: 'Not Started', weight: m.weight, estHours: m.est_hours } }, base));
}
// Test-only fault for T6.2: a ZZ TEST plan whose reasoning carries the marker sends an invalid event
if (isTest && /\[s6-history-fault\]/.test(reasonRaw)) events[0].kind = 'not_a_kind';
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const q = s => "'" + String(s).replace(/'/g, "''") + "'";
const display_sql = total !== null && total > 0 && /^[0-9a-f-]{32,36}$/i.test(plan.goal_id || '')
  ? `INSERT INTO goal_display (user_id, goal_id, track_hours, set_on, reason) VALUES (${q(ctx.user_id)}, ${q(plan.goal_id)}, ${Math.round(total / 0.65 * 100) / 100}, ${q(today)}, 'first_plan') ON CONFLICT (user_id, goal_id) DO NOTHING RETURNING track_hours::float8 AS track_hours`
  : 'SELECT NULL::float8 AS track_hours WHERE false';
return [{ json: { hasEvents: true, user_id: ctx.user_id, events, display_sql, verify: V } }];
