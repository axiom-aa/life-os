/**
 * Future Self PWA v0.8 — wiring (0.8: the weekly review, and Refresh reloads the session too; 0.7: the evening review;
 * 0.6: Today's briefing, Notifications, push on this device). The shell is drawn once; only the page, nav counts, modal and toasts re-render
 * (fix I6). Each view loads on its own, so one failure never blanks the others (contract §3.2).
 */
import { APP_CONFIG } from './config.js';
import { icon } from './icons.js';
import { createApiClient, ApiError } from './api.js';
import { createDemoClient } from './demo.js';
import { createIntents } from './intent.js';
import { esc, num, str, arr, obj, localToday, longDate } from './format.js';
import * as V from './views.js';

const demo = APP_CONFIG.mode !== 'api';
const client = demo ? createDemoClient() : createApiClient();
const intents = createIntents(client);
const app = document.getElementById('app');

const state = { session: null, views: {}, route: { name: 'today', id: null }, taskFilter: 'All', modal: null, connection: null, push: { state: 'checking', busy: false } };
let opener = null;          // element that opened the modal, for focus return
let lastRouteKey = null;

// ---------- context for views ----------
function features() {
  const f = obj(state.session?.features) || {};
  return { views: obj(f.views) || {}, progress: obj(f.progress) || {}, commands: arr(f.commands), push: f.push === true, companion: f.companion === true };
}
function ctx() {
  const f = features();
  const tz = str(obj(state.session?.server)?.timezone) || APP_CONFIG.timezone;
  return { mode: demo ? 'demo' : 'api', features: f, tz, push: state.push, longDate: longDate(tz), clientVersion: APP_CONFIG.clientVersion,
    can: c => f.commands.includes(c), busy: id => intents.busy(id) };
}
const today = () => localToday(ctx().tz);

// ---------- navigation ----------
function navItems() {
  const f = features().views;
  return [
    { id: 'today', label: 'Today', icon: 'home', on: true },
    { id: 'goals', label: 'Goals', icon: 'target', on: f.goals === true },
    { id: 'tasks', label: 'Projects & tasks', icon: 'list', on: f.tasks === true },
    { id: 'decisions', label: 'Decisions', icon: 'shield', on: f.decisions === true },
    { id: 'inbox', label: 'Inbox', icon: 'inbox', on: f.inbox === true },
    { id: 'notifications', label: 'Notifications', icon: 'bell', on: f.notifications === true },
    { id: 'reviews', label: 'Reviews', icon: 'chart', on: f.reviews === true },
    { id: 'rewards', label: 'Rewards', icon: 'gift', on: f.rewards === true },
    { id: 'chat', label: 'Future Self', icon: 'message', on: features().companion }
  ].filter(n => n.on);
}
function counts() {
  const d = state.views.decisions?.env?.data;
  const i = state.views.inbox?.env?.data;
  return {
    decisions: d ? arr(d.decisions).filter(x => x?.appliedState === 'awaiting_answer').length : 0,
    inbox: i ? num(i.needsYouCount) ?? 0 : 0
  };
}
function parseRoute() {
  const [name, id] = (location.hash.slice(1) || 'today').split('/');
  const known = ['today', 'goals', 'tasks', 'decisions', 'inbox', 'notifications', 'reviews', 'rewards', 'chat'];
  return { name: known.includes(name) ? name : 'today', id: name === 'goals' && id ? decodeURIComponent(id) : null };
}

// ---------- shell ----------
function shell() {
  const s = state.session;
  const who = str(obj(s?.user)?.displayName) || str(obj(s?.user)?.login) || '';
  return `<div class="shell">
    <aside class="sidebar"><div class="brand"><div class="brand-mark">${icon('sparkles', 22)}</div><div class="brand-copy"><strong>Future Self</strong><span>Life OS</span></div></div>
      <nav aria-label="Main navigation" id="nav"></nav>
      <div class="sidebar-bottom"><div class="mode-box ${demo ? 'demo' : ''}">${icon(demo ? 'info' : 'shield', 17)}<div><strong>${demo ? 'Demo mode' : 'Connected'}</strong><p>${demo ? 'Synthetic data in this browser only' : 'Tailnet only · nothing stored on this device'}</p></div></div>
        <div class="account"><div class="avatar">${esc((who[0] || '?').toUpperCase())}</div><div><strong>${esc(who)}</strong><small>${esc(str(obj(s?.user)?.login) || '')}</small></div>
        <button type="button" class="icon-btn" data-action="settings" aria-label="Settings" title="Settings">${icon('sliders', 17)}</button></div></div></aside>
    <main class="workspace"><header class="topbar"><div class="topbar-left"><div class="mobile-header">${icon('sparkles', 19)} <strong>Future Self</strong></div><span class="desktop-top-date">${esc(longDate(ctx().tz))}</span></div>
      <div class="topbar-right">${demo ? V.badge('DEMO', 'warning') : ''}<button type="button" class="icon-btn" data-action="refresh" aria-label="Refresh" title="Refresh">${icon('reset', 18)}</button>
      <button type="button" class="icon-btn" data-action="settings" aria-label="Settings" title="Settings">${icon('sliders', 18)}</button></div></header>
      <div id="update-root"></div><div class="page" id="page"></div>
      <div class="footer-note">Future Self ${esc(APP_CONFIG.clientVersion)} · ${demo ? 'Demo: synthetic data, nothing leaves this browser' : 'Life OS data is read live and never stored on this device'}</div></main>
    <nav class="mobile-nav" aria-label="Mobile navigation" id="mobile-nav"></nav>
    <div id="modal-root"></div><div id="toast-root" class="toast-root" role="status" aria-live="polite"></div></div>`;
}

function renderNav() {
  const c = counts();
  const items = navItems();
  const count = id => (id === 'decisions' && c.decisions ? `<span class="count">${esc(c.decisions)}</span>` : id === 'inbox' && c.inbox ? `<span class="count">${esc(c.inbox)}</span>` : '');
  const nav = document.getElementById('nav');
  if (nav) nav.innerHTML = items.map(n => `<a class="nav-link ${state.route.name === n.id ? 'active' : ''}" href="#${n.id}" ${state.route.name === n.id ? 'aria-current="page"' : ''}>${icon(n.icon, 18)}<span>${esc(n.label)}</span>${count(n.id)}</a>`).join('');
  const mob = document.getElementById('mobile-nav');
  if (mob) {
    const main = items.filter(n => ['today', 'goals', 'tasks', 'decisions'].includes(n.id));
    const more = !main.some(n => n.id === state.route.name);
    mob.innerHTML = main.map(n => `<a class="${state.route.name === n.id ? 'active' : ''}" href="#${n.id}" ${state.route.name === n.id ? 'aria-current="page"' : ''}>${icon(n.icon, 21)}<span>${esc(n.id === 'tasks' ? 'Tasks' : n.label)}</span>${count(n.id)}</a>`).join('')
      + `<button type="button" data-action="more" class="${more ? 'active' : ''}">${icon('menu', 21)}<span>More</span>${c.inbox && !main.some(n => n.id === 'inbox') ? '<span class="count dot"></span>' : ''}</button>`;
  }
}

/** Applies data-w widths (keeps markup free of inline styles for a strict CSP). */
function applyWidths(root) {
  for (const el of root.querySelectorAll('[data-w]')) {
    const w = Number(el.dataset.w);
    el.style.width = `${Number.isFinite(w) ? Math.max(0, Math.min(100, w)) : 0}%`;
  }
}

function pageHtml() {
  const c = ctx(), f = c.features.views, r = state.route;
  switch (r.name) {
    case 'goals': if (!f.goals) break; return r.id ? (f.goalDetail ? V.goalDetailView(state, c, r.id) : V.phaseView('Goal detail', 'a later release', '')) : V.goalsView(state, c);
    case 'tasks': if (!f.tasks) break; return V.tasksView(state, c);
    case 'decisions': if (!f.decisions) break; return V.decisionsView(state, c);
    case 'inbox': if (!f.inbox) break; return V.inboxView(state, c);
    case 'notifications': if (!f.notifications) break; return V.notificationsView(state, c);
    case 'reviews': return f.reviews ? V.reviewsView(state, c) : V.phaseView('Reviews', 'Phase 6', 'End-of-day check-ins per task, with minutes, and the weekly review.');
    case 'rewards': return V.phaseView('Rewards', 'Phase 7', 'Rewards attached to milestones and goals.');
    case 'chat': return V.phaseView('Future Self', 'Phase 9a', 'Conversation with Future Self, with its own private memory.');
    default: return V.todayView(state, c);
  }
  return V.phaseView('Not available', 'a later phase', 'This section is not switched on for your account yet.');
}

function renderPage() {
  const page = document.getElementById('page');
  if (!page) return;
  const active = document.activeElement;
  const focusKey = active && page.contains(active) ? [active.dataset?.action, active.dataset?.id, active.dataset?.filter, active.getAttribute('href')].join('|') : null;
  page.innerHTML = pageHtml();
  applyWidths(page);
  const routeKey = `${state.route.name}/${state.route.id || ''}`;
  if (routeKey !== lastRouteKey) {
    lastRouteKey = routeKey;
    if (!state.modal) document.getElementById('page-title')?.focus({ preventScroll: true });
  } else if (focusKey) {
    // Put focus back on the same control after a re-render.
    const again = [...page.querySelectorAll('[data-action],[href]')].find(el => [el.dataset?.action, el.dataset?.id, el.dataset?.filter, el.getAttribute('href')].join('|') === focusKey);
    again?.focus({ preventScroll: true });
  }
  renderNav();
}

function renderModal() {
  const root = document.getElementById('modal-root');
  if (!root) return;
  const wasOpen = root.firstElementChild !== null;
  const active = document.activeElement;
  const activeName = active && root.contains(active) ? active.name || active.id : null;
  root.innerHTML = V.modalView(state.modal, state, ctx());
  if (!state.modal) { if (wasOpen) restoreFocus(); return; }
  const target = (activeName && root.querySelector(`[name="${CSS.escape(activeName)}"],#${CSS.escape(activeName)}`))
    || root.querySelector('[role="alert"]') && root.querySelector('input,textarea,select')
    || root.querySelector('input:not([type=hidden]),textarea,select,button[type=submit]')
    || root.querySelector('.modal button');
  if (!wasOpen || activeName || state.modal.error) target?.focus();
}

function restoreFocus() {
  if (opener && document.contains(opener)) { opener.focus(); opener = null; return; }
  if (opener?.dataset) {
    const again = document.querySelector(`[data-action="${CSS.escape(opener.dataset.action || '')}"][data-id="${CSS.escape(opener.dataset.id || '')}"]`);
    if (again) { again.focus(); opener = null; return; }
  }
  opener = null;
  document.getElementById('page-title')?.focus({ preventScroll: true });
}

function render() {
  if (state.connection) { app.innerHTML = V.connectionView(state.connection.kind, state.connection.error); document.getElementById('page-title')?.focus(); return; }
  if (!document.getElementById('page')) app.innerHTML = shell();
  renderPage();
  renderModal();
}

// ---------- toasts ----------
function toast(message, { error = false, action = null, actionLabel = null, actionId = null } = {}) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  root.innerHTML = `<div class="toast ${error ? 'error' : ''}"><span>${esc(message)}</span>${action ? `<button type="button" class="button small secondary" data-action="${esc(action)}"${actionId ? ` data-id="${esc(actionId)}"` : ''}>${esc(actionLabel)}</button>` : ''}</div>`;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { root.innerHTML = ''; }, error || action ? 9000 : 5500);
}

// ---------- loading ----------
async function load(key, fn) {
  const prev = state.views[key];
  if (!prev || prev.status === 'error') state.views[key] = { status: 'loading' };
  render();
  try {
    const env = await fn();
    state.views[key] = { status: 'ready', env };
  } catch (err) {
    if (err instanceof ApiError && err.connection) { state.connection = { kind: err.connection, error: err }; render(); return; }
    state.views[key] = prev?.status === 'ready' ? { ...prev, refreshError: err } : { status: 'error', error: err };
    if (prev?.status === 'ready') toast(`Couldn't refresh: ${err.message}`, { error: true });
  }
  render();
}

const LOADERS = {
  'tasks:today': () => client.read('views/tasks', { scheduledFor: today() }),
  goals: () => client.read('views/goals'),
  tasks: () => client.read('views/tasks', state.taskFilter === 'All' ? {} : { status: state.taskFilter }),
  projects: () => client.read('views/projects'),
  decisions: () => client.read('views/decisions'),
  inbox: () => client.read('views/inbox'),
  today: () => client.read('views/today'),
  notifications: () => client.read('views/notifications'),
  reviews: () => client.read('views/reviews')
};
function loaderFor(key) {
  if (key.startsWith('goal:')) { const id = key.slice(5); return () => client.read(`views/goals/${id}`); }
  return LOADERS[key];
}
function keysForRoute() {
  const f = features().views, r = state.route;
  const keys = [];
  if (r.name === 'today') { if (f.today) keys.push('today'); keys.push('tasks:today'); if (f.decisions) keys.push('decisions'); if (f.inbox) keys.push('inbox'); }
  if (r.name === 'notifications' && f.notifications) keys.push('notifications');
  if (r.name === 'reviews' && f.reviews) keys.push('reviews');
  if (r.name === 'goals' && f.goals) keys.push(r.id ? `goal:${r.id}` : 'goals');
  if (r.name === 'tasks' && f.tasks) { keys.push('tasks'); if (f.projects) keys.push('projects'); }
  if (r.name === 'decisions' && f.decisions) keys.push('decisions');
  if (r.name === 'inbox' && f.inbox) { keys.push('inbox'); }
  // Nav badges: decisions and inbox counts, loaded quietly once.
  if (f.decisions && !state.views.decisions) keys.push('decisions');
  if (f.inbox && !state.views.inbox) keys.push('inbox');
  return [...new Set(keys)];
}
function loadRoute({ force = false } = {}) {
  const runs = [];
  for (const k of keysForRoute()) if (force || !state.views[k] || state.views[k].status !== 'loading') runs.push(load(k, loaderFor(k)));
  return Promise.all(runs);
}

// ---------- commands ----------
function find(kind, id) {
  if (kind === 'task') {
    for (const v of [state.views['tasks:today'], ...Object.values(state.views)]) {
      const d = v?.env?.data;
      const hit = [...arr(d?.tasks), ...arr(d?.openTasks), ...arr(d?.top).map(x => x?.task), ...arr(d?.deferred).map(x => x?.task)].find(t => t?.ref?.id === id);
      if (hit) return hit;
    }
  }
  if (kind === 'decision') return arr(state.views.decisions?.env?.data?.decisions).find(x => x?.ref?.id === id);
  if (kind === 'inbox') return arr(state.views.inbox?.env?.data?.items).find(x => x?.ref?.id === id);
  if (kind === 'milestone') {
    for (const [k, v] of Object.entries(state.views)) if (k.startsWith('goal:')) { const m = arr(v?.env?.data?.milestones).find(x => x?.ref?.id === id); if (m) return m; }
  }
  return null;
}

function invalidateAll() {
  for (const k of Object.keys(state.views)) if (state.views[k]?.status === 'ready') state.views[k] = { ...state.views[k], stale: true };
  return loadRoute({ force: true });
}

/** The Refresh button (0.8.0): re-reads /session first, so a screen switched on since the app opened appears
 *  without restarting it, then reloads the current screen. The button spins until both are done. */
let refreshing = false;
function setRefreshBusy(on) {
  for (const b of document.querySelectorAll('[data-action="refresh"]')) { b.classList.toggle('spinning', on); if (on) b.setAttribute('aria-busy', 'true'); else b.removeAttribute('aria-busy'); }
}
async function refreshAll() {
  if (refreshing) return;
  refreshing = true; setRefreshBusy(true);
  try {
    try {
      state.session = await client.session();
    } catch (err) {
      if (err instanceof ApiError && err.connection) { state.connection = { kind: err.connection, error: err }; render(); return; }
      toast(`Couldn't refresh the session: ${err?.message || 'unknown error'}`, { error: true });
    }
    await invalidateAll();
    const failed = keysForRoute().some(k => state.views[k]?.status === 'error' || state.views[k]?.refreshError);
    if (!failed) toast('Up to date.');
  } finally { refreshing = false; setRefreshBusy(false); }
}

/** Runs one intent and reports exactly what the server verified (contract §12). */
const undoable = new Map();   // inbox item id -> the status to undo from (Deferred or Discarded), while its toast shows

async function perform(intentId, payload, { modalOnError = false, undo = null } = {}) {
  render();
  try {
    const r = await intents.run(intentId, payload);
    const what = str(r.verifiedWhat), next = str(r.next);
    const warn = arr(r.warnings).filter(x => typeof x === 'string');
    if (r.status === 'unverified') {
      state.modal = null;
      toast(`Saved, but not confirmed${warn.length ? `: ${warn.join('; ')}` : ''}.`, { error: true, action: 'refresh', actionLabel: 'Refresh' });
    } else if (r.status === 'rejected' || r.status === 'conflict') {
      const msg = warn.join('; ') || (r.status === 'conflict' ? 'This changed since you opened it.' : 'The server refused this.');
      if (modalOnError && state.modal) state.modal = { ...state.modal, error: msg }; else toast(msg, { error: true });
      if (r.status === 'conflict') invalidateAll();
    } else if (r.status === 'queued') {
      state.modal = null;
      toast(`Queued${next ? `: ${next.replace(/\.$/, '')}` : ''}.`);
    } else if (r.verified === true && what) {
      state.modal = null;
      if (undo) undoable.set(undo.id, undo.from);
      toast(`${what}${next ? `. ${next}` : ''}${r.replayed ? ' (already done)' : ''}.`, undo ? { action: 'inbox-undo', actionLabel: 'Undo', actionId: undo.id } : {});
    } else {
      state.modal = null;
      toast('The server answered without confirming the change. Refresh to check.', { error: true, action: 'refresh', actionLabel: 'Refresh' });
    }
    if (r.status !== 'rejected') invalidateAll();
  } catch (err) {
    if (err instanceof ApiError && err.connection) { state.connection = { kind: err.connection, error: err }; render(); return; }
    let msg = err?.message || 'That didn’t work.';
    if (err?.code === 'stale') { msg = 'This changed since you opened it. Showing the latest now.'; state.modal = null; invalidateAll(); toast(msg, { error: true }); render(); return; }
    if (err?.retryable) msg += ' Your next try uses the same request, so it can’t happen twice.';
    if (err?.requestId) msg += ` (request ${err.requestId})`;
    if (modalOnError && state.modal) state.modal = { ...state.modal, error: msg }; else toast(msg, { error: true });
  }
  render();
}

function openModal(m, el) { opener = el || document.activeElement; state.modal = m; renderModal(); }
function closeModal() { state.modal = null; renderModal(); }

// ---------- events ----------
// The import prompt names the chat app: changing the app rebuilds it, keeping what was pasted
app.addEventListener('change', ev => {
  const t = ev.target;
  if (t && t.name === 'app' && t.closest('form[data-form="import-read"]') && state.modal) {
    const fd = new FormData(t.closest('form'));
    state.modal = { ...state.modal, values: Object.fromEntries(fd.entries()) };
    renderModal();
  }
});
app.addEventListener('click', async ev => {
  const el = ev.target.closest('[data-action]');
  if (!el || el.disabled) return;
  const a = el.dataset.action, id = el.dataset.id;
  if (a === 'backdrop') { if (ev.target === el) closeModal(); return; }
  if (a === 'modal-close') return closeModal();
  if (a === 'settings') return openModal({ type: 'settings' }, el);
  if (a === 'more') return openModal({ type: 'more', items: navItems() }, el);
  if (a === 'install') { if (installPrompt) { installPrompt.prompt(); installPrompt = null; return; } return openModal({ type: 'install' }, el); }
  if (a === 'refresh') { refreshAll(); return; }
  if (a === 'reload') { location.reload(); return; }
  if (a === 'reconnect') { state.connection = null; app.innerHTML = '<div class="boot">Connecting…</div>'; return start(); }
  if (a === 'retry-view') { const k = el.dataset.key; const fn = loaderFor(k); if (fn) load(k, fn); return; }
  if (a === 'task-filter') { state.taskFilter = el.dataset.filter || 'All'; load('tasks', LOADERS.tasks); return; }
  if (a === 'tasks-more') { toast('Showing the first page only in this version.'); return; }
  if (a === 'capture') return openModal({ type: 'capture', ladder: el.dataset.ladder || 'TASK' }, el);
  if (a === 'import') return openModal({ type: 'import', stage: 'paste', today: today() }, el);
  if (a === 'import-back') { state.modal = { ...state.modal, stage: 'paste', error: null }; renderModal(); return; }
  if (a === 'import-copy') {
    const t = document.getElementById('im-prompt');
    try { await navigator.clipboard.writeText(t ? t.value : ''); toast('Prompt copied. Paste it into the chat as a new message.'); }
    catch (e) { if (t) { t.focus(); t.select(); } toast('Copy it by hand: the prompt is selected.', { error: true }); }
    return;
  }
  if (a === 'task-complete') { const t = find('task', id); return openModal({ type: 'task-complete', id, title: t?.ref?.title || 'Task' }, el); }
  if (a === 'review-answer') return perform(`review.answer:${id}`, { command: 'review.answer', args: { date: el.dataset.date, taskId: id, answer: el.dataset.answer }, expected: null, reason: null });
  if (a === 'log-minutes') { const t = find('task', id); return openModal({ type: 'log-minutes', id, title: t?.ref?.title || 'Task' }, el); }
  if (a === 'task-reopen') { const t = find('task', id); return perform(`task.reopen:${id}`, { command: 'task.reopen', args: { taskId: id }, expected: t?.expected || null, reason: null }); }
  if (a === 'decision-answer') return openModal({ type: 'decision-answer', id }, el);
  if (a === 'goal-plan') return openModal({ type: 'confirm', heading: 'Plan this goal', intent: `goal.plan:${id}`, confirmLabel: 'Ask for a plan', action: 'goal-plan', id,
    message: 'The decomposer drafts milestones and tasks (one AI call) and writes a Plan Approval row. Nothing is created until you answer it in Decisions.' }, el);
  if (a === 'ms-use-td') { const m = find('milestone', id); return perform(`milestone.useTaskDerived:${id}`, { command: 'milestone.useTaskDerived', args: { milestoneId: id }, expected: m?.expected || null, reason: null }); }
  if (a === 'ms-set') { const m = find('milestone', id); return openModal({ type: 'ms-set', id, title: m?.ref?.title || 'Milestone', current: m?.completionPercent ?? null }, el); }
  if (a === 'inbox-promote') { const i = find('inbox', id); return openModal({ type: 'inbox-promote', id, title: i?.ref?.title || 'Item', area: str(i?.suggestedArea?.id) }, el); }
  if (a === 'inbox-clarify') { const i = find('inbox', id); return openModal({ type: 'inbox-clarify', id, title: i?.ref?.title || 'Item' }, el); }
  if (a === 'inbox-defer' || a === 'inbox-discard') {
    const i = find('inbox', id); const c = a === 'inbox-defer' ? 'inbox.defer' : 'inbox.discard';
    const undo = ctx().can('inbox.restore') ? { id, from: a === 'inbox-defer' ? 'Deferred' : 'Discarded' } : null;
    return perform(`${c}:${id}`, { command: c, args: { itemId: id }, expected: i?.expected || null, reason: null }, { undo });
  }
  if (a === 'inbox-undo') {
    const from = undoable.get(id);
    const root = document.getElementById('toast-root'); if (root) root.innerHTML = '';
    if (!from) return;
    undoable.delete(id);
    return perform(`inbox.restore:${id}`, { command: 'inbox.restore', args: { itemId: id }, expected: { status: from }, reason: null });
  }
  if (a === 'decision-revise') return openModal({ type: 'decision-revise', id }, el);
  if (a === 'ms-complete') { const m = find('milestone', id); return openModal({ type: 'ms-complete', id, title: m?.ref?.title || 'Milestone', estHours: m?.estHours ?? null }, el); }
  if (a === 'ms-reopen') { const m = find('milestone', id); return openModal({ type: 'ms-reopen', id, title: m?.ref?.title || 'Milestone' }, el); }
  if (a === 'outcome-observe') {
    const d = state.views[`goal:${id}`]?.env?.data;
    return openModal({ type: 'outcome-observe', id, metric: str(d?.goal?.metric), unit: str(d?.goal?.unit), current: str(d?.progress?.outcome?.label), today: today() }, el);
  }
  if (a === 'demo-reset') { if (demo && confirm('Reset the demo data in this browser?')) { client.reset(); state.views = {}; state.modal = null; loadRoute({ force: true }); toast('Demo data reset.'); } return; }
  if (a === 'test-push') { closeModal(); return testNotification(); }
  if (a === 'notification-read' && features().commands.includes('notifications.markRead'))
    return perform('notifications.markRead:' + id, { command: 'notifications.markRead', args: { notificationId: id } });
  if (a === 'push-on') return pushOn();
  if (a === 'push-off') return pushOff();
});

app.addEventListener('submit', async ev => {
  const form = ev.target.closest('form[data-form]');
  if (!form) return;
  ev.preventDefault();
  const fd = new FormData(form);
  const kind = form.dataset.form, id = form.dataset.id;
  const values = Object.fromEntries(fd.entries());
  const invalid = msg => { state.modal = { ...state.modal, values, error: msg }; renderModal(); };

  if (kind === 'task-complete') {
    const raw = String(fd.get('actualMinutes') ?? '').trim();
    const m = raw === '' ? null : Number(raw);
    if (m !== null && !(Number.isInteger(m) && m >= 0 && m <= 1440)) return invalid('Actual minutes must be a whole number from 0 to 1440, or empty.');
    state.modal = { ...state.modal, values, error: null };
    const t = find('task', id);
    return perform(`task.complete:${id}`, { command: 'task.complete', args: { taskId: id, actualMinutes: m }, expected: t?.expected || null, reason: null }, { modalOnError: true });
  }
  if (kind === 'log-minutes') {
    const raw = String(fd.get('actualMinutes') ?? '').trim();
    const m = Number(raw);
    if (raw === '' || !(Number.isInteger(m) && m >= 0 && m <= 1440)) return invalid('Actual minutes must be a whole number from 0 to 1440.');
    state.modal = { ...state.modal, values, error: null };
    const t = find('task', id);
    return perform(`task.logMinutes:${id}`, { command: 'task.logMinutes', args: { taskId: id, actualMinutes: m }, expected: t?.expected ? { actualMinutes: t.expected.actualMinutes } : null, reason: null }, { modalOnError: true });
  }
  if (kind === 'decision-answer') {
    const decision = String(fd.get('decision') || '');
    const reasoning = String(fd.get('reasoning') || '').trim();
    if (['Modified', 'Rejected all'].includes(decision) && !reasoning) return invalid(`Say why: your reasoning is required for ${decision}.`);
    state.modal = { ...state.modal, values, error: null };
    const d = find('decision', id);
    return perform(`decision.answer:${id}`, { command: 'decision.answer', args: { rowId: id, decision, reasoning: reasoning || null }, expected: d?.expected || null, reason: null }, { modalOnError: true });
  }
  if (kind === 'import-read') {
    const text = String(fd.get('text') || '');
    if (!text.trim()) return invalid("Paste the chat's answer first.");
    if (text.length > 50000) return invalid('That answer is too long to import at once. Ask the chat to split it.');
    const app = String(fd.get('app') || 'Other'), label = String(fd.get('label') || '').trim();
    state.modal = { ...state.modal, values, error: null };
    render();
    try {
      const r = await intents.run('import.preview', { command: 'import.preview', args: { text, app, ...(label ? { label } : {}) }, expected: null, reason: null });
      if (r.status !== 'preview' || !r.preview) throw new Error('The server did not return a preview.');
      state.modal = { type: 'import', stage: 'preview', today: state.modal.today, values, text, app, label, preview: r.preview, warnings: arr(r.warnings), include: null, choices: {}, error: null };
    } catch (err) {
      if (err instanceof ApiError && err.connection) { state.connection = { kind: err.connection, error: err }; render(); return; }
      state.modal = { ...state.modal, error: err?.message || 'That didn’t work.' };
    }
    render(); renderModal(); return;
  }
  if (kind === 'import-start') {
    const m = state.modal;
    const include = fd.getAll('inc').map(String);
    const choices = {};
    for (const [k, v] of fd.entries()) if (k.startsWith('area:')) choices[k.slice(5)] = { primary: String(v) || null };
    state.modal = { ...m, include, choices, error: null };
    if (!include.length) return invalid('Tick at least one item to import.');
    const items = arr(m.preview?.items);
    const missing = include.map(k => items.find(x => x.key === k)).filter(x => x && (x.kind === 'goal' || x.needsArea) && !(choices[x.key] || {}).primary);
    if (missing.length) { state.modal = { ...state.modal, error: `Choose an Area for "${missing[0].title}".` }; renderModal(); return; }
    const areas = Object.fromEntries(Object.entries(choices).filter(([, c]) => c.primary));
    return perform('import.start', { command: 'import.start', args: { text: m.text, app: m.app, ...(m.label ? { label: m.label } : {}), include, areas }, expected: null, reason: null }, { modalOnError: true });
  }
  if (kind === 'capture') {
    const t = String(fd.get('title') || '').trim();
    if (!t) return invalid('A title is required.');
    const why = String(fd.get('why') || '').trim();
    const area = String(fd.get('area') || '');
    if (!area) return invalid('Choose an Area.');
    state.modal = { ...state.modal, values, error: null };
    return perform('capture.item:new', { command: 'capture.item', args: { ladder: String(fd.get('ladder') || 'TASK'), title: t, area, ...(why ? { why } : {}) }, expected: null, reason: null }, { modalOnError: true });
  }
  if (kind === 'ms-set') {
    const p = Number(fd.get('percent'));
    const reason = String(fd.get('reason') || '').trim();
    if (!(Number.isFinite(p) && p >= 0 && p <= 99)) return invalid('Completion must be between 0 and 99 %.');
    const m = find('milestone', id);
    if (typeof m?.completionPercent === 'number' && p < m.completionPercent && !reason) return invalid('Say why: a reason is required when lowering Completion %.');
    state.modal = { ...state.modal, values, error: null };
    return perform(`milestone.setCompletion:${id}`, { command: 'milestone.setCompletion', args: { milestoneId: id, percent: p }, expected: m?.expected || null, reason: reason || null }, { modalOnError: true });
  }
  if (kind === 'decision-revise') {
    const decision = String(fd.get('decision') || '');
    const reasoning = String(fd.get('reasoning') || '').trim();
    if (!decision) return invalid('Choose the new answer.');
    if (!reasoning) return invalid('Say why you are changing your answer.');
    state.modal = { ...state.modal, values, error: null };
    const d = find('decision', id);
    const expected = { status: d?.expected?.status ?? 'Decided', decision: str(d?.answer?.decision) };
    return perform(`decision.revise:${id}`, { command: 'decision.revise', args: { rowId: id, decision, reasoning }, expected, reason: null }, { modalOnError: true });
  }
  if (kind === 'ms-complete') {
    const m = find('milestone', id);
    return perform(`milestone.complete:${id}`, { command: 'milestone.complete', args: { milestoneId: id }, expected: m?.expected || null, reason: null }, { modalOnError: true });
  }
  if (kind === 'ms-reopen') {
    const p = Number(fd.get('percent'));
    const reason = String(fd.get('reason') || '').trim();
    if (!(String(fd.get('percent') ?? '').trim() !== '' && Number.isFinite(p) && p >= 0 && p <= 99)) return invalid('Completion must be between 0 and 99 %.');
    if (!reason) return invalid('Say why you are reopening it.');
    state.modal = { ...state.modal, values, error: null };
    const m = find('milestone', id);
    return perform(`milestone.reopen:${id}`, { command: 'milestone.reopen', args: { milestoneId: id, completionPercent: p }, expected: m?.expected || null, reason }, { modalOnError: true });
  }
  if (kind === 'outcome-observe') {
    const raw = String(fd.get('value') ?? '').trim();
    const value = Number(raw);
    const observedOn = String(fd.get('observedOn') || '');
    const evidence = String(fd.get('evidence') || '').trim();
    if (raw === '' || !Number.isFinite(value) || value < 0) return invalid('The value must be a number, 0 or more.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(observedOn)) return invalid('Choose the date you observed it.');
    if (observedOn > today()) return invalid("The date can't be later than today.");
    if (!evidence) return invalid('Say how you know: evidence is required.');
    state.modal = { ...state.modal, values, error: null };
    const expected = state.views[`goal:${id}`]?.env?.data?.goal?.expected || null;
    return perform(`outcome.observe:${id}`, { command: 'outcome.observe', args: { goalId: id, value, observedOn, evidence }, expected, reason: null }, { modalOnError: true });
  }
  if (kind === 'inbox-promote') {
    const i = find('inbox', id);
    const area = String(fd.get('area') || '');
    if (!area) return invalid('Choose an Area.');
    state.modal = { ...state.modal, values, error: null };
    return perform(`inbox.promote:${id}`, { command: 'inbox.promote', args: { itemId: id, ladder: String(fd.get('ladder') || 'TASK'), area }, expected: i?.expected || null, reason: null }, { modalOnError: true });
  }
  if (kind === 'inbox-clarify') {
    const note = String(fd.get('note') || '').trim();
    if (!note) return invalid('Add a note saying what it is.');
    const i = find('inbox', id);
    return perform(`inbox.clarify:${id}`, { command: 'inbox.clarify', args: { itemId: id, note }, expected: i?.expected || null, reason: null }, { modalOnError: true });
  }
  if (kind === 'confirm' && state.modal?.action === 'goal-plan') {
    const gid = state.modal.id;
    return perform(`goal.plan:${gid}`, { command: 'goal.plan', args: { goalId: gid }, expected: null, reason: null }, { modalOnError: true });
  }
});

// Dialog keyboard handling: Escape closes, Tab stays inside (fix I6).
document.addEventListener('keydown', ev => {
  if (!state.modal) return;
  if (ev.key === 'Escape') { ev.preventDefault(); closeModal(); return; }
  if (ev.key !== 'Tab') return;
  const modal = document.querySelector('#modal-root .modal');
  const f = modal ? [...modal.querySelectorAll('a[href],button:not([disabled]),input,select,textarea,[tabindex]:not([tabindex="-1"])')].filter(x => x.offsetParent !== null || x === document.activeElement) : [];
  if (!f.length) return;
  const first = f[0], last = f[f.length - 1];
  if (ev.shiftKey && document.activeElement === first) { ev.preventDefault(); last.focus(); }
  else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
});

window.addEventListener('hashchange', () => { state.route = parseRoute(); state.modal = null; render(); loadRoute(); window.scrollTo({ top: 0 }); });

let installPrompt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; });

async function testNotification() {
  try {
    if (!('Notification' in window) || !('serviceWorker' in navigator)) throw Error('This browser has no notification support.');
    if (!window.isSecureContext) throw Error('Notifications need HTTPS.');
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') { toast('Notifications are off for this app. You can switch them on in the device settings.', { error: true }); return; }
    const reg = await navigator.serviceWorker.ready;
    await reg.showNotification('Future Self · test', { body: 'Notifications work on this device.', icon: './icons/icon-192.png', badge: './icons/icon-192.png', tag: 'future-self-local-test', data: { route: 'today' } });
    toast('Test notification sent to this device.');
  } catch (err) { toast(err?.message || 'Notification test unavailable.', { error: true }); }
}

// ---------- service worker: explicit update prompt (fix I4), push subscription check (fix I5) ----------
function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) { refreshPushState(); return; }
  navigator.serviceWorker.register('./sw.js', { scope: './' }).then(reg => {
    const offer = () => {
      const root = document.getElementById('update-root');
      if (root && reg.waiting) root.innerHTML = `<div class="banner" role="status">${icon('download', 15)} A new version is ready. <button type="button" class="button small primary" data-action="sw-update">Update</button></div>`;
    };
    if (reg.waiting && navigator.serviceWorker.controller) offer();
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) offer(); });
    });
    app.addEventListener('click', ev => { if (ev.target.closest('[data-action="sw-update"]')) reg.waiting?.postMessage({ type: 'SKIP_WAITING' }); });
    if (features().push) checkPushSubscription(reg).then(refreshPushState); else refreshPushState();
  }).catch(() => refreshPushState());
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded) { reloaded = true; location.reload(); } });
}

// ---------- push on this device (contract 1.5; gateway 0.4.0 holds the subscriptions) ----------
const pushKey = () => str(obj(state.session?.push)?.vapidPublicKey);
function b64uBytes(s) {
  const b = atob((s + '='.repeat((4 - (s.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(b, c => c.charCodeAt(0));
}
const sameKey = (sub, key) => {
  const k = sub?.options?.applicationServerKey;
  if (!k || !key) return true;                // can't tell: keep it
  const a = new Uint8Array(k), b = b64uBytes(key);
  return a.length === b.length && a.every((x, i) => x === b[i]);
};
let confirmedDevice = null;
async function pushApi(method, suffix, body) {
  const r = await fetch(`${APP_CONFIG.apiBase}/push/subscriptions${suffix}`, { method, signal: AbortSignal.timeout(15000), credentials: 'omit', cache: 'no-store',
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), 'X-LifeOS-Client': `pwa/${APP_CONFIG.clientVersion}` }, body: body ? JSON.stringify(body) : undefined });
  let j = null;
  try { j = await r.json(); } catch { j = null; }
  if (!r.ok) throw Object.assign(new Error(str(j?.error?.message) || `The server answered ${r.status}`), { code: j?.error?.code, status: r.status });
  if (method === 'POST') {
    if (!j?.id) throw Error('Subscription not confirmed');
    confirmedDevice = { id: j.id, endpoint: body.endpoint };
  }
  return j;
}
async function refreshPushState() {
  let s = 'off';
  try {
    if (demo) s = 'demo';
    else if (!features().push || !pushKey()) s = 'unavailable';
    else if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window) || !window.isSecureContext) s = 'unsupported';
    else if (Notification.permission === 'denied') s = 'denied';
    else {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      s = sub && confirmedDevice?.endpoint === sub.endpoint ? 'on' : reg?.pushManager ? 'off' : 'unsupported';
    }
  } catch { s = 'unsupported'; }
  state.push = { state: s, busy: false };
  render();
}
async function pushOn() {
  state.push = { ...state.push, busy: true }; render();
  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') { toast('Notifications are off for this app. You can allow them in the device settings.', { error: true }); return refreshPushState(); }
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (sub && !sameKey(sub, pushKey())) { await sub.unsubscribe(); sub = null; }   // the server's key changed
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uBytes(pushKey()) });
    try { await pushApi('POST', '', sub.toJSON()); }
    catch (e) { await sub.unsubscribe().catch(() => {}); throw e; }
    toast('Notifications are on for this device.');
  } catch (err) { toast(`Couldn't turn notifications on: ${err?.message || 'unknown error'}`, { error: true }); }
  return refreshPushState();
}
async function pushOff() {
  state.push = { ...state.push, busy: true }; render();
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      // Stop browser delivery first. Never register again to discover a revocation ID.
      const id = confirmedDevice?.endpoint === sub.endpoint ? confirmedDevice.id : null;
      if (!await sub.unsubscribe() && await reg.pushManager.getSubscription()) throw Error('Browser still subscribed');
      confirmedDevice = null;
      if (!id) throw Error('Server revocation unconfirmed');
      await pushApi('DELETE', '/' + encodeURIComponent(id));
    }
    toast('Notifications are off for this device.');
  } catch (err) { toast(`Couldn't turn notifications off: ${err?.message || 'unknown error'}`, { error: true }); }
  return refreshPushState();
}
async function checkPushSubscription(reg) {
  // Check current membership without restoring a revoked subscription.
  try {
    const sub = await reg.pushManager?.getSubscription();
    if (!sub || demo || !pushKey() || !sameKey(sub, pushKey())) return;
    await pushApi('POST', '', { ...sub.toJSON(), refreshOnly: true });
  } catch { /* best effort */ }
}

// ---------- start ----------
async function start() {
  try {
    state.session = await client.session();
    state.connection = null;
  } catch (err) {
    state.connection = { kind: err instanceof ApiError && err.connection ? err.connection : 'failed', error: err };
    render();
    return;
  }
  state.route = parseRoute();
  app.innerHTML = '';
  render();
  loadRoute();
}

start().then(registerServiceWorker);
