// sub_scope_command · Bank input. milestone.complete goes through sub_bank_milestone (mode complete).
const C = $('Route').first().json;
return [{ json: { user_id: C.user_id, milestone_id: C.page_id, mode: 'complete', request_id: C.request_id, expected: C.expected,
  source: C.source, is_test: C.is_test, test_fault: C.test_fault, today: C.today } }];
