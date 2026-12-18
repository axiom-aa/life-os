// import_chat · Observations. Where the chat gave a current figure, it is recorded on the new goal through
// sub_scope_command (outcome.observe), so it lands in the progress history like any value you record. Unverified.
const all = allResults();
const uuidFrom = s => { const h = seed => { let x = seed >>> 0; for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619) >>> 0; } return x.toString(16).padStart(8, '0'); };
  const hex = [2166136261, 3735928559, 2654435761, 1597334677].map(h).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${'89ab'[parseInt(hex[16], 16) % 4]}${hex.slice(17, 20)}-${hex.slice(20, 32)}`; };
const calls = [];
for (const r of all) {
  if (r.res.outcome !== 'created' || r.res.db !== 'goals' || !r.res.target_id) continue;
  const g = JOB.goals.find(x => x.key === r.key);
  if (!g || !g.observation) continue;
  calls.push({ key: r.key, user_id: IN.user_id, command: 'outcome.observe',
    args: { goalId: r.res.target_id, value: g.observation.value, observedOn: g.observation.on, evidence: `The figure in ${JOB.label}, as of ${g.observation.on}; not checked` },
    expected: { observedValue: null, observedOn: null }, reason: null, request_id: uuidFrom(`${CONV.pageId}|${r.key}|observe`), source: 'pwa',
    ...(IN.is_test === true ? { is_test: true } : {}) });
}
return calls.length ? calls.map(c => ({ json: c })) : [{ json: { skip: true } }];
