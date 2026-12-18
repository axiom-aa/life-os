// api-command · Finish (PWA P2a, P2b, 0.3.0, P2c, P2d). Builds the command result (contract §12) or error (§14): { viaWebhook, status, body }.
// Reached from Route (invalid), Plan (stop) or Read back (after a write or a skip). `applied`/`recorded` only when the
// read-back shows every field asked for; otherwise `unverified`, so the app never shows success it can't prove.
const R = $('Route').first().json;
const ran = n => { try { return $(n).isExecuted === true; } catch (e) { return false; } };
const respond = (status, body) => [{ json: { viaWebhook: R.viaWebhook, status, body } }];
const withId = b => (b.error ? { error: { ...b.error, requestId: R.requestId } } : { ...b, requestId: R.requestId });
if (R.ok && R.route === 'markRead') {
  const r = $input.first().json || {};
  if (r.error) return respond(503, withId({ error: { code: 'upstream_unavailable', message: 'Could not update notification', retryable: true } }));
  if (!r.id) return respond(404, withId({ error: { code: 'not_found', message: 'Notification unavailable', retryable: false } }));
  if (r.id !== R.notificationId || !r.read_at) return respond(503, withId({ error: { code: 'upstream_unavailable', message: 'Read state unconfirmed', retryable: true } }));
  return respond(200, withId({ status: 'applied', verified: true, verifiedWhat: 'Notification marked read',
    command: R.command, events: [], warnings: [], replayed: false, entity: null, next: null }));
}
// ---- review.answer (Phase 6A): "Review answer" updated lifeos.review_items, or found nothing it may change
if (R.ok && R.route === 'review') {
  const r = (ran('Review answer') ? $('Review answer').first().json : null) || { error: 'not run' };
  if (r.error) return respond(503, withId({ error: { code: 'upstream_unavailable', message: 'The answer could not be saved just now', field: null, current: null, retryable: true } }));
  const u = typeof r.updated === 'string' ? JSON.parse(r.updated) : r.updated;
  if (!r.found) return respond(404, withId({ error: { code: 'not_found', message: 'This task is not in that day’s review', field: 'taskId', current: null, retryable: false } }));
  if (r.closed) return respond(409, withId({ error: { code: 'stale', message: 'That day’s review has closed', field: 'date', current: null, retryable: false } }));
  if (!u || u.answer !== R.answer) return respond(503, withId({ error: { code: 'upstream_unavailable', message: 'Answer unconfirmed', field: null, current: null, retryable: true } }));
  const LABEL = { out_of_time: 'Ran out of time', more_important: 'Something more important came up', bigger: 'Turned out bigger', avoiding: 'Avoiding it' };
  return respond(200, withId({ status: 'recorded', verified: true, verifiedWhat: `Answer saved: ${LABEL[u.answer]}`,
    command: R.command, events: [], warnings: [], replayed: r.same === true, entity: null,
    next: 'Counted when the day closes at 06:30. You can change it until then.' }));
}
if (!R.ok) return respond(R.status, withId({ error: R.error }));

// ---- capture.item / inbox.promote: the reconciler's answer, then any follow-up writes (contract §12)
const selOf = p => (p && p.type === 'select' ? (p.select ? p.select.name : null) : undefined);
if (R.route === 'reconcile') {
  const B = ran('Build reconcile input') ? $('Build reconcile input').first().json : null;
  if (!B) return respond(503, withId({ error: { code: 'upstream_unavailable', message: 'Notion could not be read just now', field: null, current: null, retryable: true } }));
  if (B.action === 'stop') return respond(B.status, withId(B.body));
  const A = ran('After reconcile') ? $('After reconcile').first().json : null;
  if (!A) return respond(503, withId({ error: { code: 'upstream_unavailable', message: 'The reconciler could not be reached. Nothing was confirmed; try again.', field: null, current: null, retryable: true } }));
  const extra = [];
  if (A.followups && A.followups.length) {
    const got = ran('Follow-up write') ? $('Follow-up write').all().map(i => i.json || {}) : [];
    A.followups.forEach((f, i) => {
      const r = got[i] || {};
      const ok = f.expect.trashed ? (r.object === 'page' && (r.in_trash === true || r.archived === true))
        : (r.object === 'page' && selOf((r.properties || {})[f.expect.prop]) === f.expect.value);
      if (!ok && A.onFail && A.onFail[f.key]) extra.push(A.onFail[f.key]);
    });
  }
  if (A.error) return respond(A.http, withId({ error: { ...A.error, message: [A.error.message, ...extra].join(' ') } }));
  return respond(A.http, withId({ ...A.result, warnings: [...(A.result.warnings || []), ...extra] }));
}

// ---- import.preview / import.start (P2d): the preview, or the import queued with its record as entity
if (R.route === 'import') {
  const ok503 = m => respond(503, withId({ error: { code: 'upstream_unavailable', message: m, field: null, current: null, retryable: true } }));
  const K = ran('Import check') ? $('Import check').first().json : null;
  if (!K) return ok503('The answer could not be read just now');
  if (K.action === 'stop') return respond(K.status, withId(K.body));
  const P = ran('Import plan') ? $('Import plan').first().json : null;
  if (!P) return ok503('Notion could not be read just now');
  if (P.action === 'stop') return respond(P.status, withId(P.body));
  const I = ran('Import call') ? $('Import call').first().json : null;
  if (!I || !I.ok) return ok503(`The import could not be recorded${I && I.why ? ` (${String(I.why).slice(0, 120)})` : ''}. Nothing was imported; try again.`);
  const st = ran('Start import') ? ($('Start import').first().json || {}) : { error: 'not started' };
  if (st.error) {
    const why = String((st.error && (st.error.message || st.error.description)) || st.error || '').slice(0, 160);
    return respond(503, withId({ error: { code: 'upstream_unavailable', message: `The import is recorded but could not be started${why ? ` (${why})` : ''}. Open its page in Notion, or try again later.`,
      field: null, current: null, retryable: false } }));
  }
  const n = P.job.count, plans = P.job.goals.filter(g => g.plan).length;
  return respond(202, withId({ status: 'queued', verified: false, verifiedWhat: null,
    next: `Importing ${n} item${n === 1 ? '' : 's'}: duplicates are matched first (about 10 seconds each)` +
      (plans ? `, then ${plans === 1 ? 'the plan is' : `${plans} plans are`} drafted for your approval in Decisions (a few minutes each)` : '') +
      '. The results go on the import page.',
    entity: I.entity, events: [], warnings: [], replayed: false }));
}

// ---- goal.plan: queued (the plan arrives in Decisions), or answered at once by Plan check
if (R.route === 'plan') {
  const C = ran('Plan check') ? $('Plan check').first().json : null;
  if (!C) return respond(503, withId({ error: { code: 'upstream_unavailable', message: 'Notion could not be read just now', field: null, current: null, retryable: true } }));
  if (C.action === 'stop') return respond(C.http, withId(C.result ? C.result : { error: C.error }));
  const st = ran('Start planning') ? ($('Start planning').first().json || {}) : { error: 'not started' };
  if (st.error) {
    try { const sd = $getWorkflowStaticData('global'); if (sd.planning) delete sd.planning[C.key]; } catch (e) { /* test runs */ }
    const why = String((st.error && (st.error.message || st.error.description)) || st.error || '').slice(0, 200);
    return respond(503, withId({ error: { code: 'upstream_unavailable', message: `The planner could not be started${why ? ` (${why})` : ''}. Nothing was queued; try again.`, field: null, current: null, retryable: true } }));
  }
  return respond(202, withId({ status: 'queued', verified: false, verifiedWhat: null,
    next: 'The planner is drafting milestones and tasks (one AI call, usually 2 to 5 minutes). The plan appears in Decisions for your approval; nothing is created until you accept it.',
    entity: C.entity, events: [], warnings: [], replayed: false }));
}

// ---- Milestone and outcome commands: sub_scope_command's result → contract §12 result or §14 error
if (R.route === 'scope') {
  const s = ran('Scope command') ? ($('Scope command').first().json || {}) : {};
  const errorOut = (http, code, message, extra = {}) => respond(http, withId({ error: { code, message, field: null, current: null, retryable: http === 503, ...extra } }));
  const first = w => { const t = String(w || '').trim(); return t ? t[0].toUpperCase() + t.slice(1) : ''; };
  const ws = Array.isArray(s.warnings) ? s.warnings : [];
  if (!s || typeof s.status !== 'string' || s.error) return errorOut(503, 'upstream_unavailable', 'The progress step could not be reached. Nothing was confirmed; try again.');
  if (s.status === 'conflict') return errorOut(409, 'stale', 'This changed since you opened it', { current: s.current || null });
  if (s.status === 'rejected') {
    const http = { not_found: 404, invalid_args: 400, reason_required: 422, validation_failed: 422, command_unavailable: 422 }[s.code] || 422;
    // The progress step explains refusals in developer terms ("args.observedOn must be…"); the app shows this text.
    const PLAIN = [[/observedOn/, "The date can't be later than today"], [/args\.(percent|completionPercent)/, 'Completion must be from 0 to 99 %'],
      [/evidence/, 'Say how you know: evidence is required'], [/args\.value/, 'The value must be 0 or more'],
      [/estHours|args\.hours|bankedHours/, 'Hours must be above 0'], [/uuid|Id must/, 'That record could not be found']];
    const plain = w => { for (const [re, t] of PLAIN) if (re.test(String(w || ''))) return t; return null; };
    const message = s.code === 'reason_required' ? 'Say why: a reason is needed for this change'
      : s.code === 'not_found' ? 'That record no longer exists'
      : s.code === 'invalid_args' ? (plain(ws[0]) || 'Check the values and try again')
      : first(ws[0]) || 'This change was refused';
    return errorOut(http, s.code || 'validation_failed', message);
  }
  if (s.status === 'failed') return errorOut(503, 'upstream_unavailable', s.code === 'schema_mismatch' ? "Notion's layout has changed; the change was not made" : 'Notion could not be reached. Nothing was confirmed; try again.');
  if (!['applied', 'recorded', 'unverified'].includes(s.status)) return errorOut(503, 'upstream_unavailable', 'The progress step gave an unexpected answer');
  // Warnings are codes from the progress step; the app shows them, so say them in words.
  const WORDS = { no_change: 'This was already the case; nothing was changed', history_not_recorded: "Saved, but not yet added to the progress history; tonight's check will record it",
    not_banked_no_estimate: 'Done, but no hours were banked because the milestone has no estimate', replay_check_unavailable: null };
  const warnings = [];
  for (const w of ws) {
    if (/^replayed/.test(w)) { warnings.push('This was already done; nothing was changed'); continue; }
    if (w in WORDS) { if (WORDS[w]) warnings.push(WORDS[w]); continue; }
    if (/^read_back_failed|^notion_write_failed/.test(w)) { warnings.push('The change could not be read back'); continue; }
  }
  const e = s.entity && s.entity.id ? { id: s.entity.id, title: s.entity.title || null, url: s.entity.url || null, private: true } : null;   // sensitivity not read here: fail closed
  return respond(200, withId({ status: s.status, verified: s.status !== 'unverified' && s.verified === true, verifiedWhat: s.status === 'unverified' ? null : (s.verifiedWhat || null),
    next: s.status === 'unverified' ? 'Refresh to see what Notion holds now.' : (s.next || null), entity: e,
    events: Array.isArray(s.events) ? s.events.map(String) : [], warnings: [...new Set(warnings)], replayed: false }));
}
const plan = ran('Plan') ? $('Plan').first().json : null;
if (!plan) return respond(503, withId({ error: { code: 'upstream_unavailable', message: 'Notion could not be read just now', field: null, current: null, retryable: true } }));
if (plan.action === 'stop') return respond(plan.status, withId(plan.body));

function readProp(p) {
  if (!p || typeof p !== 'object') return undefined;
  switch (p.type) {
    case 'number': return p.number;
    case 'select': return p.select ? p.select.name : null;
    case 'rich_text': return (p.rich_text || []).map(t => t.plain_text || '').join('');
    default: return null;
  }
}
const fmtMin = m => { const h = Math.floor(m / 60), r = m % 60; return h && r ? `${h} h ${r} min` : h ? `${h} h` : `${r} min`; };
const result = (status, verified, verifiedWhat, next, warnings = []) =>
  ({ status, verified, verifiedWhat, next, entity: plan.entity, events: [], warnings, replayed: false });

// The write itself
let written = plan.action === 'skip';
const warnings = plan.note === 'already' ? ['This was already done; nothing was changed'] : [];
if (plan.action === 'write') {
  const w = ran('Write') ? ($('Write').first().json || {}) : {};
  if (w.error || w.object === 'error' || w.object !== 'page') {
    // Notion refused or did not answer: nothing (or not all) was written. Safe to retry with the same key.
    return respond(503, withId({ error: { code: 'upstream_unavailable', message: "Notion didn't accept the change. Nothing was confirmed; try again.", field: null, current: null, retryable: true } }));
  }
  written = true;
}
// Read back
const rb = ran('Read back') ? ($('Read back').first().json || {}) : {};
const P = rb.object === 'page' ? (rb.properties || {}) : null;
const v = n => { const x = P ? readProp(P[n]) : undefined; return x === undefined ? null : x; };
const want = plan.want || {};

if (R.command === 'task.logMinutes') {
  const am = v('Actual Minutes');
  const got = typeof am === 'number' ? Math.round(am) : null;
  if (!P || got !== want.actualMinutes) return respond(200, withId(result('unverified', false, null, 'Refresh to see what Notion holds now.', [P ? `Notion reads ${got === null ? 'no minutes' : fmtMin(got)}` : 'The change could not be read back'])));
  return respond(200, withId(result('applied', true, `${fmtMin(got)} logged`, null, warnings)));
}
if (R.command === 'task.complete' || R.command === 'task.reopen') {
  const am = v('Actual Minutes');
  const got = { status: v('Status'), actualMinutes: typeof am === 'number' ? Math.round(am) : null };
  const ok = P && got.status === want.status && got.actualMinutes === want.actualMinutes;
  if (!ok) return respond(200, withId(result('unverified', false, null, 'Refresh to see what Notion holds now.', [P ? `Notion reads ${got.status}` : 'The change could not be read back'])));
  const what = `Task reads ${got.status}${R.command === 'task.complete' && got.actualMinutes !== null ? `, ${fmtMin(got.actualMinutes)} logged` : ''}`;
  return respond(200, withId(result('applied', true, what, null, warnings)));
}

if (R.command === 'decision.answer') {
  const got = { status: v('Status'), decision: v('Your Decision'), reasoning: (v('Your Reasoning') || '').trim() || null };
  const ok = P && got.status === 'Decided' && got.decision === want.decision && got.reasoning === want.reasoning;
  if (!ok) return respond(200, withId(result('unverified', false, null, 'Refresh to see what Notion holds now.', [P ? `Notion reads ${got.status}${got.decision ? `, ${got.decision}` : ''}` : 'The answer could not be read back'])));
  const next = plan.type === 'Plan Approval'
    ? (got.decision === 'Accepted' ? 'The plan is applied within 15 minutes; this row then reads Applied.'
      : got.decision === 'Modified' ? 'A revised plan comes back for approval within 15 minutes.'
      : 'The plan is closed within 15 minutes; nothing is created.')
    : 'Stored. Acting on this kind of decision arrives with Phase 7.';
  return respond(200, withId(result('recorded', true, `Decision reads Decided: ${got.decision}${got.reasoning ? ', with your reasoning' : ''}`, next, warnings)));
}
if (R.command === 'decision.revise') {
  const got = { status: v('Status'), decision: v('Your Decision'), reasoning: (v('Your Reasoning') || '').trim() };
  const ok = P && got.status === 'Decided' && got.decision === want.decision && got.reasoning.startsWith(want.reasoningStarts);
  if (!ok) return respond(200, withId(result('unverified', false, null, 'Refresh to see what Notion holds now.', [P ? `Notion reads ${got.status}${got.decision ? `, ${got.decision}` : ''}` : 'The answer could not be read back'])));
  const from = plan.previous && plan.previous !== got.decision ? ` (was ${plan.previous})` : '';
  return respond(200, withId(result('recorded', true, `Decision reads Decided: ${got.decision}${from}, with your reasoning; the earlier answer is kept in the row`, 'Stored. Acting on this kind of decision arrives with Phase 7.', warnings)));
}

if (R.command.startsWith('inbox.')) {
  const got = { status: v('Status'), detail: v('Detail') || '' };
  const ok = P && got.status === want.status && (!want.detailHas || got.detail.includes(want.detailHas));
  if (!ok) return respond(200, withId(result('unverified', false, null, 'Refresh to see what Notion holds now.', [P ? `Notion reads ${got.status}` : 'The change could not be read back'])));
  const what = R.command === 'inbox.clarify' ? 'Item reads Reviewed, with your clarification in its detail'
    : R.command === 'inbox.restore' ? `Item reads ${got.status} again`
    : `Item reads ${got.status}; its earlier status is noted in its detail${R.reason ? ', with your reason' : ''}`;
  const next = R.command === 'inbox.clarify' ? 'Promote it when you are ready; the reconciler will read your note then.' : null;
  return respond(200, withId(result('applied', true, what, next, warnings)));
}
return respond(422, withId({ error: { code: 'command_unavailable', message: 'This action is not available yet', field: null, current: null, retryable: false } }));
