// Node: Validate — Code. Used as "Validate" and "Validate (retry)", identical code. Checks the Chief of Staff's weekly
// review against the facts: keys exist, at most 3 recommendations, lengths, every number it states appears in the
// input, goals at risk 3+ weeks are addressed. First failure → one retry; second → the review in code, so one exists.
const F = $('Build facts').first().json;
const attempt = $('Call Chief of Staff (retry)').isExecuted ? 2 : 1;
const resp = $input.first().json;
const ANSWER_KEYS = ['happened', 'progressed', 'didnt', 'why', 'atRisk', 'stop', 'start', 'carryForward', 'commitments', 'capacity'];

function parse(r) {
  if (!r || r.type === 'error' || r.error) return { err: [`API error: ${String(JSON.stringify((r && r.error) || r)).slice(0, 200)}`] };
  if (r.stop_reason === 'max_tokens') return { err: ['stop_reason max_tokens'] };
  if (r.stop_reason !== 'end_turn') return { err: [`stop_reason ${r.stop_reason}`] };
  const blocks = (r.content || []).filter(b => b.type === 'text');
  if (!blocks.length) return { err: ['no text block in response'] };
  const raw = blocks[blocks.length - 1].text;
  try { return { m: JSON.parse(raw), raw }; } catch (e) { return { err: [`not JSON: ${e.message}`], raw }; }
}
// Numbers the input states (and small counts the model may use in words like "two of them")
const numbersIn = s => (String(s).match(/\d+(?:\.\d+)?/g) || []).map(x => String(Number(x)));
const allowed = new Set([...numbersIn(F.inputText), ...Array.from({ length: 11 }, (_, i) => String(i))]);
function check(m) {
  const errors = [];
  const sentence = (s, max) => typeof s === 'string' && s.trim().length >= 3 && s.length <= max;
  if (!sentence(m.lead, 300)) errors.push('lead missing or over 300 characters');
  const a = m.answers || {};
  for (const k of ANSWER_KEYS) if (!sentence(a[k], 600)) errors.push(`answers.${k} missing or over 600 characters`);
  const texts = [m.lead, ...ANSWER_KEYS.map(k => a[k]), ...(m.recommendations || []).map(r => r && r.text), ...[...(m.stop || []), ...(m.start || []), ...(m.carryForward || [])].map(x => x && x.reason)];
  const bad = [...new Set(texts.flatMap(t => numbersIn(t || '')).filter(x => !allowed.has(x)))];
  if (bad.length) errors.push(`numbers not in the input: ${bad.slice(0, 8).join(', ')} (use only the numbers given)`);
  if (/\b[tgc]\d+\b/.test(texts.join(' '))) errors.push('a sentence contains a key (t1, g2, …); name the record instead');
  const recs = Array.isArray(m.recommendations) ? m.recommendations : [];
  if (recs.length > 3) errors.push(`${recs.length} recommendations; at most 3`);
  recs.forEach((r, i) => { if (!sentence(r && r.text, 300)) errors.push(`recommendation ${i + 1} missing or over 300 characters`); });
  for (const list of ['stop', 'start', 'carryForward']) {
    const xs = Array.isArray(m[list]) ? m[list] : [];
    xs.forEach(x => { if (!x || !F.refs[x.key]) errors.push(`${list} has unknown key "${String(x && x.key).slice(0, 10)}"`); else if (!sentence(x.reason, 240)) errors.push(`${list} ${x.key}: reason missing or over 240 characters`); });
    if (list === 'carryForward') xs.forEach(x => { if (x && F.refs[x.key] && !F.openTaskKeys.includes(x.key)) errors.push(`carryForward ${x.key} is not an open task`); });
  }
  const mentioned = new Set([...recs.flatMap(r => (r && Array.isArray(r.keys) ? r.keys : [])), ...(m.stop || []).map(x => x && x.key)]);
  F.goals.filter(g => g.weeksAtRisk >= 3).forEach(g => { if (!mentioned.has(g.key)) errors.push(`${g.key} has been at risk for ${g.weeksAtRisk} weeks: recommend stopping or formally reducing it`); });
  return errors;
}

// ---- The review in code: used when the model fails twice, and when a run skips the model
function codeReview(note) {
  const h = F.happened, w = F.why, nw = F.nextWeek, cap = F.capacity;
  const nm = k => (F.refs[k] ? F.refs[k].title : 'a record');
  const atRisk = F.goals.filter(g => g.atRisk);
  const recs = [];
  atRisk.filter(g => g.weeksAtRisk >= 3).forEach(g => recs.push({ text: `${nm(g.key)} has been at risk for ${g.weeksAtRisk} weeks: decide whether to stop it or formally reduce it.`, keys: [g.key] }));
  if (F.repeatedDeferrals[0]) recs.push({ text: `${nm(F.repeatedDeferrals[0].key)} has been deferred ${F.repeatedDeferrals[0].deferCount} times: is the priority wrong, or is it being avoided?`, keys: [F.repeatedDeferrals[0].key] });
  if (cap.known && nw.overMinutes) recs.push({ text: `Next week is over capacity by ${nw.overMinutes} min: drop or move work before Monday.`, keys: [] });
  return {
    lead: note || (atRisk.length ? `${plural(atRisk.length, 'goal')} at risk; ${h.tasks} tasks completed.` : `${h.tasks} tasks completed; ${h.actualMinutes} min logged.`),
    answers: {
      happened: `${h.tasks} tasks completed, ${h.actualMinutes} min logged on ${h.withMinutes} of them; ${plural(h.milestones.length, 'milestone')} done.`,
      progressed: F.goals.filter(g => g.status === 'Active').map(g => `${nm(g.key)}: ${g.progressNow === null ? 'progress unknown' : `${g.progressNow} %`}${g.progressDelta === null ? '' : ` (${g.progressDelta >= 0 ? '+' : ''}${g.progressDelta} points)`}.`).join(' ') || 'No Active goals.',
      didnt: `${F.missed.length} planned tasks not done; ${F.overdue.length} more due this week and still open.`,
      why: `Failure ${w.failure}, reprioritisation ${w.reprioritisation}, bad planning ${w.bad_planning}, avoidance ${w.avoidance}, unreviewed ${w.unreviewed}.`,
      atRisk: atRisk.length ? atRisk.map(g => `${nm(g.key)} (${g.variancePp} points, ${g.weeksAtRisk} week(s))`).join('; ') + '.' : 'No goal is at risk.',
      stop: 'No recommendation from the code review.', start: 'No recommendation from the code review.',
      carryForward: `${nw.tasks.filter(t => t.carried).length} tasks carry over.`,
      commitments: `${F.commitments.length} open commitments.`,
      capacity: cap.known ? `${cap.minutes} min next week; ${nw.totalMinutes} min already on it.` : 'Capacity unknown.',
    },
    stop: [], start: [], carryForward: F.nextWeek.tasks.filter(t => t.carried).slice(0, 5).map(t => ({ key: t.key, reason: 'Not done this week.' })),
    recommendations: recs.slice(0, 3),
  };
}

const out = o => [{ json: o }];
if (!F.callModel) return out({ retry: false, final: true, source: 'code', attempts: 0, errors: [], review: codeReview('') });
const p = parse(resp);
const errs = p.err ? p.err : check(p.m);
if (!errs.length) return out({ retry: false, final: true, source: 'model', attempts: attempt, errors: attempt === 2 ? $('Validate').first().json.errors : [], review: p.m });
if (attempt === 1) {
  const first = F.request;
  const note = 'Your previous output failed validation:\n- ' + errs.join('\n- ') + '\n\nReturn a corrected, complete JSON object that fixes every point and still follows every rule.';
  const messages = p.raw ? [first.messages[0], { role: 'assistant', content: p.raw }, { role: 'user', content: note }] : [{ role: 'user', content: first.messages[0].content + '\n\n' + note }];
  return out({ retry: true, final: false, attempts: 1, errors: errs, request: Object.assign({}, first, { messages }) });
}
const firstErrs = $('Validate').first().json.errors || [];
return out({ retry: false, final: true, source: 'code', attempts: 2, errors: [...firstErrs, ...errs.map(e => 'retry: ' + e)],
  review: codeReview('The Chief of Staff could not produce a valid weekly review; these are the numbers on their own.') });
