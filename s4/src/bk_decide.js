// sub_bank_milestone · Bank decide. Reads the milestone, applies §6.2 checks, builds the write and the event.
const C = $('Context').first().json;
const chk = checkPage($input.first().json, DS.milestones, C.request_id, 'milestone');
if (chk.error) return [{ json: { write: false, result: chk.error } }];
const page = chk.page;
const NEED = { status: MS.status, estHours: MS.estHours, completionPct: MS.completionPct, bankedHours: MS.bankedHours,
               bankedOn: MS.bankedOn, obsoleteHours: MS.obsoleteHours, scopeNote: MS.scopeNote, goal: MS.goal };
const { cur, missing } = readFields(page, NEED);
const r = baseResult(C.request_id);
r.entity = { id: page.id, title: titleOf(page.properties), url: page.url };
if (missing.length) return [{ json: { write: false, result: Object.assign(r, { status: 'failed', code: 'schema_mismatch', warnings: ['missing: ' + missing.join(', ')] }) } }];
const goalId = cur.goal && cur.goal.length ? cur.goal[0] : null;
const done = cur.status === 'Done';
const EXP = { status: 'status', estHours: 'estHours', bankedHours: 'bankedHours', completionPercent: 'completionPct', obsoleteHours: 'obsoleteHours' };

if (C.mode === 'complete') {
  if (C.expected) {
    const unknown = Object.keys(C.expected).filter(k => !(k in EXP));
    if (unknown.length) return [{ json: { write: false, result: Object.assign(r, { status: 'rejected', code: 'invalid_args', warnings: ['unknown expected field: ' + unknown.join(', ')] }) } }];
    const diff = Object.keys(C.expected).filter(k => !same(cur[EXP[k]], C.expected[k]));
    if (diff.length) {
      const current = {}; for (const k of Object.keys(C.expected)) current[k] = cur[EXP[k]] === undefined ? null : cur[EXP[k]];
      return [{ json: { write: false, result: Object.assign(r, { status: 'conflict', code: 'stale', current, warnings: ['changed since read: ' + diff.join(', ')] }) } }];
    }
  }
  if (done) return [{ json: { write: false, result: Object.assign(r, { status: 'rejected', code: 'validation_failed', warnings: ['milestone is already Done'] }) } }];
} else {
  if (!done || cur.bankedHours !== null) return [{ json: { write: false, result: Object.assign(r, { status: 'no_change', code: null, warnings: [done ? 'already banked' : 'not Done'] }) } }];
  if (cur.estHours === null) return [{ json: { write: false, result: Object.assign(r, { status: 'no_change', code: null, warnings: ['not_banked_no_estimate'] }) } }];
}

const fault = C.test_fault === 'write_property' ? 'bankedHours' : null;
const ev = { kind: null, source: C.source, actor: C.actor, goal_id: goalId, milestone_id: page.id, field: null,
             before: null, after: null, reason: null, note: null, request_id: C.request_id, is_test: C.is_test };
let values, warnings = [];
if (C.mode === 'complete' && cur.estHours === null) {
  values = { status: 'Done', completionPct: 100 };
  ev.kind = 'completion_changed'; ev.field = 'completionPct';
  ev.before = { status: cur.status, completionPct: cur.completionPct };
  warnings.push('not_banked_no_estimate');
} else if (C.mode === 'complete') {
  values = { status: 'Done', completionPct: 100, bankedHours: cur.estHours, bankedOn: C.today, obsoleteHours: null,
             scopeNote: `Banked ${fmtH(cur.estHours)} h on ${shortDate(C.today)}` };
  ev.kind = cur.bankedHours !== null ? 'rebanked' : 'banked';
  ev.before = { status: cur.status, completionPct: cur.completionPct, bankedHours: cur.bankedHours, bankedOn: cur.bankedOn, obsoleteHours: cur.obsoleteHours };
} else {
  values = { bankedHours: cur.estHours, bankedOn: C.today,
             scopeNote: `Banked ${fmtH(cur.estHours)} h on ${shortDate(C.today)} (${C.mode === 'baseline' ? 'completed before banking existed' : 'completed in Notion'})` };
  ev.kind = 'banked';
  ev.before = { bankedHours: null, bankedOn: null };
  ev.note = C.mode === 'detected'
    ? 'Completed directly in Notion; banked at the next nightly run from Est. Hours at that time'
    : `Completed before banking existed; banked from Est. Hours on ${C.today}`;
}
const w = buildWrite(MS, values, fault);
ev.after = {}; for (const x of w.written) if (x.key !== 'scopeNote') ev.after[x.key] = x.value;
r.warnings = warnings;
return [{ json: { write: true, page_id: page.id, body: { properties: w.properties }, written: w.written, event: ev, result: r } }];
