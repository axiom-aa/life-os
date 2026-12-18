// Node: After revise — Code. Runs after "Revise plan" (Execute Workflow →
// sub_decompose_goal, inputs from {{ $json.call.* }}). Turns its fixed-shape Result
// into the update for the old row.
const ctx = $('Context').first().json;
const S = $('Resolve schema').first().json.S;
const d = $('Decide action').first().json;
const r = $input.first().json;
const today = localDate(new Date(), ctx.timezone);
const ok = r.ok === true && r.outcome === 'queued';
return [{ json: { row_update: {
  row_id: d.pick.row_id,
  patch_body: { properties: props(S, 'dq', Object.assign({ status: ok ? 'Applied' : 'Awaiting You' },
    ok && has(S, 'dq', 'appliedAt') ? { appliedAt: today } : {})) },
  markdown: `\n---\n**${today} — apply workflow:** ` + (ok
    ? `Revised as asked. The new plan is ${r.url}. This row is closed.`
    : `Revision did not produce a new plan (${r.outcome}: ${r.reason}). Edit Your Reasoning and set Status to Decided to try again.`),
} } }];
