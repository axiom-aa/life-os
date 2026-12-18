// nightly_progress_snapshot · Diff and match (§7.2 nodes 6-10). Compares tonight's read with the previous snapshot;
// a change with no event on the same record whose `after` holds the current value becomes an unexplained_change.
const C = $('Context').first().json;
const B = $('Build snapshots').first().json;
const H = $input.first().json || {};
if (H.error) return [{ json: { ok: false, errors: ['history read failed: ' + errLine(H.error)] } }];
const asArr = x => Array.isArray(x) ? x : (typeof x === 'string' ? JSON.parse(x) : []);
const prevBy = {}, dispBy = {};
for (const p of asArr(H.prev)) prevBy[normId(p.goal_id)] = p;
for (const d of asArr(H.display)) dispBy[normId(d.goal_id)] = d;
// Only real changes explain a diff: an earlier unexplained_change (or its explanation) never counts as one
const events = asArr(H.events).filter(e => e.kind !== 'unexplained_change' && e.kind !== 'explanation_added').map(e => Object.assign({}, e, { t: Date.parse(e.occurred_at), after: typeof e.after === 'string' ? JSON.parse(e.after) : e.after }));
const close = (a, b) => {
  const an = a === null || a === undefined, bn = b === null || b === undefined;
  if (an || bn) return an && bn;
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 0.001;
  return a === b;
};
const MS_FIELDS = ['status', 'weight', 'estHours', 'completionPct', 'bankedHours', 'obsoleteHours'];
const GOAL_FIELDS = ['status', 'target', 'targetDate', 'observedValue', 'observedOn'];
const out = { snapshots: [], unexplained: [], bank: [], displayInsert: [], displayRescale: [], events: [] };
for (const s of B.snaps) {
  const gid = normId(s.goal_id), prev = prevBy[gid];
  out.snapshots.push(s);
  const base = { source: 'snapshot_detected', actor: 'system', goal_id: s.goal_id, detected_on: C.runDate, reason: null, is_test: s.is_test };
  if (prev) {
    const since = Date.parse(prev.taken_at);
    const evs = events.filter(e => normId(e.goal_id) === gid && e.t >= since);
    const explained = (msId, field, value) => evs.some(e =>
      (msId ? normId(e.milestone_id || '') === normId(msId) : !e.milestone_id) &&
      e.after && Object.prototype.hasOwnProperty.call(e.after, field) && close(e.after[field], value));
    const flag = (msId, field, before, after) => {
      if (explained(msId, field, after)) return;
      out.unexplained.push(Object.assign({ kind: 'unexplained_change', milestone_id: msId || null, field, before: { [field]: before }, after: { [field]: after } }, base));
    };
    const pIn = prev.inputs || {};
    for (const f of GOAL_FIELDS) if (!close((pIn.goal || {})[f], s.inputs.goal[f])) flag(null, f, (pIn.goal || {})[f] === undefined ? null : pIn.goal[f], s.inputs.goal[f]);
    const pMs = {}, cMs = {};
    for (const x of pIn.milestones || []) pMs[normId(x.id)] = x;
    for (const x of s.inputs.milestones) cMs[normId(x.id)] = x;
    for (const [k, c] of Object.entries(cMs)) {
      const p = pMs[k];
      if (!p) { flag(c.id, '_exists', false, true); continue; }   // new since last snapshot: existence only
      for (const f of MS_FIELDS) if (!close(p[f], c[f])) flag(c.id, f, p[f] === undefined ? null : p[f], c[f]);
    }
    for (const [k, p] of Object.entries(pMs)) if (!cMs[k]) flag(p.id, '_exists', true, false);
  }
  // Banking queue: Done, estimated, not banked. Baseline on a goal's first snapshot, detected after that
  for (const x of s.inputs.milestones)
    if (x.status === 'Done' && (x.bankedHours === null || x.bankedHours === undefined) && x.estHours !== null && x.estHours !== undefined)
      out.bank.push({ milestone_id: x.id, mode: prev ? 'detected' : 'baseline', is_test: s.is_test });
  // Display scale (Progress Model §7)
  const total = s.notion_values.scopeTotalHours, done = s.notion_values.scopeDoneHours, d = dispBy[gid];
  if (!d && typeof total === 'number' && total > 0) out.displayInsert.push({ goal_id: s.goal_id, track_hours: Math.round(total / 0.65 * 100) / 100 });
  else if (d && typeof done === 'number' && done > 0.75 * d.track_hours) {
    const nt = Math.round(done / 0.5 * 100) / 100;
    out.displayRescale.push({ goal_id: s.goal_id, from: d.track_hours, to: nt });
    out.events.push(Object.assign({ kind: 'display_rescaled', milestone_id: null, field: 'trackHours', before: { trackHours: d.track_hours }, after: { trackHours: nt },
      note: `Track rescaled: done ${Math.round(done * 10) / 10} h passed 75 % of ${d.track_hours} h` }, base, { detected_on: null }));
  }
}
const q = s => "'" + String(s).replace(/\$/g, '\\u0024').replace(/'/g, "''") + "'";
const stmts = [];
if (out.snapshots.length) stmts.push(`INSERT INTO progress_snapshots (user_id, goal_id, snapshot_date, taken_at, inputs, notion_values, is_test, schema_version) VALUES ` +
  out.snapshots.map(s => `(${q(C.user_id)}, ${q(s.goal_id)}, ${q(C.runDate)}, ${q(C.readAt)}, ${q(JSON.stringify(s.inputs))}::jsonb, ${q(JSON.stringify(s.notion_values))}::jsonb, ${s.is_test}, ${C.schemaVersion})`).join(', ') +
  ` ON CONFLICT (user_id, goal_id, snapshot_date) DO NOTHING`);
for (const d of out.displayInsert) stmts.push(`INSERT INTO goal_display (user_id, goal_id, track_hours, set_on, reason) VALUES (${q(C.user_id)}, ${q(d.goal_id)}, ${d.track_hours}, ${q(C.runDate)}, 'first_snapshot') ON CONFLICT (user_id, goal_id) DO NOTHING`);
for (const d of out.displayRescale) stmts.push(`UPDATE goal_display SET track_hours = ${d.to}, set_on = ${q(C.runDate)}, reason = 'rescaled', updated_at = now() WHERE user_id = ${q(C.user_id)} AND goal_id = ${q(d.goal_id)} AND track_hours = ${d.from}`);
const write_sql = stmts.length ? `WITH ${stmts.map((s, i) => `w${i} AS (${s} RETURNING 1)`).join(', ')} SELECT ${stmts.map((s, i) => `(SELECT count(*) FROM w${i})::int AS w${i}`).join(', ')}` : 'SELECT 0 AS w0';
return [{ json: { ok: true, user_id: C.user_id, events: out.unexplained.concat(out.events), bank: out.bank,
  counts: { goals: B.goals, snapshots: out.snapshots.length, unexplained: out.unexplained.length, displaySet: out.displayInsert.length, displayRescaled: out.displayRescale.length, bankQueued: out.bank.length },
  write_sql, stmtKinds: [out.snapshots.length ? 'snapshots' : null].filter(Boolean).concat(out.displayInsert.map(() => 'display_insert'), out.displayRescale.map(() => 'display_rescale')) } }];
