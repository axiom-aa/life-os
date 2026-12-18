// Node: Validate — Code. Used twice, as "Validate" and "Validate (retry)", with identical code.
// Checks the Chief of Staff's choice against the pool and today's capacity. On the first failure it
// asks for one retry; on the second it falls back to the code ranking, so a briefing always exists.
// Messages name task keys and numbers only, never titles.
const ctx = $('Context').first().json;
const C = $('Build candidates').first().json;
const attempt = $('Call Chief of Staff (retry)').isExecuted ? 2 : 1;
const resp = $input.first().json;
const pool = C.pool;
const byKey = new Map(pool.map(c => [c.key, c]));
const cap = C.capacity;

function parse(r) {
  if (!r || r.type === 'error' || r.error) return { err: [`API error: ${String(JSON.stringify((r && r.error) || r)).slice(0, 200)}`] };
  if (r.stop_reason === 'max_tokens') return { err: ['stop_reason max_tokens'] };
  if (r.stop_reason !== 'end_turn') return { err: [`stop_reason ${r.stop_reason}`] };
  const blocks = (r.content || []).filter(b => b.type === 'text');
  if (!blocks.length) return { err: ['no text block in response'] };
  const raw = blocks[blocks.length - 1].text;
  try { return { m: JSON.parse(raw), raw }; } catch (e) { return { err: [`not JSON: ${e.message}`], raw }; }
}

function check(m) {
  const errors = [];
  const top = Array.isArray(m.top) ? m.top : [], deferred = Array.isArray(m.deferred) ? m.deferred : [];
  const seen = new Map();
  for (const x of [...top.map(t => ({ ...t, where: 'top' })), ...deferred.map(d => ({ ...d, where: 'deferred' }))]) {
    if (!byKey.has(x.key)) { errors.push(`${x.where} has unknown key "${String(x.key).slice(0, 10)}"`); continue; }
    if (seen.has(x.key)) errors.push(`${x.key} appears twice (${seen.get(x.key)} and ${x.where})`);
    seen.set(x.key, x.where);
  }
  for (const c of pool) if (!seen.has(c.key)) errors.push(`${c.key} is neither in the top 3 nor deferred: every pool task needs a place`);
  if (top.length > 3) errors.push(`top has ${top.length} tasks; at most 3`);
  const sent = s => typeof s === 'string' && s.trim().length >= 10 && s.length <= 240;
  top.forEach(t => { if (!sent(t.reason)) errors.push(`${t.key}: top reason missing or over 240 characters`); });
  deferred.forEach(d => {
    if (!REASONS[d.reason_code]) errors.push(`${d.key}: reason code "${String(d.reason_code).slice(0, 20)}" is not one of ${Object.keys(REASONS).join(', ')}`);
    if (!sent(d.reason)) errors.push(`${d.key}: deferral sentence missing or over 240 characters`);
  });
  const topC = top.map(t => byKey.get(t.key)).filter(Boolean);
  topC.filter(c => c.blocked).forEach(c => errors.push(`${c.key} is blocked and cannot be in the top 3`));
  const topMin = topC.reduce((s, c) => s + c.fitMinutes, 0);
  const deepMin = topC.filter(c => c.energy === 'Deep').reduce((s, c) => s + c.fitMinutes, 0);
  if (cap.known) {
    if (topMin > cap.availableMinutes) errors.push(`top 3 needs ${topMin} min; only ${cap.availableMinutes} min available`);
    if (deepMin > cap.deepMinutes) errors.push(`top 3 has ${deepMin} min of Deep work; only ${cap.deepMinutes} deep min available`);
  }
  // Honesty of the codes that state a fact
  deferred.forEach(d => {
    const c = byKey.get(d.key); if (!c) return;
    if (c.blocked && d.reason_code !== 'blocked') errors.push(`${c.key} is blocked; its reason code must be blocked`);
    if (d.reason_code === 'blocked' && !c.blocked) errors.push(`${c.key} is not blocked`);
    if (d.reason_code === 'needs_peak_hours' && c.energy !== 'Deep') errors.push(`${c.key} is not Deep work, so needs_peak_hours does not apply`);
    if (d.reason_code === 'needs_peak_hours' && cap.known && deepMin + c.fitMinutes <= cap.deepMinutes && topMin + c.fitMinutes <= cap.availableMinutes)
      errors.push(`${c.key} would fit today's deep minutes (${deepMin + c.fitMinutes} of ${cap.deepMinutes}); needs_peak_hours is not true`);
    if (d.reason_code === 'no_capacity' && cap.known && topMin + c.fitMinutes <= cap.availableMinutes)
      errors.push(`${c.key} would fit (${topMin + c.fitMinutes} of ${cap.availableMinutes} min); no_capacity is not true`);
    if (d.reason_code === 'repeated_deferral' && c.facts.deferCount < 3) errors.push(`${c.key} has been deferred ${c.facts.deferCount} times; repeated_deferral needs 3 or more`);
  });
  // Declining to fill the day is fine; leaving it empty when something fits is not
  const fitsAlone = pool.filter(c => !c.blocked && (!cap.known || (c.fitMinutes <= cap.availableMinutes && (c.energy !== 'Deep' || c.fitMinutes <= cap.deepMinutes))));
  if (!top.length && fitsAlone.length) errors.push(`top is empty but ${fitsAlone.map(c => c.key).join(', ')} would fit`);
  if (typeof m.observation !== 'string' || m.observation.length > 400) errors.push('observation must be a string of at most 400 characters');
  return { errors, topMin, deepMin };
}

// ---- Code ranking: the fallback when the model fails twice, and the plan when no model call was needed
function codeChoice(note) {
  const top = [], deferred = [];
  let used = 0, deep = 0;
  for (const c of pool) {   // pool is sorted by score
    const fits = !cap.known || (used + c.fitMinutes <= cap.availableMinutes && (c.energy !== 'Deep' || deep + c.fitMinutes <= cap.deepMinutes));
    if (!c.blocked && top.length < 3 && fits) {
      top.push({ key: c.key, reason: `Highest priority score that fits today (${c.score}).` });
      used += c.fitMinutes; if (c.energy === 'Deep') deep += c.fitMinutes;
    }
  }
  for (const c of pool) {
    if (top.some(t => t.key === c.key)) continue;
    let code, why;
    if (c.blocked) { code = 'blocked'; why = c.status === 'Waiting' ? 'Waiting on someone else.' : `Blocked by ${plural(c.task.blockedBy.length, 'open task')}.`; }
    else if (cap.known && c.energy === 'Deep' && deep + c.fitMinutes > cap.deepMinutes && used + c.fitMinutes <= cap.availableMinutes) { code = 'needs_peak_hours'; why = `Deep work; today's ${cap.deepMinutes} deep minutes are taken.`; }
    else if (cap.known && used + c.fitMinutes > cap.availableMinutes) { code = 'no_capacity'; why = `Needs ${c.fitMinutes} min; ${Math.max(0, cap.availableMinutes - used)} min left today.`; }
    else if (c.facts.deferCount >= 3) { code = 'repeated_deferral'; why = `Deferred ${c.facts.deferCount} times. Is the priority wrong, or is it being avoided?`; }
    else if (c.markedToday) { code = 'low_value'; why = `Marked for today, but its priority score (${c.score}) is below today's top 3.`; }
    else if (!c.facts.due || daysBetween(C.today, c.facts.due) > 7) { code = 'deadline_later'; why = c.facts.due ? `Due ${shortDate(c.facts.due)}; it can wait.` : 'No deadline; it can wait.'; }
    else { code = 'low_value'; why = `Lower priority score (${c.score}) than today's top 3.`; }
    deferred.push({ key: c.key, reason_code: code, reason: why });
  }
  return { top, deferred, observation: note };
}

const out = o => [{ json: o }];
if (!C.callModel) return out({ retry: false, final: true, source: 'code', attempts: 0, errors: [], choice: codeChoice('') });

const p = parse(resp);
const errs = p.err ? p.err : check(p.m).errors;
if (!errs.length) return out({ retry: false, final: true, source: 'model', attempts: attempt, errors: attempt === 2 ? $('Validate').first().json.errors : [], choice: p.m });
if (attempt === 1) {
  const first = C.request;
  const note = 'Your previous output failed validation:\n- ' + errs.join('\n- ') + '\n\nReturn a corrected, complete JSON object that fixes every point and still follows every rule.';
  const messages = p.raw
    ? [first.messages[0], { role: 'assistant', content: p.raw }, { role: 'user', content: note }]
    : [{ role: 'user', content: first.messages[0].content + '\n\n' + note }];
  return out({ retry: true, final: false, attempts: 1, errors: errs, request: Object.assign({}, first, { messages }) });
}
const firstErrs = $('Validate').first().json.errors || [];
return out({ retry: false, final: true, source: 'code', attempts: 2, errors: [...firstErrs, ...errs.map(e => 'retry: ' + e)],
  choice: codeChoice('The Chief of Staff could not produce a valid plan; this is the priority-score order.') });
