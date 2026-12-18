/**
 * Screens (v0.8: the weekly review, contract 1.7; v0.7: the evening review; v0.6: Today's briefing and Notifications). Pure functions: contract view models in, HTML strings out. Every interpolation is escaped (fix B2),
 * every number goes through num()/format helpers so null renders as unknown and 0 as 0 (fix B4), and no
 * narrative copy is invented here: labels come from the server (contract §3 Label, fix B6).
 * Widths are emitted as data-w and applied by app.js, so the markup needs no inline styles (strict CSP).
 */
import { esc, num, str, arr, obj, pct, hours, minutes, ratioPercent, date, when, NO_DATA } from './format.js';
import { icon } from './icons.js';
import { buildImportPrompt } from './importprompt.js';

// ---------- small parts ----------
export const badge = (text, tone = 'neutral') => (text === null || text === undefined || text === '' ? '' : `<span class="pill ${esc(tone)}">${esc(text)}</span>`);
const privateMark = r => (obj(r)?.private === true ? `<span class="pill private" title="Private record">${icon('lock', 12)} Private</span>` : '');
export const title = r => esc(str(obj(r)?.title) ?? 'Untitled');
const refLink = r => (obj(r) ? `${title(r)}${privateMark(r)}` : esc(NO_DATA));
const goalHref = id => `#goals/${encodeURIComponent(String(id ?? ''))}`;
const label = (v, fallback = NO_DATA) => esc(str(v) ?? fallback);
const btn = (labelHtml, action, cls = 'secondary', attrs = '') => `<button type="button" class="button ${cls}" data-action="${esc(action)}" ${attrs}>${labelHtml}</button>`;
const dataAttrs = o => Object.entries(o).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ');
const busyAttr = (ctx, id) => (ctx.busy(id) ? 'disabled aria-busy="true"' : '');
export const empty = (heading, body) => `<div class="empty-state">${icon('inbox', 30)}<h3>${esc(heading)}</h3>${body ? `<p>${esc(body)}</p>` : ''}</div>`;
const loading = what => `<div class="loading" role="status">${icon('clock', 16)} Loading ${esc(what)}…</div>`;
const pageHead = (eyebrow, heading, sub, actions = '') => `<div class="page-header"><div><div class="page-eyebrow">${esc(eyebrow)}</div><h1 tabindex="-1" id="page-title">${heading}</h1>${sub ? `<p class="lead">${sub}</p>` : ''}</div>${actions ? `<div class="header-actions">${actions}</div>` : ''}</div>`;

const STATUS_TONE = { Done: 'ok', Completed: 'ok', Achieved: 'ok', Active: 'ok', Applied: 'ok', 'In Progress': 'blue', Next: 'blue', Scheduled: 'blue', Incubating: 'warning', Blocked: 'red', Waiting: 'warning', Deferred: 'neutral', Inbox: 'warning' };
const statusBadge = s => badge(str(s) ?? 'Unknown', STATUS_TONE[s] || 'neutral');

/** Accessible bar from a known percentage (null → empty track and the fallback text). */
export function bar(percentValue, ariaLabel, tone = '') {
  const p = num(percentValue);
  const w = p === null ? 0 : Math.max(0, Math.min(100, p));
  return `<div class="progress-track" role="img" aria-label="${esc(ariaLabel)}"><div class="progress-fill ${esc(tone)}" data-w="${w}"></div></div>`;
}

/** Banner for stale data, warnings and records hidden for unknown sensitivity (contract §4, §13). */
export function envelopeNotes(env) {
  if (!obj(env)) return '';
  const out = [];
  if (env.stale === true) {
    const age = num(env.cacheAgeSeconds);
    out.push(`<div class="banner warn" role="status">${icon('clock', 15)} Showing data from ${esc(age === null ? 'earlier' : `${Math.max(1, Math.round(age / 60))} min ago`)}: the server couldn't refresh it.</div>`);
  }
  const hidden = num(obj(env.omitted)?.sensitivityUnknown);
  if (hidden) out.push(`<div class="banner" role="status">${icon('lock', 15)} ${esc(hidden)} record${hidden === 1 ? '' : 's'} hidden because ${hidden === 1 ? 'its' : 'their'} sensitivity couldn't be read.</div>`);
  for (const w of arr(env.warnings)) if (str(obj(w)?.message)) out.push(`<div class="banner" role="status">${icon('info', 15)} ${esc(w.message)}</div>`);
  return out.join('');
}

export function viewError(err, retryKey) {
  const msg = str(err?.message) || 'Something went wrong loading this.';
  const rid = str(err?.requestId);
  return `<div class="notice warn" role="alert">${icon('info', 18)}<div><strong>Couldn't load this</strong><p>${esc(msg)}</p>${rid ? `<p class="tiny muted">Request ${esc(rid)}</p>` : ''}<div class="row-actions">${btn('Try again', 'retry-view', 'secondary small', dataAttrs({ key: retryKey }))}</div></div></div>`;
}

/** Wraps a loaded view slot: loading, error, or content(env). */
function slot(v, what, retryKey, content) {
  if (!v || v.status === 'loading') return loading(what);
  if (v.status === 'error') return viewError(v.error, retryKey);
  return envelopeNotes(v.env) + content(v.env.data || {});
}

// ---------- scope track (contract §6.2 normative rendering rules) ----------
export function scopeTrack(scope, display) {
  const s = obj(scope);
  if (!s) return '';
  const banked = num(s.banked), prov = num(s.provisional), remaining = num(s.remaining), total = num(s.total);
  const labelText = str(s.label) ?? 'Scope';
  const done = (banked ?? 0) + (prov ?? 0);
  let track = num(obj(display)?.trackHours);
  const fixedScale = track !== null && track > 0;
  if (!fixedScale) track = total !== null && total > 0 ? total / 0.65 : null;   // first render rule: total / 0.65, no break mark
  if (track === null) {
    return `<div class="scope"><p class="scope-label">${esc(labelText)}</p>${str(s.note) ? `<p class="tiny muted">${esc(s.note)}</p>` : ''}</div>`;
  }
  const w = h => Math.max(0, Math.min(100, (h / track) * 100));
  let bw = w(banked ?? 0), pw = w(prov ?? 0);
  if (bw + pw > 100) { const k = 100 / (bw + pw); bw *= k; pw *= k; }
  // Segments narrower than about 8 px on a 400 px track are merged into their neighbour.
  if (pw > 0 && pw < 2) { bw += pw; pw = 0; }
  const doneW = bw + pw;
  const remW = remaining === null ? 0 : Math.min(100 - doneW, w(remaining));
  const overflows = fixedScale && remaining !== null && done + remaining > track + 1e-9;
  return `<div class="scope">
    <div class="track" role="img" aria-label="${esc(labelText)}">
      <div class="track-seg banked" data-w="${bw.toFixed(2)}"></div><div class="track-seg provisional" data-w="${pw.toFixed(2)}"></div><div class="track-seg remaining" data-w="${remW.toFixed(2)}"></div>
      ${overflows ? `<span class="track-break" aria-hidden="true">${icon('chevron', 12)}${icon('chevron', 12)}</span>` : ''}
    </div>
    <p class="scope-label">${esc(labelText)}</p>
    <details class="scope-numbers"><summary>Numbers</summary><dl class="kv">
      <dt>Banked</dt><dd>${esc(hours(banked))}</dd><dt>Done, not yet banked</dt><dd>${esc(hours(prov))}</dd>
      <dt>Obsolete</dt><dd>${esc(hours(num(s.obsolete)))}</dd><dt>To go</dt><dd>${esc(hours(remaining))}</dd><dt>Total estimated</dt><dd>${esc(hours(total))}</dd>
      ${num(s.unestimatedMilestones) ? `<dt>Not estimated</dt><dd>${esc(s.unestimatedMilestones)} milestone${s.unestimatedMilestones === 1 ? '' : 's'}</dd>` : ''}
    </dl></details>
    ${str(s.note) ? `<p class="tiny muted">${esc(s.note)}</p>` : ''}
  </div>`;
}

// ---------- tasks ----------
export function taskRow(t, ctx, { compact = false } = {}) {
  const r = obj(t?.ref) || {};
  const done = t?.status === 'Completed';
  const id = String(r.id ?? '');
  const can = done ? ctx.can('task.reopen') : ctx.can('task.complete');
  const intent = `${done ? 'task.reopen' : 'task.complete'}:${id}`;
  const check = can
    ? `<button type="button" class="check-task ${done ? 'checked' : ''}" data-action="${done ? 'task-reopen' : 'task-complete'}" ${dataAttrs({ id })} ${busyAttr(ctx, intent)} aria-label="${done ? 'Reopen' : 'Complete'}: ${title(r)}">${icon('check', 14)}</button>`
    : `<span class="check-task ${done ? 'checked' : ''}" aria-hidden="true">${done ? icon('check', 14) : ''}</span>`;
  const actual = num(t?.actualMinutes);
  const meta = [
    obj(t?.project) ? `<span>${title(t.project)}</span>` : '',
    `<span class="time-chip">${icon('clock', 12)} ${esc(minutes(t?.estMinutes, 'No estimate'))}</span>`,
    done ? `<span>${esc(actual === null ? 'Actual: not logged' : `Actual: ${minutes(actual)}`)}</span>` : '',
    str(t?.energy) ? `<span class="task-tag ${t.energy === 'Deep' ? 'deep' : ''}">${esc(t.energy)}</span>` : '',
    !compact && str(t?.scheduledFor) ? `<span>Scheduled ${esc(date(t.scheduledFor))}</span>` : '',
    !compact && str(t?.dueDate) ? `<span>Due ${esc(date(t.dueDate))}</span>` : '',
    arr(t?.blockedBy).length ? `<span class="task-tag warn">Blocked by ${esc(arr(t.blockedBy).map(b => str(b?.title) ?? 'a task').join(', '))}</span>` : '',
    !compact && num(t?.deferCount) ? `<span>Deferred ${esc(t.deferCount)}×</span>` : ''
  ].filter(Boolean).join('');
  return `<div class="task-row ${done ? 'completed' : ''}">${check}<div class="grow"><div class="task-title">${title(r)}${privateMark(r)}</div><div class="task-meta">${meta}</div></div>${compact ? '' : statusBadge(t?.status)}</div>`;
}

// ---------- Today ----------
// The briefing (contract 1.5) is stored at 06:30; a task finished since then shows its current status from today's task list.
function latestTask(t, state) {
  const id = obj(t?.ref)?.id;
  const now = arr(state.views['tasks:today']?.env?.data?.tasks).find(x => x?.ref?.id === id);
  return now || t;
}
const goalLine = g => (obj(g?.ref) ? `<p class="tiny muted goal-for">For <a class="inline-link" href="${esc(goalHref(g.ref.id))}">${title(g.ref)}</a>${privateMark(g.ref)}${str(g.health) ? ` · ${esc(g.health)}` : ''}</p>` : '');

function briefingMain(d, state, ctx) {
  if (!str(d.date)) return '';     // no briefing yet: the envelope's warning says so
  const top = arr(d.top), deferred = arr(d.deferred);
  const cap = obj(d.capacity) || {}, load = obj(d.load) || {};
  const topHtml = top.length
    ? `<ol class="top-list">${top.map(t => `<li class="top-item"><span class="rank" aria-hidden="true">${esc(num(t?.rank) ?? '')}</span><div class="grow">${taskRow(latestTask(t?.task, state), ctx, { compact: true })}${str(t?.reason) ? `<p class="reason">${esc(t.reason)}</p>` : ''}${goalLine(t?.goal)}</div></li>`).join('')}</ol>`
    : empty('Nothing fits today', 'No open task fits the time you have. The list below says why each one waits.');
  const plan = `<section class="card briefing"><div class="section-top"><h2 class="section-title">Today’s plan</h2>${d.source === 'code' ? badge('Planned by rules', 'neutral') : ''}</div>
    ${str(cap.label) ? `<p class="capacity">${icon('clock', 15)} ${esc(cap.label)}</p>` : ''}${str(load.label) ? `<p class="muted small-text">${esc(load.label)}</p>` : ''}
    ${topHtml}
    ${str(d.observation) ? `<div class="notice">${icon('sparkles', 18)}<p>${esc(d.observation)}</p></div>` : ''}</section>`;
  const later = deferred.length ? `<section class="card"><details class="deferred"><summary><span class="section-title">Not today</span> <span class="pill neutral">${esc(deferred.length)}</span></summary>
    <div class="focus-list">${deferred.map(x => `<div class="deferred-item"><div class="task-title">${title(x?.task?.ref)}${privateMark(x?.task?.ref)}</div><div class="task-meta">${badge(str(x?.reasonLabel), 'neutral')}<span class="time-chip">${icon('clock', 12)} ${esc(minutes(x?.task?.estMinutes, 'No estimate'))}</span></div>${str(x?.reason) ? `<p class="reason">${esc(x.reason)}</p>` : ''}</div>`).join('')}</div></details></section>` : '';
  return plan + later;
}

function briefingSide(d) {
  if (!str(d.date)) return '';
  const commits = arr(d.commitmentsDue), goals = arr(d.goals);
  const reward = obj(d.reward);
  return `${commits.length ? `<section class="card"><h2 class="section-title">Commitments due</h2><div class="focus-list">${commits.map(c => `<div><div class="task-title">${title(c?.ref)}${privateMark(c?.ref)}</div><p class="tiny muted">${label(c?.label)}</p></div>`).join('')}</div></section>` : ''}
    ${goals.length ? `<section class="card"><h2 class="section-title">Goals</h2><div class="focus-list">${goals.map(g => `<div><a class="inline-link strong" href="${esc(goalHref(obj(g?.ref)?.id))}">${title(g?.ref)}</a>${privateMark(g?.ref)}<p class="tiny muted">${label(g?.label)}</p></div>`).join('')}</div></section>` : ''}
    ${reward && str(reward.label) ? `<section class="card"><h2 class="section-title">Reward</h2><p class="small-text">${icon('gift', 15)} ${esc(reward.label)}${privateMark(reward)}</p></section>` : ''}`;
}

export function todayView(state, ctx) {
  const on = ctx.features.views.today === true;
  const tv = state.views['tasks:today'], dv = state.views.decisions, iv = state.views.inbox, bv = state.views.today;
  const brief = on && bv?.status === 'ready' ? obj(bv.env?.data) || {} : null;
  const topIds = new Set(arr(brief?.top).map(t => obj(t?.task?.ref)?.id).filter(Boolean));
  const main = on ? slot(bv, 'today’s briefing', 'today', d => briefingMain(d, state, ctx)) : '';
  const todayTasks = slot(tv, 'today’s tasks', 'tasks:today', d => {
    const list = arr(d.tasks).filter(t => t?.status !== 'Completed' && !topIds.has(t?.ref?.id));
    return list.length ? `<div class="focus-list">${list.map(t => taskRow(t, ctx, { compact: true })).join('')}</div>`
      : empty(topIds.size ? 'Nothing else scheduled' : 'Nothing scheduled for today', 'Tasks with today’s Scheduled For date appear here.');
  });
  const decisions = ctx.features.views.decisions ? slot(dv, 'decisions', 'decisions', d => {
    const waiting = arr(d.decisions).filter(x => x?.appliedState === 'awaiting_answer');
    return `<p class="big-number">${esc(waiting.length)}</p><p class="muted small-text">${waiting.length === 1 ? 'decision is' : 'decisions are'} waiting for your answer.</p>${waiting.length ? `<a class="text-link" href="#decisions">Review ${icon('arrow', 14)}</a>` : ''}`;
  }) : '';
  const inbox = ctx.features.views.inbox ? slot(iv, 'Inbox', 'inbox', d => {
    const n = num(d.needsYouCount);
    if (n === null) return '<p>Inbox count unavailable</p>';
    return `<p class="big-number">${esc(n)}</p><p class="muted small-text">Inbox ${n === 1 ? 'item needs' : 'items need'} you.</p>${n ? `<a class="text-link" href="#inbox">Open Inbox ${icon('arrow', 14)}</a>` : ''}`;
  }) : '';
  return `${pageHead('TODAY', 'Today', esc(ctx.longDate), ctx.can('capture.item') ? btn(`${icon('plus', 15)} Add`, 'capture', 'primary') : '')}
  <div class="two-columns"><div class="stack">
    ${main}
    <section class="card"><div class="section-top"><h2 class="section-title">${topIds.size ? 'Also scheduled for today' : 'Scheduled for today'}</h2><a class="text-link" href="#tasks">All tasks ${icon('arrow', 14)}</a></div>${todayTasks}</section>
    ${on ? '' : `<div class="notice">${icon('sun', 18)}<p>The morning briefing (capacity, top three, deferrals with reasons) arrives with Phase 5.</p></div>`}
  </div><div class="stack">
    ${decisions ? `<section class="card"><h2 class="section-title">Decisions</h2>${decisions}</section>` : ''}
    ${inbox ? `<section class="card"><h2 class="section-title">Inbox</h2>${inbox}</section>` : ''}
    ${brief ? briefingSide(brief) : ''}
  </div></div>`;
}

// ---------- Notifications (contract 1.5): the outbox, newest first ----------
const KIND_ICON = { briefing: 'sun', review: 'chart', blocking: 'shield', nudge: 'bell', system: 'info' };
const STATUS_PILL = { sent: 'ok', partial: 'warning', failed: 'red', held_quiet: 'neutral', held_budget: 'neutral', queued: 'neutral', sending: 'blue' };
export function pushPanel(ctx) {
  const p = ctx.push || {};
  const lines = {
    on: ['On for this device', 'Short alerts only ("Your briefing is ready"). Titles never travel in a notification.'],
    off: ['Off for this device', 'Turn on to get the 06:30 briefing alert here as well as by email.'],
    denied: ['Blocked in this browser', 'Notifications were refused for this app. Allow them in the device or browser settings, then come back.'],
    unsupported: ['Not supported here', 'This browser can’t receive push notifications. On iPhone or iPad, add the app to the Home Screen first and open it from there.'],
    unavailable: ['Not set up on the server yet', 'The server can’t send notifications yet. Check Notifications for delivery status.'],
    demo: ['Not in demo mode', 'Demo mode has no server to send from.'],
    checking: ['Checking…', '']
  };
  const [h, body] = lines[p.state] || lines.checking;
  const action = p.state === 'on' ? btn(`${icon('bell', 15)} Turn off`, 'push-off', 'secondary small', p.busy ? 'disabled aria-busy="true"' : '')
    : p.state === 'off' ? btn(`${icon('bell', 15)} Turn on`, 'push-on', 'primary small', p.busy ? 'disabled aria-busy="true"' : '') : '';
  return `<section class="card"><div class="section-top"><h2 class="section-title">Notifications on this device</h2>${action}</div><p class="small-text"><strong>${esc(h)}</strong></p>${body ? `<p class="tiny muted">${esc(body)}</p>` : ''}</section>`;
}
export function notificationsView(state, ctx) {
  const list = slot(state.views.notifications, 'notifications', 'notifications', d => {
    const items = arr(d.notifications);
    const quiet = str(d.quietUntil) ? `<div class="banner" role="status">${icon('clock', 15)} Quiet until ${esc(when(d.quietUntil))}: messages wait until then.</div>` : '';
    if (!items.length) return quiet + empty('Nothing sent yet', 'The 06:30 briefing and anything that needs you appear here.');
    return `${quiet}<div class="card flush">${items.map(n => `<a class="notification ${n?.read ? '' : 'unread'}" href="#${esc(str(n?.route) ?? 'today')}">
      <span class="notification-icon">${icon(KIND_ICON[n?.kind] || 'bell', 18)}</span>
      <span class="grow"><strong>${esc(str(n?.text) ?? 'Message')}</strong>${str(n?.subject) ? `<p>${esc(n.subject)}</p>` : ''}
      <small class="n-meta">${esc(when(n?.createdAt))} · ${esc(str(n?.statusLabel) ?? str(n?.status) ?? '')}${num(n?.privateOmitted) ? ` · email left out ${esc(n.privateOmitted)} private` : ''}</small></span>
      ${n?.status === 'failed' || n?.status === 'partial' ? badge(n.status === 'failed' ? 'Not delivered' : 'Partly sent', STATUS_PILL[n.status]) : ''}</a>${!n?.read && n?.id && ctx.can('notifications.markRead') ?
        btn('Mark read', 'notification-read', 'secondary small', dataAttrs({ id: n.id }) + ' ' + busyAttr(ctx, 'notifications.markRead:' + n.id)) : ''}`).join('')}</div>`;
  });
  return `${pageHead('NOTIFICATIONS', 'Notifications', 'What the Life OS has sent you in the last 30 days')}
  <div class="two-columns"><div class="stack">${list}</div><div class="stack">${pushPanel(ctx)}</div></div>`;
}

// ---------- Evening review (0.7.0, contract 1.6, Phase 6A) ----------
// One honest reason per task not done; Actual Minutes for what was. Answers are stored as given and counted when the
// day closes at 06:30. Copy comes from the server's labels; nothing is judged here.
function reviewTask(t, d, ctx) {
  const r = obj(t?.ref) || {};
  const id = str(r.id) || '';
  const done = t?.completed === true;
  const est = num(t?.estMinutes), act = num(t?.actualMinutes), defers = num(t?.deferCount) ?? 0;
  const meta = [str(t?.plannedLabel), est !== null ? `Estimate ${minutes(est)}` : 'No estimate', done && act !== null ? `Took ${minutes(act)}` : null].filter(Boolean).join(' · ');
  const intent = `review.answer:${id}`;
  const answers = t?.canAnswer && ctx.can('review.answer') ? `<div class="answer-row" role="group" aria-label="Why wasn’t it done: ${title(r)}">${arr(d.answers).map(a =>
    `<button type="button" class="chip ${t.answer === a?.value ? 'selected' : ''}" data-action="review-answer" ${dataAttrs({ id, answer: str(a?.value) || '', date: str(d.date) || '' })} aria-pressed="${t.answer === a?.value}" ${busyAttr(ctx, intent)}>${label(a?.label)}</button>`).join('')}</div>` : '';
  const doneBtn = !done && t?.cancelled !== true && ctx.can('task.complete') ? btn(`${icon('check', 14)} Done`, 'task-complete', 'secondary small', `${dataAttrs({ id })} ${busyAttr(ctx, `task.complete:${id}`)}`) : '';
  const logBtn = t?.needsMinutes && ctx.can('task.logMinutes') ? btn('Log minutes', 'log-minutes', 'secondary small', `${dataAttrs({ id })} ${busyAttr(ctx, `task.logMinutes:${id}`)}`) : '';
  const nudge = !done && defers >= 2 ? `<p class="tiny warn-text">Planned and not done ${esc(defers)} times before. Is the priority wrong, or is it being avoided?</p>` : '';
  const answered = !done && str(t?.answerLabel) && !(t?.canAnswer && ctx.can('review.answer')) ? `<p class="tiny muted">Answer: ${esc(t.answerLabel)}</p>` : '';
  return `<div class="review-item ${done ? 'done' : ''}">
    <div class="review-head"><span class="grow"><strong>${title(r)}</strong>${privateMark(r)}${done ? ` ${badge('Done', 'ok')}` : t?.cancelled ? ` ${badge('Cancelled')}` : ''}
      <small class="n-meta">${esc(meta)}</small></span><span class="row-actions">${doneBtn}${logBtn}</span></div>
    ${nudge}${answers}${answered}</div>`;
}

// ---------- Weekly review (0.8.0, contract 1.7, Phase 6B) ----------
// Every number was computed in code; the sentences are the Chief of Staff's (or the code's when source is "code").
function weeklyCard(w) {
  const n = obj(w.numbers) || {}, cls = obj(n.classes) || {}, nw = obj(n.nextWeek) || {}, dr = obj(n.drift) || {};
  const pills = [
    `${num(n.tasksCompleted) ?? 0} tasks done`, `${minutes(num(n.minutesLogged))} logged`, num(n.milestonesDone) ? `${n.milestonesDone} milestone${n.milestonesDone === 1 ? '' : 's'}` : null,
    num(nw.capacityMinutes) !== null ? `next week ${minutes(nw.capacityMinutes)} available, ${minutes((num(nw.plannedMinutes) ?? 0) + (num(nw.carriedMinutes) ?? 0))} on it` : null,
  ].filter(Boolean).map(t => badge(t)).join(' ');
  const reasons = ['failure', 'reprioritisation', 'badPlanning', 'avoidance', 'unreviewed'].filter(k => num(cls[k])).map(k =>
    `${({ failure: 'Failure', reprioritisation: 'Reprioritisation', badPlanning: 'Bad planning', avoidance: 'Avoidance', unreviewed: 'Unreviewed' })[k]} ${cls[k]}`).join(' · ');
  const refsLine = rs => (arr(rs).length ? ` <span class="tiny muted">(${arr(rs).map(r => `${title(r)}${obj(r)?.private ? ' 🔒' : ''}`).join(', ')})</span>` : '');
  const recs = arr(w.recommendations);
  const qa = arr(w.sections).map(s => `<details class="qa"><summary>${esc(num(s?.n) ?? '')}. ${label(s?.question)}</summary><p>${label(s?.answer, '')}</p>
    ${arr(s?.items).length ? `<ul class="qa-items">${arr(s.items).map(i => `<li>${title(i?.ref)}${privateMark(i?.ref)}${str(i?.reason) ? `: ${esc(i.reason)}` : ''}</li>`).join('')}</ul>` : ''}</details>`).join('');
  return `<section class="card weekly"><h2 class="section-title">Weekly review · ${esc(date(w.weekStart, '', { day: 'numeric', month: 'short' }))} to ${esc(date(w.weekEnd, '', { day: 'numeric', month: 'short' }))}</h2>
    ${str(w.lead) ? `<p class="lead-line">${esc(w.lead)}</p>` : ''}
    <div class="numbers">${pills}</div>
    ${reasons ? `<p class="tiny muted">Reasons this week: ${esc(reasons)}</p>` : ''}
    ${str(dr.note) ? `<p class="tiny muted">${esc(dr.note)}</p>` : ''}
    ${recs.length ? `<h3 class="tiny">For next week</h3><ol class="recs">${recs.map(r => `<li>${label(r?.text)}${refsLine(r?.refs)}</li>`).join('')}</ol>` : ''}
    ${qa}
    ${w.source === 'code' ? '<p class="tiny muted">Written from the numbers alone: the Chief of Staff could not be used this week.</p>' : ''}</section>`;
}

export function reviewsView(state, ctx) {
  const body = slot(state.views.reviews, 'the review', 'reviews', d => {
    const tasks = arr(d.tasks), c = obj(d.counts) || {};
    const open = tasks.filter(t => !t?.completed && !t?.cancelled), done = tasks.filter(t => t?.completed);
    const banner = d.state === 'not_ready'
      ? `<div class="banner" role="status">${icon('clock', 15)} The questions open at ${esc(str(d.opensAt) ?? '20:30')}. You can log minutes for finished tasks now.</div>`
      : d.state === 'closed' ? `<div class="banner" role="status">${icon('info', 15)} This day is closed and counted.</div>`
      : `<div class="banner" role="status">${icon('clock', 15)} ${num(c.toAnswer) ? `${esc(c.toAnswer)} to answer. ` : 'All answered. '}You can change an answer until ${esc(str(d.closesAt) ?? '06:30')}; unanswered tasks count as Unreviewed.</div>`;
    const wk = obj(d.weekly) ? weeklyCard(d.weekly) : '';
    if (!tasks.length) return wk + banner + empty('Nothing was planned for this day', 'Tasks scheduled or due on the day appear here.');
    const summary = `<p class="tiny muted">${esc(`${num(c.completed) ?? 0} of ${num(c.planned) ?? tasks.length} done${num(c.missingMinutes) ? ` · ${c.missingMinutes} without minutes` : ''}`)}</p>`;
    return `${wk}${banner}${summary}
      ${open.length ? `<section class="card"><h2 class="section-title">Not done</h2>${open.map(t => reviewTask(t, d, ctx)).join('')}</section>` : ''}
      ${done.length ? `<section class="card"><h2 class="section-title">Done</h2>${done.map(t => reviewTask(t, d, ctx)).join('')}</section>` : ''}`;
  });
  const d = state.views.reviews?.env?.data;
  const sub = str(d?.date) ? esc(`${date(d.date)}${d.date === d.today ? ' (today)' : ''}`) : 'What happened to the day’s plan';
  return `${pageHead('REVIEW', 'Evening review', sub)}<div class="stack">${body}</div>`;
}

// ---------- Goals ----------
function goalCard(g, ctx) {
  const r = obj(g?.ref) || {};
  const c = obj(g?.card) || {};
  const sec = obj(c.secondary);
  const health = obj(c.health);
  const lc = obj(c.lastChange);
  const plan = obj(c.planning);
  const planIntent = `goal.plan:${r.id}`;
  return `<article class="card goal-card">
    <div class="goal-top"><span class="page-eyebrow">${refLink(g?.area)}</span><span class="badges">${statusBadge(g?.status)}${privateMark(r)}</span></div>
    <h3><a class="goal-link" href="${esc(goalHref(r.id))}">${title(r)}</a></h3>
    ${str(obj(c.outcome)?.label) ? `<p class="outcome">${esc(c.outcome.label)}</p>` : ''}
    ${ctx.features.progress.scope && obj(c.scope) ? scopeTrack(c.scope, null) : ''}
    ${sec ? (sec.weightsValid === false ? `<p class="pill warning">${label(sec.label)}</p>` : `<div>${bar(sec.milestonePercent, str(sec.label) ?? 'Milestones', '')}<p class="tiny muted bar-caption">${label(sec.label)}</p></div>`) : ''}
    ${str(health?.label) ? `<p class="tiny muted">${esc(health.label)}</p>` : ''}
    ${lc ? `<p class="tiny ${lc.explained === false ? 'unexplained' : 'muted'}">${label(lc.label)}</p>` : ''}
    ${plan ? `<div class="planning"><p class="tiny muted">${plan.admissionReady ? 'Ready to activate' : `Not ready to activate${arr(plan.missing).length ? `: missing ${esc(arr(plan.missing).join(', '))}` : ''}`}</p>
      ${plan.canPlan === true && ctx.can('goal.plan') ? btn(`${icon('sparkles', 14)} Plan this goal`, 'goal-plan', 'secondary small', `${dataAttrs({ id: r.id })} ${busyAttr(ctx, planIntent)}`) : ''}</div>` : ''}
    <div class="goal-bottom"><span>${esc(str(g?.priority) ? `${g.priority} priority` : 'No priority')}</span><span>${esc(str(g?.targetDate) ? `Target ${date(g.targetDate)}` : 'No target date')}</span></div>
  </article>`;
}

export function goalsView(state, ctx) {
  const body = slot(state.views.goals, 'goals', 'goals', d => {
    const goals = arr(d.goals);
    return goals.length ? `<div class="item-grid">${goals.map(g => goalCard(g, ctx)).join('')}</div>` : empty('No open goals', 'Goals you add, or that come from your synced chats, appear here.');
  });
  const actions = (ctx.can('import.preview') && ctx.can('import.start') ? btn(`${icon('download', 15)} Import`, 'import', 'secondary') : '') +
    (ctx.can('capture.item') ? btn(`${icon('plus', 15)} Add`, 'capture', 'primary', dataAttrs({ ladder: 'GOAL' })) : '');
  return `${pageHead('GOALS', 'Goals', '', actions ? `<div class="row-actions">${actions}</div>` : '')}${body}`;
}

function milestoneRow(m, ctx) {
  const r = obj(m?.ref) || {};
  const cp = num(m?.completionPercent), td = num(m?.taskDerivedPercent);
  const b = obj(m?.banking);
  const useTd = ctx.can('milestone.useTaskDerived') && m?.status !== 'Done' && td !== null && td >= 0 && td <= 100 && td !== cp;
  const setC = ctx.can('milestone.setCompletion') && m?.status !== 'Done';
  const comp = ctx.can('milestone.complete') && m?.status !== 'Done';
  const reop = ctx.can('milestone.reopen') && m?.status === 'Done';
  return `<div class="milestone ${m?.status === 'Done' ? 'done' : ''}">
    <span class="milestone-icon">${icon(m?.status === 'Done' ? 'checkcircle' : 'clock', 19)}</span>
    <div class="grow">
      <div class="milestone-name">${esc(num(m?.sequence) ?? '')}${num(m?.sequence) !== null ? '. ' : ''}${title(r)}${privateMark(r)}${m?.rewardWorthy === true ? ' <span class="star" title="Reward-worthy" aria-label="Reward-worthy">★</span>' : ''}</div>
      <div class="milestone-progress">${statusBadge(m?.status)} Completion ${esc(pct(cp, 'not set'))} · Weight ${esc(num(m?.weight) ?? NO_DATA)} · Estimate ${esc(hours(m?.estHours, 'none'))}${str(m?.targetDate) ? ` · Target ${esc(date(m.targetDate))}` : ''}</div>
      <div class="tiny muted">Task-derived ${esc(td === null || td < 0 ? 'not available (no estimated tasks)' : pct(td))} (advisory)${m?.completionSource === 'disagrees' ? ' · differs from your Completion %' : ''}</div>
      ${b && str(b.check) ? `<div class="tiny warn-text">${esc(b.check)}</div>` : ''}
      ${b && b.state === 'banked' ? `<div class="tiny muted">Banked ${esc(hours(b.bankedHours))}${str(b.bankedOn) ? ` on ${esc(date(b.bankedOn))}` : ''}${num(b.obsoleteHours) ? ` · ${esc(hours(b.obsoleteHours))} obsolete` : ''}</div>` : ''}
      ${str(m?.definitionOfDone) ? `<div class="tiny muted">Done when: ${esc(m.definitionOfDone)}</div>` : ''}
      ${useTd || setC || comp || reop ? `<div class="row-actions">${useTd ? btn(`Use task-derived ${esc(pct(td))}`, 'ms-use-td', 'secondary small', `${dataAttrs({ id: r.id })} ${busyAttr(ctx, `milestone.useTaskDerived:${r.id}`)}`) : ''}${setC ? btn('Set completion', 'ms-set', 'ghost small', dataAttrs({ id: r.id })) : ''}${comp ? btn(`${icon('check', 13)} Complete`, 'ms-complete', 'secondary small', `${dataAttrs({ id: r.id })} ${busyAttr(ctx, `milestone.complete:${r.id}`)}`) : ''}${reop ? btn('Reopen', 'ms-reopen', 'ghost small', dataAttrs({ id: r.id })) : ''}</div>` : ''}
    </div>
    <div class="ms-bar">${bar(cp, `Completion ${pct(cp, 'not set')}`)}</div>
  </div>`;
}

export function goalDetailView(state, ctx, id) {
  const v = state.views[`goal:${id}`];
  const back = `<a class="button secondary" href="#goals">${icon('left', 14)} All goals</a>`;
  if (!v || v.status !== 'ready') return `${pageHead('GOALS', 'Goal', '', back)}${slot(v, 'goal', `goal:${id}`, () => '')}`;
  const d = v.env.data;
  const g = obj(d.goal) || {}, p = obj(d.progress) || {};
  const ms = obj(p.milestones) || {}, out = obj(p.outcome) || {}, eff = obj(p.effort), lc = obj(p.lastChange);
  const facts = [
    ['Status', str(g.status)], ['Area', str(obj(g.area)?.title)], ['Outcome type', str(g.outcomeType)], ['Metric', str(g.metric)],
    ['Baseline', num(g.baseline)], ['Target', num(g.target) === null ? null : `${g.target}${str(g.unit) ? ` ${g.unit}` : ''}`],
    ['Start date', str(g.startDate) ? date(g.startDate) : null], ['Target date', str(g.targetDate) ? date(g.targetDate) : null],
    ['Priority', str(g.priority)], ['Load type', str(g.loadType)]
  ];
  const plan = obj(d.planApproval);
  return `${pageHead(`GOALS · ${str(obj(g.area)?.title) ?? 'NO AREA'}`, `${title(g.ref)}${privateMark(g.ref)}`, '', back)}
  ${envelopeNotes(v.env)}
  <div class="two-columns"><div class="stack">
    <section class="card"><div class="section-top"><h2 class="section-title">Outcome</h2>${ctx.can('outcome.observe') && str(g.metric) ? btn('Record value', 'outcome-observe', 'secondary small', `${dataAttrs({ id: obj(g.ref)?.id })} ${busyAttr(ctx, `outcome.observe:${obj(g.ref)?.id}`)}`) : ''}</div><p class="outcome">${label(out.label)}</p>
      ${obj(out.observed) && str(out.observed.evidence) ? `<p class="tiny muted">Evidence: ${esc(out.observed.evidence)}${out.observed.verified === true ? ' · verified by a workflow' : ''}</p>` : ''}</section>
    ${ctx.features.progress.scope && obj(p.scope) ? `<section class="card"><h2 class="section-title">Estimated scope</h2>${scopeTrack(p.scope, p.display)}</section>` : ''}
    <section class="card"><div class="section-top"><h2 class="section-title">Milestones</h2>${ms.weightsValid === false ? badge(`Weights need fixing (sum ${num(ms.weightSum) ?? '?'})`, 'warning') : badge(`Milestones ${pct(ms.percent)}`, 'neutral')}</div>
      ${ms.weightsValid === false ? '' : bar(ms.percent, `Milestone progress ${pct(ms.percent)}`)}
      ${str(obj(ms.benchmark)?.label) ? `<p class="tiny muted bar-caption">${esc(ms.benchmark.label)}</p>` : ''}
      ${num(ms.variancePp) !== null || str(ms.health) ? `<p class="tiny muted">${num(ms.variancePp) !== null ? `Variance ${esc(ms.variancePp)} points` : ''}${str(ms.health) ? ` · ${esc(ms.health)}` : ''}${str(obj(ms.recovery)?.label) ? ` · To recover: ${esc(ms.recovery.label)}` : ''}</p>` : ''}
      <div class="milestones">${arr(d.milestones).length ? arr(d.milestones).map(m => milestoneRow(m, ctx)).join('') : empty('No milestones yet', 'Plan this goal to propose milestones for your approval.')}</div></section>
    <section class="card"><div class="section-top"><h2 class="section-title">Open tasks</h2><a class="text-link" href="#tasks">All tasks ${icon('arrow', 14)}</a></div>
      ${arr(d.openTasks).length ? `<div class="focus-list">${arr(d.openTasks).map(t => taskRow(t, ctx, { compact: true })).join('')}</div>` : empty('No open tasks', '')}</section>
  </div><aside class="stack">
    <section class="card"><h2 class="section-title">Details</h2><dl class="kv">${facts.map(([k, val]) => `<dt>${esc(k)}</dt><dd>${esc(val ?? NO_DATA)}</dd>`).join('')}</dl></section>
    ${eff ? `<section class="card"><h2 class="section-title">Effort</h2><p>${label(eff.label)}</p><p class="tiny muted">Logged on this goal's milestone tasks. Actual effort, not estimated scope.</p></section>` : ''}
    ${lc ? `<section class="card"><h2 class="section-title">Last change</h2><p class="${lc.explained === false ? 'unexplained' : ''}">${label(lc.label)}</p><p class="tiny muted">${esc(when(lc.occurredAt, ctx.tz))}</p></section>` : ''}
    ${arr(d.projects).length ? `<section class="card"><h2 class="section-title">Projects</h2><ul class="plain">${arr(d.projects).map(x => `<li>${refLink(x)}</li>`).join('')}</ul></section>` : ''}
    ${plan ? `<section class="card"><h2 class="section-title">Plan</h2><p>${title(plan.ref)}</p><p class="tiny muted">${esc(appliedLabel(plan.appliedState))}</p><a class="text-link" href="#decisions">Open in Decisions ${icon('arrow', 14)}</a></section>` : ''}
    ${ctx.can('goal.plan') && (arr(d.milestones).length === 0) && !plan ? `<section class="card"><h2 class="section-title">Plan</h2>${btn(`${icon('sparkles', 14)} Plan this goal`, 'goal-plan', 'primary full', `${dataAttrs({ id: obj(g.ref)?.id })} ${busyAttr(ctx, `goal.plan:${obj(g.ref)?.id}`)}`)}<p class="tiny muted">Writes a Plan Approval row for you to answer in Decisions.</p></section>` : ''}
  </aside></div>`;
}

// ---------- Projects & tasks ----------
const TASK_STATUSES = ['All', 'Inbox', 'Next', 'Scheduled', 'In Progress', 'Waiting', 'Deferred', 'Completed'];

function projectCard(p) {
  const pw = obj(p?.plannedWork) || {};
  const act = obj(p?.lastRecordedActivity) || {};
  const w = ratioPercent(pw.doneMinutes, pw.totalMinutes);
  return `<article class="card"><div class="goal-top">${statusBadge(p?.status)}${privateMark(p?.ref)}</div>
    <h3 class="project-title">${title(p?.ref)}</h3>
    ${obj(p?.goal) ? `<p class="tiny muted">Goal: <a class="text-link inline" href="${esc(goalHref(p.goal.id))}">${title(p.goal)}</a></p>` : ''}
    ${bar(w, str(pw.label) ?? 'Planned work', 'blue')}<p class="tiny muted bar-caption">${label(pw.label)}</p>
    <p class="tiny ${act.band === 'stalled' ? 'warn-text' : 'muted'}">${label(act.label, 'Last recorded activity: none')}</p>
    <p class="tiny muted">Next action: ${obj(p?.nextAction) ? title(p.nextAction) : 'none set'}</p></article>`;
}

export function tasksView(state, ctx) {
  const projects = ctx.features.views.projects ? slot(state.views.projects, 'projects', 'projects', d => {
    const list = arr(d.projects);
    return list.length ? `<div class="item-grid">${list.map(projectCard).join('')}</div>` : empty('No projects', '');
  }) : '';
  const tasks = slot(state.views.tasks, 'tasks', 'tasks', d => {
    const list = arr(d.tasks);
    return (list.length ? list.map(t => taskRow(t, ctx)).join('') : empty('No tasks here', state.taskFilter === 'All' ? '' : 'Try another status.'))
      + (str(d.nextCursor) ? `<div class="row-actions center">${btn('Load more', 'tasks-more', 'secondary small')}</div>` : '');
  });
  return `${pageHead('PROJECTS & TASKS', 'Projects & tasks', '', ctx.can('capture.item') ? btn(`${icon('plus', 15)} Add`, 'capture', 'primary', dataAttrs({ ladder: 'TASK' })) : '')}
  ${projects ? `<h2 class="section-title">Projects</h2>${projects}<p class="tiny muted section-gap">Planned work counts estimated minutes of finished tasks; 100 % of planned work is not the same as a finished project.</p>` : ''}
  <section class="card"><div class="section-top wrap"><h2 class="section-title">Tasks</h2><div class="inline-tabs" role="tablist">${TASK_STATUSES.map(s => `<button type="button" role="tab" aria-selected="${s === state.taskFilter}" class="tab ${s === state.taskFilter ? 'active' : ''}" data-action="task-filter" ${dataAttrs({ filter: s })}>${esc(s)}</button>`).join('')}</div></div>
  <div class="focus-list">${tasks}</div></section>`;
}

// ---------- Decisions ----------
export function appliedLabel(s) {
  return ({ awaiting_answer: 'Waiting for your answer', recorded: 'Answer recorded; the apply step will act on it', applied: 'Applied', apply_failed: 'The apply step failed' })[s] || 'State unknown';
}

function planBlock(plan) {
  const p = obj(plan);
  if (!p) return '';
  const rows = arr(p.milestones);
  return `<div class="plan"><div class="section-top"><strong class="small-text">Proposed milestones</strong>${badge(str(p.verdict), 'neutral')}</div>
    ${rows.length ? `<ol class="plan-list">${rows.map(m => `<li><span class="grow">${esc(str(m?.title) ?? 'Untitled')}</span><span class="tiny muted">${esc(hours(m?.estHours, 'no estimate'))}${num(m?.weight) !== null ? ` · weight ${esc(m.weight)}` : ''}${str(m?.targetDate) ? ` · ${esc(date(m.targetDate))}` : ''}</span></li>`).join('')}</ol>` : '<p class="tiny muted">No milestones listed.</p>'}</div>`;
}

/** The Area picker for capture and promote (contract 1.3: session.areas). Required: without an Area the server can't
 *  tell the new record's sensitivity, so the app would hide it. Private Areas are marked. */
function areaField(field, id, state, chosen) {
  const areas = arr(state.session?.areas).filter(a => str(a?.id) && str(a?.title));
  if (!areas.length) return `<p class="tiny muted">No Areas came from the server; refresh and try again.</p>`;
  return field(id, 'Area', `<select class="form-control" id="${id}" name="area" required><option value="" ${chosen ? '' : 'selected'} disabled>Choose an Area</option>${areas.map(a =>
    `<option value="${esc(a.id)}" ${chosen === a.id ? 'selected' : ''}>${esc(a.title)}${a.private === true ? ' (private)' : ''}</option>`).join('')}</select>`, 'Where it belongs. A private Area keeps it private.');
}

/** A recorded answer can be changed until something acts on it. Plan approvals are acted on within 15 minutes, so they can't. */
export const canRevise = (d, ctx) => ctx.can('decision.revise') && d?.appliedState === 'recorded' && d?.type !== 'Plan Approval' && str(obj(d?.answer)?.decision) !== null;

function decisionCard(d, ctx) {
  const r = obj(d?.ref) || {};
  const ans = obj(d?.answer) || {};
  const waiting = d?.appliedState === 'awaiting_answer';
  const affected = [...arr(obj(d?.affected)?.goals), ...arr(obj(d?.affected)?.projects)];
  return `<article class="card decision-card">
    <div class="priority-top">${badge(str(d?.severity), d?.severity === 'High' ? 'red' : 'warning')}${badge(str(d?.type), 'neutral')}${badge(num(d?.authorityLevel) !== null ? `Level ${d.authorityLevel}` : null, 'neutral')}${privateMark(r)}<span class="muted tiny push-right">${esc(date(d?.detected))}</span></div>
    <h3>${title(r)}</h3>
    ${affected.length ? `<p class="tiny muted">Affects: ${affected.map(refLink).join(', ')}</p>` : ''}
    <div class="recommendation"><strong>${icon('sparkles', 14)} Recommendation</strong><p class="pre">${label(d?.recommendation)}</p></div>
    <div class="small-text"><strong>Rationale</strong><p class="muted pre">${label(d?.rationale)}</p></div>
    ${str(d?.optionsAndCosts) ? `<div class="small-text section-gap"><strong>Options and costs</strong><p class="muted pre">${esc(d.optionsAndCosts)}</p></div>` : ''}
    ${arr(d?.competingItems).length ? `<p class="tiny muted section-gap">Competing: ${arr(d.competingItems).map(refLink).join(', ')}</p>` : ''}
    ${planBlock(d?.plan)}
    <div class="decision-buttons">${waiting && ctx.can('decision.answer') && arr(d?.allowedAnswers).length
      ? btn('Answer', 'decision-answer', 'primary small', `${dataAttrs({ id: r.id })} ${busyAttr(ctx, `decision.answer:${r.id}`)}`)
      : `${badge(appliedLabel(d?.appliedState), d?.appliedState === 'apply_failed' ? 'red' : 'neutral')}${str(ans.decision) ? `<span class="decision-status">You answered ${esc(ans.decision)}${str(ans.reasoning) ? `: ${esc(ans.reasoning)}` : ''}</span>` : ''}${canRevise(d, ctx) ? btn('Change answer', 'decision-revise', 'ghost small', `${dataAttrs({ id: r.id })} ${busyAttr(ctx, `decision.revise:${r.id}`)}`) : ''}`}</div>
  </article>`;
}

export function decisionsView(state, ctx) {
  const body = slot(state.views.decisions, 'decisions', 'decisions', d => {
    const list = arr(d.decisions);
    const sorted = [...list.filter(x => x?.appliedState === 'awaiting_answer'), ...list.filter(x => x?.appliedState !== 'awaiting_answer')];
    return sorted.length ? `<div class="stack">${sorted.map(x => decisionCard(x, ctx)).join('')}</div>` : empty('No decisions', 'When the system reaches a choice that is yours, it appears here.');
  });
  return `${pageHead('YOUR DECISIONS', 'Decisions', 'Nothing here changes until you answer. Answers are recorded, then the apply step acts on them.')}${body}`;
}

// ---------- Inbox ----------
function inboxItem(i, ctx) {
  const r = obj(i?.ref) || {};
  const id = r.id;
  const actions = [
    ctx.can('inbox.promote') ? btn('Promote', 'inbox-promote', 'primary small', `${dataAttrs({ id })} ${busyAttr(ctx, `inbox.promote:${id}`)}`) : '',
    ctx.can('inbox.clarify') ? btn('Clarify', 'inbox-clarify', 'secondary small', `${dataAttrs({ id })} ${busyAttr(ctx, `inbox.clarify:${id}`)}`) : '',
    ctx.can('inbox.defer') ? btn('Defer', 'inbox-defer', 'ghost small', `${dataAttrs({ id })} ${busyAttr(ctx, `inbox.defer:${id}`)}`) : '',
    ctx.can('inbox.discard') ? btn('Discard', 'inbox-discard', 'ghost small', `${dataAttrs({ id })} ${busyAttr(ctx, `inbox.discard:${id}`)}`) : ''
  ].join('');
  const conf = num(i?.confidence);
  return `<article class="card inbox-item ${i?.needsYou === true ? 'needs-you' : ''}">
    <div class="priority-top">${badge(str(i?.type), i?.needsYou === true ? 'warning' : 'neutral')}${i?.needsYou === true ? badge('Needs you', 'warning') : ''}${privateMark(r)}<span class="muted tiny push-right">${esc(date(i?.created))}</span></div>
    <h3>${title(r)}</h3>
    ${str(i?.detail) ? `<p class="muted small-text">${esc(i.detail)}</p>` : ''}
    ${str(i?.evidence) ? `<blockquote class="evidence">${esc(i.evidence)}</blockquote>` : ''}
    <p class="tiny muted">Suggested: ${esc(str(i?.suggestedAction) ?? 'none')}${obj(i?.suggestedArea) ? ` · ${title(i.suggestedArea)}` : ''} · Mentioned in ${esc(num(i?.mentionCount) ?? NO_DATA)} chat${num(i?.mentionCount) === 1 ? '' : 's'}${conf !== null ? ` · Confidence ${esc(Math.round(conf * 100))} %` : ''}</p>
    ${str(i?.promotionSignal) ? `<p class="tiny warn-text">${esc(i.promotionSignal)}</p>` : ''}
    ${obj(i?.sourceConversation) ? `<p class="tiny muted">From: ${title(i.sourceConversation)}</p>` : ''}
    ${actions ? `<div class="decision-buttons">${actions}</div>` : ''}
  </article>`;
}

export function inboxView(state, ctx) {
  const body = slot(state.views.inbox, 'Inbox', 'inbox', d => {
    const items = arr(d.items);
    return items.length ? `<div class="stack">${items.map(i => inboxItem(i, ctx)).join('')}</div>` : empty('Inbox is clear', 'Captures from your synced chats that need sorting appear here.');
  });
  return `${pageHead('CAPTURE', 'Inbox', 'Things from your chats the system couldn’t file on its own.')}${body}`;
}

// ---------- Phase-gated ----------
export function phaseView(heading, phase, what) {
  return `${pageHead('COMING LATER', esc(heading), '')}${empty(`Arrives with ${phase}`, what)}`;
}

// ---------- Modals ----------
export function modalView(m, state, ctx) {
  if (!m) return '';
  let heading = '', body = '';
  const field = (id, lbl, control, hint = '') => `<div class="form-field"><label class="form-label" for="${id}">${lbl}</label>${control}${hint ? `<div class="form-hint" id="${id}-hint">${hint}</div>` : ''}</div>`;
  const err = m.error ? `<div class="notice warn" role="alert">${icon('info', 16)}<p>${esc(m.error)}</p></div>` : '';
  const submit = (text, intent) => `<div class="modal-actions"><button type="button" class="button secondary" data-action="modal-close">Cancel</button><button type="submit" class="button primary" ${busyAttr(ctx, intent)}>${text}</button></div>`;

  if (m.type === 'task-complete') {
    heading = 'Complete task';
    body = `<form data-form="task-complete" ${dataAttrs({ id: m.id })}><p><strong>${esc(m.title)}</strong></p>
      ${field('actual-minutes', 'Actual minutes (optional)', `<input class="form-control" id="actual-minutes" name="actualMinutes" type="number" inputmode="numeric" min="0" max="1440" step="1" aria-describedby="actual-minutes-hint" value="${esc(m.values?.actualMinutes ?? '')}">`,
        'Leave empty if you didn’t track it. 0 is a real answer.')}${err}${submit('Complete', `task.complete:${m.id}`)}</form>`;
  } else if (m.type === 'log-minutes') {
    heading = 'Log minutes';
    body = `<form data-form="log-minutes" ${dataAttrs({ id: m.id })}><p><strong>${esc(m.title)}</strong></p>
      ${field('log-minutes-input', 'Actual minutes', `<input class="form-control" id="log-minutes-input" name="actualMinutes" type="number" inputmode="numeric" min="0" max="1440" step="1" required aria-describedby="log-minutes-input-hint" value="${esc(m.values?.actualMinutes ?? '')}">`,
        'How long it really took. Estimates are compared with this; nothing is changed automatically.')}${err}${submit('Save', `task.logMinutes:${m.id}`)}</form>`;
  } else if (m.type === 'decision-answer') {
    const d = arr(state.views.decisions?.env?.data?.decisions).find(x => x?.ref?.id === m.id) || {};
    heading = 'Answer';
    const answers = arr(d.allowedAnswers);
    body = `<form data-form="decision-answer" ${dataAttrs({ id: m.id })}><p><strong>${title(d.ref)}</strong></p>
      <fieldset class="form-field"><legend class="form-label">Your decision</legend>${answers.map((a, i) => `<label class="radio"><input type="radio" name="decision" value="${esc(a)}" ${m.values?.decision === a || (!m.values?.decision && i === 0) ? 'checked' : ''}> ${esc(a)}</label>`).join('')}</fieldset>
      ${field('reasoning', 'Your reasoning', `<textarea class="form-control" id="reasoning" name="reasoning" rows="4" maxlength="2000" aria-describedby="reasoning-hint">${esc(m.values?.reasoning ?? '')}</textarea>`,
        'Required for Modified and Rejected all. It teaches the system what you value.')}
      ${d.type === 'Plan Approval' ? `<p class="tiny muted">Accepted creates exactly what the plan lists. Modified sends your change back for a revised plan.</p>` : ''}${err}${submit('Record answer', `decision.answer:${m.id}`)}</form>`;
  } else if (m.type === 'capture') {
    heading = 'Add';
    const ladders = [['GOAL', 'Goal'], ['PROJECT', 'Project'], ['TASK', 'Task'], ['IDEA', 'Idea']];
    body = `<form data-form="capture"><p>It goes through the reconciler: duplicates are matched, and new goals start Incubating. Ideas go to your Inbox.</p>
      ${field('cap-ladder', 'What is it?', `<select class="form-control" id="cap-ladder" name="ladder">${ladders.map(([v, t]) => `<option value="${v}" ${(m.values?.ladder || m.ladder || 'TASK') === v ? 'selected' : ''}>${t}</option>`).join('')}</select>`)}
      ${field('cap-title', 'Title', `<input class="form-control" id="cap-title" name="title" required maxlength="180" value="${esc(m.values?.title ?? '')}">`)}
      ${areaField(field, 'cap-area', state, m.values?.area ?? null)}
      ${field('cap-why', 'Why it matters (optional)', `<textarea class="form-control" id="cap-why" name="why" rows="3" maxlength="500">${esc(m.values?.why ?? '')}</textarea>`)}
      ${err}${submit('Add', 'capture.item:new')}</form>`;
  } else if (m.type === 'ms-set') {
    heading = 'Set completion';
    body = `<form data-form="ms-set" ${dataAttrs({ id: m.id })}><p><strong>${esc(m.title)}</strong> · now ${esc(pct(m.current, 'not set'))}</p>
      ${field('ms-percent', 'Completion % (0–99)', `<input class="form-control" id="ms-percent" name="percent" type="number" min="0" max="99" step="0.5" required value="${esc(m.values?.percent ?? '')}">`, '100 % is set by completing the milestone, which banks its hours.')}
      ${field('ms-reason', 'Reason', `<textarea class="form-control" id="ms-reason" name="reason" rows="3" maxlength="500">${esc(m.values?.reason ?? '')}</textarea>`, 'Required when lowering it.')}
      ${err}${submit('Save', `milestone.setCompletion:${m.id}`)}</form>`;
  } else if (m.type === 'decision-revise') {
    const d = arr(state.views.decisions?.env?.data?.decisions).find(x => x?.ref?.id === m.id) || {};
    const ans = obj(d.answer) || {};
    heading = 'Change answer';
    const answers = arr(d.allowedAnswers);
    const chosen = m.values?.decision || ans.decision;
    body = `<form data-form="decision-revise" ${dataAttrs({ id: m.id })}><p><strong>${title(d.ref)}</strong></p>
      <p class="small-text muted">You answered ${esc(str(ans.decision) ?? NO_DATA)}${str(ans.reasoning) ? `: ${esc(ans.reasoning)}` : ''}</p>
      <fieldset class="form-field"><legend class="form-label">New answer</legend>${answers.map(a => `<label class="radio"><input type="radio" name="decision" value="${esc(a)}" ${chosen === a ? 'checked' : ''}> ${esc(a)}</label>`).join('')}</fieldset>
      ${field('rv-reasoning', 'Why are you changing it?', `<textarea class="form-control" id="rv-reasoning" name="reasoning" rows="4" required maxlength="2000" aria-describedby="rv-reasoning-hint">${esc(m.values?.reasoning ?? '')}</textarea>`,
        'Required. Your earlier answer and reasoning stay in the row.')}
      ${err}${submit('Change answer', `decision.revise:${m.id}`)}</form>`;
  } else if (m.type === 'ms-complete') {
    heading = 'Complete milestone';
    const est = num(m.estHours);
    body = `<form data-form="ms-complete" ${dataAttrs({ id: m.id })}><p><strong>${esc(m.title)}</strong></p>
      <p>${est === null ? 'Sets it Done at 100 %. It has no estimate, so no hours are banked.' : `Sets it Done at 100 % and banks its estimate of ${esc(hours(est))} as work completed.`}</p>
      <p class="tiny muted">You can reopen it later; the banked hours are kept until it is completed again.</p>
      ${err}${submit('Complete', `milestone.complete:${m.id}`)}</form>`;
  } else if (m.type === 'ms-reopen') {
    heading = 'Reopen milestone';
    body = `<form data-form="ms-reopen" ${dataAttrs({ id: m.id })}><p><strong>${esc(m.title)}</strong></p>
      ${field('ro-percent', 'Completion % now (0–99)', `<input class="form-control" id="ro-percent" name="percent" type="number" min="0" max="99" step="0.5" required value="${esc(m.values?.percent ?? '')}">`, 'How much of it is really done.')}
      ${field('ro-reason', 'Why reopen it?', `<textarea class="form-control" id="ro-reason" name="reason" rows="3" required maxlength="500">${esc(m.values?.reason ?? '')}</textarea>`, 'Required. Kept in the progress history.')}
      ${err}${submit('Reopen', `milestone.reopen:${m.id}`)}</form>`;
  } else if (m.type === 'outcome-observe') {
    heading = 'Record value';
    body = `<form data-form="outcome-observe" ${dataAttrs({ id: m.id })}><p><strong>${esc(m.metric ?? 'Outcome')}</strong>${str(m.unit) ? ` (${esc(m.unit)})` : ''}</p>
      ${m.current ? `<p class="small-text muted">Now: ${esc(m.current)}</p>` : ''}
      ${field('ob-value', 'Value', `<input class="form-control" id="ob-value" name="value" type="number" inputmode="decimal" min="0" step="any" required value="${esc(m.values?.value ?? '')}">`)}
      ${field('ob-date', 'Observed on', `<input class="form-control" id="ob-date" name="observedOn" type="date" required max="${esc(m.today)}" value="${esc(m.values?.observedOn ?? m.today)}">`, 'No later than today.')}
      ${field('ob-evidence', 'How do you know?', `<textarea class="form-control" id="ob-evidence" name="evidence" rows="3" required maxlength="2000">${esc(m.values?.evidence ?? '')}</textarea>`, 'Required: what you counted or checked.')}
      ${err}${submit('Record', `outcome.observe:${m.id}`)}</form>`;
  } else if (m.type === 'inbox-promote') {
    heading = 'Promote';
    body = `<form data-form="inbox-promote" ${dataAttrs({ id: m.id })}><p><strong>${esc(m.title)}</strong></p>
      ${field('pr-ladder', 'Promote to', `<select class="form-control" id="pr-ladder" name="ladder">${[['TASK', 'Task'], ['PROJECT', 'Project'], ['GOAL', 'Goal']].map(([v, t]) => `<option value="${v}" ${(m.values?.ladder || 'TASK') === v ? 'selected' : ''}>${t}</option>`).join('')}</select>`)}
      ${areaField(field, 'pr-area', state, m.values?.area ?? m.area ?? null)}
      ${err}${submit('Promote', `inbox.promote:${m.id}`)}</form>`;
  } else if (m.type === 'inbox-clarify') {
    heading = 'Clarify';
    body = `<form data-form="inbox-clarify" ${dataAttrs({ id: m.id })}><p><strong>${esc(m.title)}</strong></p>
      ${field('cl-note', 'What is it?', `<textarea class="form-control" id="cl-note" name="note" rows="3" required maxlength="500">${esc(m.values?.note ?? '')}</textarea>`, 'The reconciler files it again with your note.')}
      ${err}${submit('Send', `inbox.clarify:${m.id}`)}</form>`;
  } else if (m.type === 'import' && m.stage !== 'preview') {
    heading = 'Import from another AI';
    const apps = ['ChatGPT', 'Claude', 'Gemini', 'Other'];
    const app = m.values?.app || m.app || 'ChatGPT';
    const areas = arr(state.session?.areas).map(a => str(a?.title)).filter(Boolean);
    const prompt = buildImportPrompt({ today: m.today, app, areas });
    body = `<form data-form="import-read"><ol class="steps small-text">
        <li>Open the chat whose goals you want here, in ${esc(app === 'Other' ? 'its app' : app)}.</li>
        <li>Copy this prompt and send it in that chat as a new message.</li>
        <li>Copy the JSON block it sends back, paste it below, and tap Read.</li></ol>
      ${field('im-app', 'Where is the chat?', `<select class="form-control" id="im-app" name="app" data-action-change="import-app">${apps.map(a => `<option value="${a}" ${app === a ? 'selected' : ''}>${a}</option>`).join('')}</select>`)}
      ${field('im-prompt', 'The prompt', `<textarea class="form-control mono" id="im-prompt" rows="6" readonly>${esc(prompt)}</textarea>`, 'Only your Area names go into it: nothing else from the Life OS.')}
      <div class="row-actions">${btn(`${icon('list', 15)} Copy the prompt`, 'import-copy', 'secondary')}</div>
      ${field('im-text', 'Paste the answer here', `<textarea class="form-control mono" id="im-text" name="text" rows="8" required maxlength="50000" placeholder="{ &quot;format&quot;: &quot;lifeos.import.v1&quot;, … }">${esc(m.values?.text ?? '')}</textarea>`)}
      ${field('im-label', 'Name for this import (optional)', `<input class="form-control" id="im-label" name="label" maxlength="120" value="${esc(m.values?.label ?? '')}" placeholder="e.g. ChatGPT — £100k plan">`)}
      ${err}${submit('Read', 'import.preview')}</form>`;
  } else if (m.type === 'import') {
    heading = 'Check before importing';
    const p = obj(m.preview) || {};
    const items = arr(p.items);
    const areas = arr(state.session?.areas).filter(a => str(a?.id) && str(a?.title));
    const areaName = id => (areas.find(a => a.id === id) || {}).title || null;
    const sel = (key, chosen) => `<select class="form-control compact" name="area:${esc(key)}" aria-label="Area"><option value="" ${chosen ? '' : 'selected'}>Choose an Area</option>${areas.map(a =>
      `<option value="${esc(a.id)}" ${chosen === a.id ? 'selected' : ''}>${esc(a.title)}${a.private === true ? ' (private)' : ''}</option>`).join('')}</select>`;
    const KIND = { goal: 'Goal', project: 'Project', task: 'Task', decision: 'Decision', commitment: 'Commitment', idea: 'Idea' };
    const row = x => {
      const ch = obj(m.choices?.[x.key]) || {};
      const inc = m.include ? arr(m.include).includes(x.key) : x.include === true;
      const primary = ch.primary !== undefined ? ch.primary : obj(x.area)?.primary || null;
      const d = obj(x.details) || {};
      const money = /^[£$€]$/.test(str(d.unit) || '');
      const amt = v => (v === null || v === undefined ? '' : money ? `${d.unit}${Number(v).toLocaleString('en-GB')}` : `${Number(v).toLocaleString('en-GB')}${d.unit ? ` ${d.unit}` : ''}`);
      const facts = x.kind === 'goal' ? [d.metric ? `${d.metric}${d.target !== null && d.target !== undefined ? `: target ${amt(d.target)}` : ''}` : '',
        d.current !== null && d.current !== undefined ? `now ${amt(d.current)}` : '', d.targetDate ? `by ${d.targetDate}${d.targetDateSetBy === 'assistant' ? ' (the assistant\'s date)' : ''}` : '',
        d.doneSoFar ? `${d.doneSoFar} done before` : ''].filter(Boolean).join(' · ') : '';
      const area = x.kind === 'goal' || x.needsArea ? sel(x.key, primary)
        : `<span class="tiny muted">${x.parentKey ? 'Same Area as above' : primary ? esc(areaName(primary) || '') : ''}</span>`;
      return `<li class="import-item${x.locked ? ' locked' : ''}${x.parentKey ? ' child' : ''}"><label class="check"><input type="checkbox" name="inc" value="${esc(x.key)}" ${inc && !x.locked ? 'checked' : ''} ${x.locked ? 'disabled' : ''}>
        <span><span class="eyebrow">${esc(KIND[x.kind] || x.kind)}</span> <strong>${esc(x.title)}</strong><br><span class="small-text">${esc(x.note)}</span>${facts ? `<br><span class="tiny muted">${esc(facts)}</span>` : ''}</span></label>
        ${x.locked ? '' : `<div class="import-area">${area}</div>`}</li>`;
    };
    const dup = obj(p.duplicate);
    body = `<form data-form="import-start"><p><strong>${esc(str(p.label) ?? 'Import')}</strong>${str(p.summary) ? `<br><span class="small-text muted">${esc(p.summary)}</span>` : ''}</p>
      ${dup ? `<div class="notice warn" role="status">${icon('info', 16)}<p>Already imported${str(dup.on) ? ` on ${esc(dup.on)}` : ''}. Importing it again is refused; <a href="${esc(str(dup.url) ?? '#')}" target="_blank" rel="noopener">open that import</a>.</p></div>` : ''}
      ${arr(m.warnings).filter(w => !/^Already imported/.test(w)).map(w => `<p class="tiny muted">${esc(w)}</p>`).join('')}
      <p class="small-text">Tick what to bring in. Goals arrive Incubating; a plan goes to Decisions for your approval; nothing becomes Active.</p>
      <ul class="import-list">${items.map(row).join('')}</ul>
      ${err}<div class="modal-actions"><button type="button" class="button secondary" data-action="import-back">Back</button><button type="submit" class="button primary" ${dup ? 'disabled' : ''} ${busyAttr(ctx, 'import.start')}>Import</button></div></form>`;
  } else if (m.type === 'confirm') {
    heading = m.heading || 'Confirm';
    body = `<form data-form="confirm"><p>${esc(m.message)}</p>${err}${submit(esc(m.confirmLabel || 'Continue'), m.intent || '')}</form>`;
  } else if (m.type === 'more') {
    heading = 'More';
    body = `<nav class="mobile-more" aria-label="All sections">${arr(m.items).map(n => `<a class="nav-link" href="#${esc(n.id)}">${icon(n.icon, 19)} ${esc(n.label)}</a>`).join('')}<button type="button" class="nav-link" data-action="settings">${icon('sliders', 19)} Settings</button></nav>`;
  } else if (m.type === 'install') {
    heading = 'Install Future Self';
    body = `<div class="review-list"><div class="review-item"><h4>iPhone or iPad</h4><p>In Safari: Share → Add to Home Screen. Open it from the Home Screen.</p></div>
      <div class="review-item"><h4>Android, Windows or Mac</h4><p>Chrome or Edge: the install icon in the address bar, or the menu → Install app.</p></div></div>
      <p class="tiny muted">Tailscale must be connected for the app to load your data.</p>`;
  } else if (m.type === 'settings') {
    heading = 'Settings';
    body = `<dl class="kv"><dt>Mode</dt><dd>${ctx.mode === 'demo' ? 'Demo: synthetic data in this browser' : 'Connected to the Life OS gateway'}</dd>
      <dt>Signed in as</dt><dd>${esc(str(obj(state.session?.user)?.login) ?? NO_DATA)}</dd><dt>App version</dt><dd>${esc(ctx.clientVersion)}</dd>
      <dt>API contract</dt><dd>${esc(str(obj(state.session?.server)?.contract) ?? NO_DATA)}</dd></dl>
      <p class="tiny muted">No Life OS data is stored on this device: every screen is loaded fresh from the server.</p>
      ${ctx.features.push ? pushPanel(ctx) : ''}
      <div class="modal-actions left">${btn(`${icon('bell', 16)} Test notifications on this device`, 'test-push', 'secondary')}${btn(`${icon('download', 16)} Install`, 'install', 'secondary')}</div>
      ${ctx.mode === 'demo' ? `<div class="modal-actions">${btn(`${icon('reset', 16)} Reset demo data`, 'demo-reset', 'danger')}</div>` : ''}`;
  }
  return `<div class="modal-backdrop" data-action="backdrop"><div class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-head"><h2 id="modal-title">${esc(heading)}</h2><button type="button" class="icon-btn" data-action="modal-close" aria-label="Close">${icon('x', 20)}</button></div>${body}</div></div>`;
}

// ---------- full-screen states ----------
export function connectionView(kind, err) {
  const map = {
    not_on_tailnet: ['Connect Tailscale', 'Future Self is only reachable on your tailnet. Turn Tailscale on for this device, then try again.'],
    not_owner: ["This account can't open Future Self", "This device is signed in to Tailscale with an account that isn't the owner's."],
    outdated: ['Update Future Self', 'This copy of the app is older than the server. Reload to get the new version.'],
    failed: ["Couldn't reach Future Self", 'The server didn’t answer. Check Tailscale and try again.']
  };
  const [h, p] = map[kind] || map.failed;
  return `<div class="connect"><div class="card connect-card" role="alert">${icon(kind === 'outdated' ? 'download' : 'shield', 30)}<h1 id="page-title" tabindex="-1">${esc(h)}</h1><p>${esc(p)}</p>${str(err?.requestId) ? `<p class="tiny muted">Request ${esc(err.requestId)}</p>` : ''}
    <div class="row-actions center">${kind === 'outdated' ? btn('Reload', 'reload', 'primary') : btn('Try again', 'reconnect', 'primary')}</div></div></div>`;
}
