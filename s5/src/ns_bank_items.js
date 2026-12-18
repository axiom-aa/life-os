// nightly_progress_snapshot · Bank items (§7.2 node 9). One item per milestone for sub_bank_milestone; one skip item if none.
const C = $('Context').first().json;
const D = $('Diff and match').first().json;
if (!D.bank.length) return [{ json: { skip: true } }];
return D.bank.map(b => ({ json: { skip: false, user_id: C.user_id, milestone_id: b.milestone_id, mode: b.mode, request_id: null,
  is_test: b.is_test, today: C.runDate } }));
