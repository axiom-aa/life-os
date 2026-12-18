// api-command · Plan (PWA P2a, P2b, 0.3.0). Compares the record with what the person saw, then decides:
//   write → PATCH `patch`, then read back;  skip → already in the asked-for state, read back only;
//   stop  → answer now with `status` and `body` (stale, refused, not found, Notion unreadable).
// Nothing is written unless every check passes (contract §11 compare-and-set).
const R = $('Route').first().json;
const DS = { tasks: '677c42f738304a41ab50db4cd9d4496f', dq: '8cc5c6da17b94c8c918c04963f44a4c1', inbox: '0764216ae2434b5793444665f6f3433d' };
const normId = v => String(v || '').replace(/-/g, '').toLowerCase();
function readProp(p) {
  if (!p || typeof p !== 'object') return undefined;
  switch (p.type) {
    case 'number': return p.number;
    case 'select': return p.select ? p.select.name : null;
    case 'rich_text': return (p.rich_text || []).map(t => t.plain_text || '').join('');
    case 'title': return (p.title || []).map(t => t.plain_text || '').join('');
    case 'formula': { const f = p.formula || {}; const v = f[f.type]; return v === undefined ? null : v; }
    default: return null;
  }
}
const page = $input.first().json || {};
const err = (status, code, message, extra = {}) => [{ json: { action: 'stop', status, body: { error: { code, message, field: null, current: null, retryable: false, ...extra } } } }];

if (page.error || page.object === 'error' || page.object !== 'page') {
  if (page.status === 404 || page.code === 'object_not_found') return err(404, 'not_found', 'That record no longer exists');
  return err(503, 'upstream_unavailable', 'Notion could not be read just now', { retryable: true });
}
if (page.in_trash || page.archived || !page.parent || normId(page.parent.data_source_id) !== DS[R.ds]) return err(404, 'not_found', 'That record no longer exists');
const P = page.properties || {};
const v = n => { const x = readProp(P[n]); return x === undefined ? null : x; };
const sens = v('Effective Sensitivity');
if (typeof sens !== 'string' || /failing closed|unknown|missing/i.test(sens) || !/private|normal/i.test(sens)) return err(404, 'not_found', 'That record no longer exists');   // never shown in the app, so never actionable
const priv = /private/i.test(sens);
const title = (() => { for (const k of Object.keys(P)) if (P[k] && P[k].type === 'title') return readProp(P[k]) || 'Untitled'; return 'Untitled'; })();
const entity = { id: page.id, title, url: page.url, private: priv };
const out = (action, extra) => [{ json: { action, entity, ...extra } }];
const stale = (field, current, message) => [{ json: { action: 'stop', status: 409, body: { error: { code: 'stale', message, field, current, retryable: false } } } }];
const sel = name => ({ select: { name } });
const text = s => ({ rich_text: s ? (s.match(/[\s\S]{1,2000}/g) || []).map(c => ({ type: 'text', text: { content: c } })) : [] });
const E = R.expected || {};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const shortDate = d => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;
const allowedFor = type => (type === 'Plan Approval' ? ['Accepted', 'Modified', 'Rejected all'] : ['Accepted', 'Modified', 'Rejected all', 'Chose alternative']);

if (R.command === 'task.logMinutes') {
  // Phase 6A: log the minutes a task took, without changing its status (the evening review asks for them)
  const status = v('Status');
  const am = v('Actual Minutes');
  const current = { status, actualMinutes: typeof am === 'number' ? Math.round(am) : null };
  const want = { status, actualMinutes: R.args.actualMinutes };
  if (current.actualMinutes === want.actualMinutes) return out('skip', { want, note: 'already' });
  if ('actualMinutes' in E && E.actualMinutes !== current.actualMinutes) return stale('actualMinutes', current, 'This task changed since you opened it');
  if (status === 'Cancelled') return err(422, 'validation_failed', 'A cancelled task has no minutes to log', { current });
  return out('write', { want, patch: { properties: { 'Actual Minutes': { number: want.actualMinutes } } }, before: current });
}
if (R.command === 'task.complete' || R.command === 'task.reopen') {
  const status = v('Status');
  const am = v('Actual Minutes');
  const current = { status, actualMinutes: typeof am === 'number' ? Math.round(am) : null };
  const target = R.command === 'task.complete' ? 'Completed' : 'Next';
  const want = { status: target, actualMinutes: R.command === 'task.complete' && R.args.actualMinutes !== undefined ? R.args.actualMinutes : current.actualMinutes };
  const already = current.status === want.status && current.actualMinutes === want.actualMinutes;
  if (already) return out('skip', { want, note: 'already' });   // a retry after a lost answer: report the state, write nothing
  // Optional compare-and-set for tasks: only the fields the client sent
  if (typeof E.status === 'string' && E.status !== current.status) return stale('status', current, 'This task changed since you opened it');
  if ('actualMinutes' in E && E.actualMinutes !== current.actualMinutes) return stale('actualMinutes', current, 'This task changed since you opened it');
  if (R.command === 'task.complete' && current.status === 'Cancelled') return err(422, 'validation_failed', 'A cancelled task cannot be completed. Reopen it first.', { current });
  if (R.command === 'task.reopen' && !['Completed', 'Cancelled'].includes(current.status)) return err(422, 'validation_failed', `This task is ${current.status}, not completed`, { current });
  const patch = { properties: { Status: sel(target) } };
  if (R.command === 'task.complete' && R.args.actualMinutes !== undefined) patch.properties['Actual Minutes'] = { number: R.args.actualMinutes };
  return out('write', { want, patch, before: current });
}

if (R.command === 'decision.answer') {
  const type = v('Type'), status = v('Status');
  const current = { status, decision: v('Your Decision'), reasoning: (v('Your Reasoning') || '').trim() || null };
  const allowed = allowedFor(type);
  const want = { status: 'Decided', decision: R.args.decision, reasoning: R.args.reasoning };
  if (current.status === 'Decided' && current.decision === want.decision && current.reasoning === want.reasoning) return out('skip', { want, type, note: 'already' });
  if (E.status !== current.status) return stale('status', { status: current.status }, 'This decision changed since you opened it');
  if (current.status !== 'Awaiting You') return err(422, 'validation_failed', `This decision is ${current.status}, so it can't be answered`, { current: { status: current.status } });
  if (!allowed.includes(want.decision)) return err(422, 'validation_failed', `"${String(want.decision).slice(0, 40)}" is not an answer for this decision`, { field: 'decision' });
  if (['Modified', 'Rejected all', 'Chose alternative'].includes(want.decision) && !want.reasoning) return err(422, 'reason_required', 'Say why: your reasoning is what the system learns from', { field: 'reasoning' });
  const patch = { properties: { 'Your Decision': sel(want.decision), 'Your Reasoning': text(want.reasoning), Status: sel('Decided') } };
  return out('write', { want, type, patch, before: current });
}

if (R.command === 'decision.revise') {
  // Change an answer while nothing has acted on it yet (P2b, agreed 26 Nov). Not for Plan Approval: 04b acts on a
  // Decided plan within 15 minutes, so a change could land mid-apply. The earlier answer is kept in Your Reasoning.
  const type = v('Type'), status = v('Status');
  const current = { status, decision: v('Your Decision'), reasoning: (v('Your Reasoning') || '').trim() || null };
  const newReasoning = R.args.reasoning;
  if (current.status === 'Decided' && current.decision === R.args.decision && current.reasoning && newReasoning && current.reasoning.startsWith(newReasoning))
    return out('skip', { want: { status: 'Decided', decision: R.args.decision, reasoningStarts: newReasoning }, type, note: 'already' });
  if (E.status !== current.status || ('decision' in E && E.decision !== current.decision))
    return stale(E.status !== current.status ? 'status' : 'decision', { status: current.status, decision: current.decision }, 'This decision changed since you opened it');
  if (type === 'Plan Approval') return err(422, 'validation_failed', "A plan's answer can't be changed once given. Ask for a revised plan instead.", { field: 'rowId' });
  if (current.status !== 'Decided') return err(422, 'validation_failed', `This decision is ${current.status}, so there is no answer to change`, { current: { status: current.status } });
  if (!allowedFor(type).includes(R.args.decision)) return err(422, 'validation_failed', `"${String(R.args.decision).slice(0, 40)}" is not an answer for this decision`, { field: 'decision' });
  if (!newReasoning) return err(422, 'reason_required', 'Say why you are changing your answer', { field: 'reasoning' });
  const was = `(Changed on ${shortDate(R.today)} from ${current.decision || 'no answer'}${current.reasoning ? `: ${current.reasoning}` : ''})`;
  const combined = `${newReasoning}\n\n${was}`.slice(0, 6000);
  const patch = { properties: { 'Your Decision': sel(R.args.decision), 'Your Reasoning': text(combined) } };
  return out('write', { want: { status: 'Decided', decision: R.args.decision, reasoningStarts: newReasoning }, type, previous: current.decision, patch, before: current });
}

// Inbox. Defer and Discard always note the earlier status in Detail ("Deferred from the app (26 Nov), was New"),
// so inbox.restore (the app's Undo) can put it back, and a mistaken tap can be traced (found 26 Nov).
const esc = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const NOTED = /^(Deferred|Discarded) from the app \((\d{1,2} \w{3})\), was (New|Reviewed|Deferred)(?::|$)/;
if (R.command === 'inbox.discard' || R.command === 'inbox.defer' || R.command === 'inbox.clarify') {
  const status = v('Status');
  const detail = v('Detail') || '';
  const lines = detail.split('\n');
  const target = R.command === 'inbox.discard' ? 'Discarded' : R.command === 'inbox.defer' ? 'Deferred' : 'Reviewed';
  const D = shortDate(R.today);
  const current = { status };
  if (R.command === 'inbox.clarify') {
    const line = `Your clarification (${D}): ${R.args.note}`;
    if (status === target && detail.includes(line)) return out('skip', { want: { status: target, detailHas: line }, note: 'already' });
  } else if (status === target) {
    // A retry after a lost answer: the line written then names the earlier status, which we can no longer see.
    const re = new RegExp(`^${target} from the app \\(${esc(D)}\\), was \\w+${R.reason ? `: ${esc(R.reason)}` : ''}$`);
    const hit = lines.find(l => re.test(l));
    if (hit) return out('skip', { want: { status: target, detailHas: hit }, note: 'already' });
  }
  if (typeof E.status === 'string' && E.status !== current.status) return stale('status', current, 'This item changed since you opened it');
  if (status === 'Promoted') return err(422, 'validation_failed', 'This item has already been promoted', { current });
  if (R.command === 'inbox.clarify' && status === 'Discarded') return err(422, 'validation_failed', 'This item was discarded. Undo the discard first.', { current });
  if (R.command !== 'inbox.clarify' && status === target) return err(422, 'validation_failed', `This item is already ${target}`, { current });
  const line = R.command === 'inbox.clarify' ? `Your clarification (${D}): ${R.args.note}`
    : `${target} from the app (${D}), was ${status || 'New'}${R.reason ? `: ${R.reason}` : ''}`;
  const patch = { properties: { Status: sel(target), Detail: text((detail ? `${detail}\n\n` : '') + line) } };
  return out('write', { want: { status: target, detailHas: line }, patch, before: current });
}

if (R.command === 'inbox.restore') {
  // Undo of a Defer or Discard made in the app: back to the status noted when it was made.
  const status = v('Status');
  const detail = v('Detail') || '';
  const lines = detail.split('\n').map(l => l.trim()).filter(Boolean);
  const D = shortDate(R.today);
  const current = { status };
  const last = lines[lines.length - 1] || '';
  const back = last.match(/^Restored from the app \((\d{1,2} \w{3})\) to (New|Reviewed|Deferred)$/);
  if (back && back[2] === status && back[1] === D) return out('skip', { want: { status, detailHas: last }, restoredTo: status, note: 'already' });
  if (typeof E.status === 'string' && E.status !== current.status) return stale('status', current, 'This item changed since you opened it');
  if (status !== 'Deferred' && status !== 'Discarded') return err(422, 'validation_failed', `This item is ${status || 'not set'}, not deferred or discarded`, { current });
  let was = null;
  for (let i = lines.length - 1; i >= 0; i--) { const m = lines[i].match(NOTED); if (m && m[1] === status) { was = m[3]; break; } }
  if (!was) return err(422, 'validation_failed', "The earlier status wasn't noted, so it can't be undone here. Change it in Notion.", { current });
  const line = `Restored from the app (${D}) to ${was}`;
  const patch = { properties: { Status: sel(was), Detail: text(`${detail}\n\n${line}`) } };
  return out('write', { want: { status: was, detailHas: line }, restoredTo: was, patch, before: current });
}

return err(422, 'command_unavailable', 'This action is not available yet');
