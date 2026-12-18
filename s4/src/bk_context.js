// sub_bank_milestone · Context. Progress Spec §6.2.
// Input { user_id, milestone_id, mode: complete|detected|baseline, request_id, expected?, source?, is_test?, test_fault?, today? }
const inp = $input.first().json;
const MODES = ['complete', 'detected', 'baseline'];
if (typeof inp.user_id !== 'string' || !inp.user_id.trim()) throw new Error('sub_bank_milestone: user_id is required');
if (!isUuid(inp.milestone_id)) throw new Error('sub_bank_milestone: milestone_id must be a uuid');
if (!MODES.includes(inp.mode)) throw new Error('sub_bank_milestone: mode must be complete, detected or baseline');
if (inp.request_id != null && !isUuid(inp.request_id)) throw new Error('sub_bank_milestone: request_id must be a uuid');
if (inp.mode === 'complete' && !isUuid(inp.request_id)) throw new Error('sub_bank_milestone: complete needs a request_id');
if (inp.expected != null && (typeof inp.expected !== 'object' || Array.isArray(inp.expected))) throw new Error('sub_bank_milestone: expected must be an object');
const isTest = inp.is_test === true;
const source = inp.mode === 'complete' ? (inp.source || 'pwa') : 'banking_step';
if (!['pwa', 'manual_test', 'banking_step'].includes(source)) throw new Error('sub_bank_milestone: source not allowed');
return [{ json: {
  user_id: inp.user_id, milestone_id: inp.milestone_id, mode: inp.mode, request_id: inp.request_id || null,
  expected: inp.expected || null, source, actor: inp.mode === 'complete' ? 'owner' : 'system', is_test: isTest,
  test_fault: isTest ? (inp.test_fault || null) : null,
  today: (isTest && isDate(inp.today)) ? inp.today : londonToday()
} }];
