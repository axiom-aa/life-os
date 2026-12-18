/**
 * An in-memory stand-in for the gateway + n8n, following contract v1.1.0 (§4, §11, §12, §14).
 * Used by demo mode (in the browser) and by tools/mock-gateway.mjs (in tests). Synthetic data only.
 * It does not recompute progress: as in the real system, only Notion would.
 */
import { makeData, makeSession, envelope } from './fixtures.js';
import { IMPORT_LIMITS, importExtract, importNormalise, importHash, importItems, importJob } from './importlib.js';

const XSS = '<img src=x onerror="window.__xss=1">';
const TERMINAL = ['Achieved', 'Abandoned', 'Superseded'];

function deepMap(v, fn, key = '') {
  if (Array.isArray(v)) return v.map(x => deepMap(x, fn, key));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deepMap(x, fn, k)]));
  return fn(v, key);
}

/** Scenario transforms used by the render and contract tests. */
function applyScenario(data, scenario) {
  if (scenario === 'empty') {
    return { goalsList: [], detail: {}, tasks: [], projects: [], decisions: [], inbox: { needsYouCount: 0, items: [] } };
  }
  if (scenario === 'nulls') {
    // Every number becomes unknown, except fields the contract never leaves null.
    const keep = new Set(['sequence', 'deferCount', 'mentionCount', 'needsYouCount', 'authorityLevel', 'tasksWithActual', 'tasksCompleted', 'unestimatedMilestones', 'unestimatedTasks', 'openTasks', 'milestoneCount', 'value']);
    return deepMap(data, (x, k) => (typeof x === 'number' && !keep.has(k) ? null : x));
  }
  if (scenario === 'xss') {
    // Hostile strings everywhere a string appears, and strings where numbers belong.
    const ids = new Set(['id', 'url', 'status', 'state', 'kind', 'type', 'band', 'source', 'appliedState', 'completionSource', 'unit', 'scheduledFor', 'dueDate', 'targetDate', 'startDate', 'on', 'bankedOn', 'detected', 'created', 'trackSetOn', 'occurredAt', 'historyFrom', 'eventId', 'basis']);
    return deepMap(data, (x, k) => {
      if (typeof x === 'string' && !ids.has(k)) return `${x} ${XSS}`;
      if (typeof x === 'number' && ['percent', 'completionPercent', 'weight', 'estMinutes', 'banked', 'milestonePercent'].includes(k)) return `50${XSS}`;
      return x;
    });
  }
  return data;
}

export function createFakeBackend({ today, scenario = 'default', state: saved = null, sessionOverrides = {} } = {}) {
  let data = saved?.data || applyScenario(makeData(today), scenario);
  const session = makeSession({ demo: sessionOverrides.demo === true, features: sessionOverrides.features || {} });
  const idem = new Map(saved?.idem || []);
  let seq = saved?.seq || 1000;
  const counts = { commands: 0 };

  const rid = () => `req-${(++seq).toString(16)}`;
  const err = (status, code, message, extra = {}) => ({ status, body: { error: { code, message, field: null, current: null, retryable: status === 503, requestId: rid(), ...extra } } });
  const ok = (status, body) => ({ status, body });
  const result = (status, o = {}) => ({ status, verified: ['applied', 'recorded', 'matched_existing'].includes(status), verifiedWhat: null, next: null, entity: null, events: [], warnings: [], replayed: false, requestId: rid(), ...o });
  const extraEnvelope = () => (scenario === 'stale'
    ? { stale: true, cacheAgeSeconds: 240, omitted: { sensitivityUnknown: 2 }, warnings: [{ code: 'stale_cache', message: 'Notion did not answer; showing the last good copy' }] }
    : {});

  const findTask = id => data.tasks.find(t => t.ref.id === id);
  const allMilestones = () => Object.values(data.detail).flatMap(d => d.milestones || []);
  const sync = () => { for (const d of Object.values(data.detail)) d.openTasks = (d.openTasks || []).map(t => findTask(t.ref.id) || t).filter(t => t.status !== 'Completed'); };

  function read(resource, params = {}) {
    if (scenario === 'errors') return err(503, 'upstream_unavailable', "Notion didn't answer in time", { retryable: true });
    const parts = resource.split('/');
    if (parts[0] !== 'views') return err(404, 'not_found', 'No such resource');
    const view = parts[1];
    const flags = session.features.views;
    if (view === 'goals' && parts.length === 2) {
      if (!flags.goals) return err(404, 'not_available', 'Not available yet');
      const wanted = [].concat(params.status || []);
      const goals = data.goalsList.filter(g => (wanted.length ? wanted.includes(g.status) : !TERMINAL.includes(g.status)));
      return ok(200, envelope('goals', { goals }, extraEnvelope()));
    }
    if (view === 'goals' && parts.length === 3) {
      const d = data.detail[parts[2]];
      if (!d) return err(404, 'not_found', 'Goal not found');
      return ok(200, envelope('goalDetail', d, extraEnvelope()));
    }
    if (view === 'tasks') {
      const wanted = [].concat(params.status || []);
      let tasks = data.tasks.filter(t => !wanted.length || wanted.includes(t.status));
      if (params.scheduledFor) tasks = tasks.filter(t => t.scheduledFor === params.scheduledFor);
      if (params.project) tasks = tasks.filter(t => t.project?.id === params.project);
      return ok(200, envelope('tasks', { tasks, nextCursor: null }, extraEnvelope()));
    }
    if (view === 'projects') return ok(200, envelope('projects', { projects: data.projects }, extraEnvelope()));
    if (view === 'decisions') return ok(200, envelope('decisions', { decisions: data.decisions }, extraEnvelope()));
    if (view === 'inbox') {
      const items = data.inbox.items.filter(i => i.status === 'New' || i.status === 'Reviewed');
      return ok(200, envelope('inbox', { needsYouCount: items.filter(i => i.needsYou).length, items }, extraEnvelope()));
    }
    if (view === 'today' && flags.today) {
      const b = data.briefing ? { ...data.briefing, top: data.briefing.top.map(t => ({ ...t, task: findTask(t.task.ref.id) || t.task })) } : null;
      return ok(200, envelope('today', b, b ? {} : { warnings: [{ code: 'no_briefing', message: 'No briefing yet today. It is made at 06:30.' }] }));
    }
    if (view === 'reviews' && flags.reviews) return ok(200, envelope('reviews', reviewData()));
    if (view === 'notifications' && flags.notifications) {
      const n = data.notifications || [];
      return ok(200, envelope('notifications', { notifications: n, unreadCount: n.filter(x => !x.read).length, quietUntil: null }));
    }
    return err(404, 'not_available', 'Not available yet');
  }

  // Phase 6A: the evening review. In the demo the questions are open all day for the tasks planned today.
  const ANSWERS = [['out_of_time', 'Ran out of time'], ['more_important', 'Something more important came up'], ['bigger', 'Turned out bigger'], ['avoiding', 'Avoiding it']];
  const ANSWER_LABEL = Object.fromEntries(ANSWERS);
  function reviewRows() {
    if (!data.review) {
      const day = today || new Date().toISOString().slice(0, 10);
      const top = new Set((data.briefing?.top || []).map(t => t.task?.ref?.id));
      data.review = { date: day, state: 'open', rows: Object.fromEntries(data.tasks.filter(t => (t.scheduledFor === day || t.dueDate === day) && t.status !== 'Cancelled')
        .map(t => [t.ref.id, { plannedReason: top.has(t.ref.id) ? 'briefing_top' : t.scheduledFor === day ? 'scheduled' : 'due', answer: null }])) };
    }
    return data.review;
  }
  function reviewData() {
    const R = reviewRows();
    const LBL = { briefing_top: 'In this morning’s top 3', scheduled: 'Scheduled for the day', due: 'Due that day' };
    const tasks = Object.entries(R.rows).map(([id, r]) => {
      const t = findTask(id); if (!t) return null;
      const completed = t.status === 'Completed', cancelled = t.status === 'Cancelled';
      return { ref: t.ref, status: t.status, completed, cancelled, plannedReason: r.plannedReason, plannedLabel: LBL[r.plannedReason], inReview: true,
        estMinutes: t.estMinutes, actualMinutes: t.actualMinutes, deferCount: t.deferCount ?? 0, answer: r.answer, answerLabel: r.answer ? ANSWER_LABEL[r.answer] : null,
        canAnswer: R.state === 'open' && !completed && !cancelled, needsMinutes: completed && t.actualMinutes === null, expected: t.expected };
    }).filter(Boolean).sort((a, b) => a.completed - b.completed);
    const live = tasks.filter(t => !t.cancelled);
    return { date: R.date, today: R.date, state: R.state, opensAt: '20:30', closesAt: '06:30', dayOverCapacity: false, tasks,
      counts: { planned: live.length, completed: live.filter(t => t.completed).length, open: live.filter(t => !t.completed).length,
        answered: live.filter(t => !t.completed && t.answer).length, toAnswer: live.filter(t => t.canAnswer && !t.answer).length,
        missingMinutes: live.filter(t => t.needsMinutes).length },
      answers: ANSWERS.map(([value, label]) => ({ value, label })), weekly: weeklyData(R.date) };
  }
  // Phase 6B: a synthetic weekly review for the week containing the day (the real one is written Sunday 19:00)
  function weeklyData(day) {
    if (data.weekly === null) return null;
    const [y, m, d] = day.split('-').map(Number); const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    const start = new Date(Date.UTC(y, m - 1, d - ((dow + 6) % 7))).toISOString().slice(0, 10), end = new Date(Date.UTC(y, m - 1, d - ((dow + 6) % 7) + 6)).toISOString().slice(0, 10);
    const t = data.tasks[0];
    const Q = ['What happened?', 'What progressed?', 'What didn’t?', 'Why?', 'Which goals are at risk?', 'What should be stopped?', 'What should be started?', 'What carries forward?', 'What commitments are outstanding?', 'What does next week have capacity for?'];
    const K = ['happened', 'progressed', 'didnt', 'why', 'atRisk', 'stop', 'start', 'carryForward', 'commitments', 'capacity'];
    return { weekStart: start, weekEnd: end, generatedAt: new Date().toISOString(), source: 'model',
      lead: 'The reminder app moved, but its scheduling rules slipped twice for the same reason: they turned out bigger.',
      sections: K.map((key, i) => ({ n: i + 1, key, question: Q[i], answer: i === 0 ? '6 tasks completed, 4 h 10 min logged; one milestone done.' : 'Synthetic answer for the demo.',
        items: key === 'carryForward' && t ? [{ ref: t.ref, reason: 'Still open.' }] : [] })),
      recommendations: [{ text: 'Split the scheduling rules into a first step that fits one session.', refs: t ? [t.ref] : [] }],
      numbers: { tasksCompleted: 6, minutesLogged: 250, milestonesDone: 1, classes: { failure: 0, reprioritisation: 1, badPlanning: 2, avoidance: 0, unreviewed: 1 },
        nextWeek: { capacityMinutes: 1170, plannedMinutes: 420, carriedMinutes: 90 }, drift: { enough: false, note: 'Not enough data: 1 week of logged minutes (drift needs 5)' } } };
  }

  const stale = (expected, current) => {
    if (!expected) return null;
    const diff = Object.keys(expected).filter(k => JSON.stringify(expected[k] ?? null) !== JSON.stringify(current[k] ?? null));
    return diff.length ? err(409, 'stale', 'This changed since you opened it', { field: diff[0], current }) : null;
  };

  function exec(cmd) {
    const { command, args = {}, expected = null, reason = null } = cmd;
    if (!session.features.commands.includes(command)) return err(422, 'command_unavailable', `${command} is not available yet`);
    const reasonText = typeof reason === 'string' && reason.trim() ? reason.trim() : null;
    if (reason !== null && typeof reason === 'string' && reason.length > 500) return err(400, 'invalid_args', 'Reason is over 500 characters', { field: 'reason' });

    if (command === 'notifications.markRead') {
      const n = data.notifications.find(x => x.id === args.notificationId);
      if (!n) return err(404, 'not_found', 'No such notification');
      n.read = true;
      n.readAt ||= new Date().toISOString();
      return ok(200, result('applied', { verifiedWhat: 'Notification marked read' }));
    }
    if (command === 'review.answer') {
      const R = reviewRows();
      if (!ANSWER_LABEL[args.answer]) return err(400, 'invalid_args', 'Choose one of the four answers (use Done to complete the task)', { field: 'answer' });
      const r = args.date === R.date ? R.rows[args.taskId] : null;
      if (!r) return err(404, 'not_found', 'This task is not in that day’s review', { field: 'taskId' });
      if (R.state !== 'open') return err(409, 'stale', 'That day’s review has closed', { field: 'date' });
      const same = r.answer === args.answer;
      r.answer = args.answer;
      return ok(200, result('recorded', { verifiedWhat: `Answer saved: ${ANSWER_LABEL[args.answer]}`, replayed: same, next: 'Counted when the day closes at 06:30. You can change it until then.' }));
    }
    if (command === 'task.logMinutes') {
      const t = findTask(args.taskId);
      if (!t) return err(404, 'not_found', 'Task not found');
      const m = args.actualMinutes;
      if (!(Number.isInteger(m) && m >= 0 && m <= 1440)) return err(400, 'invalid_args', 'Actual minutes must be a whole number from 0 to 1440', { field: 'actualMinutes' });
      if (expected && 'actualMinutes' in expected && expected.actualMinutes !== t.actualMinutes) return err(409, 'stale', 'This changed since you opened it', { field: 'actualMinutes', current: t.expected });
      if (t.status === 'Cancelled') return err(422, 'validation_failed', 'A cancelled task has no minutes to log');
      t.actualMinutes = m; t.expected = { status: t.status, actualMinutes: m };
      return ok(200, result('applied', { verifiedWhat: `${m} min logged`, entity: t.ref }));
    }
    if (command === 'task.complete' || command === 'task.reopen') {
      const t = findTask(args.taskId);
      if (!t) return err(404, 'not_found', 'Task not found');
      const s = stale(expected, t.expected); if (s) return s;
      if (command === 'task.complete') {
        const m = args.actualMinutes;
        if (!(m === null || m === undefined || (Number.isInteger(m) && m >= 0 && m <= 1440))) return err(400, 'invalid_args', 'Actual minutes must be a whole number from 0 to 1440, or empty', { field: 'actualMinutes' });
        t.status = 'Completed'; t.actualMinutes = m ?? null;
      } else { t.status = 'Next'; }
      t.expected = { status: t.status, actualMinutes: t.actualMinutes };
      sync();
      if (scenario === 'unverified') return ok(200, result('unverified', { warnings: ['Read-back showed a different status'], entity: t.ref }));
      return ok(200, result('applied', { entity: t.ref,
        verifiedWhat: command === 'task.complete' ? `Task reads Completed, Actual Minutes ${t.actualMinutes === null ? 'not logged' : t.actualMinutes}` : 'Task reads Next' }));
    }

    if (command === 'decision.answer') {
      const d = data.decisions.find(x => x.ref.id === args.rowId);
      if (!d) return err(404, 'not_found', 'Decision not found');
      if (!expected) return err(400, 'invalid_args', 'expected is required for decisions', { field: 'expected' });
      const s = stale(expected, d.expected); if (s) return s;
      if (!d.allowedAnswers.includes(args.decision)) return err(422, 'validation_failed', `This row accepts: ${d.allowedAnswers.join(', ')}`, { field: 'decision' });
      const reasoning = typeof args.reasoning === 'string' && args.reasoning.trim() ? args.reasoning.trim() : null;
      if (['Modified', 'Rejected all'].includes(args.decision) && !reasoning) return err(422, 'reason_required', 'Say why: your reasoning is required for this answer', { field: 'reasoning' });
      d.answer = { decision: args.decision, reasoning }; d.status = 'Decided'; d.appliedState = 'recorded'; d.expected = { status: 'Decided' };
      return ok(200, result('recorded', { entity: d.ref,
        verifiedWhat: `Decision row reads Decided, Your Decision ${args.decision}${reasoning ? ', with your reasoning' : ''}`,
        next: d.type === 'Plan Approval' ? 'Applied within 15 minutes by the apply workflow' : 'Applied by hand until the Phase 7 apply step exists' }));
    }

    // Import from another AI chat (contract 1.4): the same checks as the server; start adds the goals and Inbox items here
    if (command === 'import.preview' || command === 'import.start') {
      if (typeof args.text !== 'string' || !args.text.trim()) return err(422, 'validation_failed', "Paste the chat's answer first", { field: 'text' });
      if (args.text.length > IMPORT_LIMITS.chars) return err(422, 'validation_failed', 'That answer is too long to import at once (over 50,000 characters). Ask the chat to split it.', { field: 'text' });
      const app = args.app || 'Other';
      if (!['ChatGPT', 'Claude', 'Gemini', 'Other'].includes(app)) return err(400, 'invalid_args', 'app must be ChatGPT, Claude, Gemini or Other', { field: 'app' });
      const x = importExtract(args.text); if (x.error) return err(422, 'validation_failed', x.error, { field: 'text' });
      const n = importNormalise(x.obj); if (n.errors.length) return err(422, 'validation_failed', n.errors.slice(0, 3).join(' '), { field: 'text' });
      const hash = importHash(n.data);
      data.imports = data.imports || {};
      const before = data.imports[hash] || null;
      const label = (typeof args.label === 'string' && args.label.trim()) || `${app} — ${n.data.source.chat_title || n.data.summary.slice(0, 60) || 'imported chat'}`;
      if (command === 'import.preview') {
        const items = importItems(n.data, session.areas);
        return ok(200, result('preview', { preview: { format: 'lifeos.import.v1', app, label, summary: n.data.summary || null, source: n.data.source, duplicate: before, items,
          counts: ['goal', 'project', 'task', 'decision', 'commitment', 'idea'].reduce((o, k) => (o[k] = items.filter(i => i.kind === k).length, o), {}) },
          warnings: [...(before ? [`Already imported on ${before.on}: importing it again would only match what it made.`] : []), ...n.warnings] }));
      }
      if (before) return err(422, 'validation_failed', `This answer was already imported on ${before.on}. Open the import page to see what it made.`);
      const j = importJob(n.data, session.areas, args.include, args.areas || {}, { today, app, label: args.label || null });
      if (j.errors) return err(422, 'validation_failed', j.errors.slice(0, 3).join(' '));
      const id = `aaaaaaaa-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
      const page = { id, title: `Import — ${j.job.label}`, url: `https://example.invalid/${id}`, private: j.job.private };
      data.imports[hash] = { url: page.url, title: page.title, on: today };
      for (const g of j.job.goals) {
        const gid = `aaaaaaaa-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
        const r = { id: gid, title: g.title, url: `https://example.invalid/${gid}`, private: false };
        const area = session.areas.find(a => a.id === g.areaId) || null;
        if (g.ladder === 'GOAL') data.goalsList.push({ ref: r, status: 'Incubating', area: area && { id: area.id, title: area.title, url: `https://example.invalid/${area.id}`, private: area.private }, outcomeType: g.writes.outcomeType, priority: null, targetDate: g.writes.targetDate,
          card: { outcome: { state: g.metricName ? 'not_measured' : 'no_metric', label: g.metricName ? `${g.metricName}: imported, not measured here yet` : 'No metric yet' }, scope: null,
            secondary: { label: g.plan ? 'Plan waiting for your approval' : 'No milestones yet', milestonePercent: null, weightsValid: null }, health: null, lastChange: null,
            planning: { admissionReady: false, missing: [], milestoneCount: 0, canPlan: !g.plan } } });
        else data.inbox.items.unshift({ ref: r, type: 'Aspiration', status: 'New', suggestedAction: null, suggestedArea: area && { id: area.id, title: area.title, url: '', private: area.private }, mentionCount: 1, promotionSignal: null,
          confidence: 1, detail: g.detail, evidence: g.evidence, sourceConversation: page, created: today, needsYou: false, expected: { status: 'New' } });
      }
      const plans = j.job.goals.filter(g => g.plan).length;
      return ok(202, result('queued', { entity: page,
        next: `Importing ${j.job.count} item${j.job.count === 1 ? '' : 's'}: duplicates are matched first (about 10 seconds each)` +
          (plans ? `, then ${plans === 1 ? 'the plan is' : `${plans} plans are`} drafted for your approval in Decisions (a few minutes each)` : '') + '. The results go on the import page.' }));
    }

    if (command === 'capture.item' || command === 'inbox.promote') {
      let title = args.title, item = null;
      const area = session.areas.find(a => a.id === (args.area || null)) || null;
      if (command === 'inbox.promote') {
        item = data.inbox.items.find(i => i.ref.id === args.itemId);
        if (!item) return err(404, 'not_found', 'Inbox item not found');
        const s = stale(expected, item.expected); if (s) return s;
        if (args.ladder === 'IDEA') return err(422, 'validation_failed', 'It is already an idea in your Inbox. Promote it to a task, project or goal.', { field: 'ladder' });
        if (!area && !item.suggestedArea) return err(422, 'validation_failed', 'Choose an Area: goals, projects and tasks are filed by Area', { field: 'area' });
        title = item.ref.title;
      } else if (!area) return err(422, 'validation_failed', 'Choose an Area', { field: 'area' });
      const ladder = args.ladder;
      if (!['GOAL', 'PROJECT', 'TASK', 'IDEA'].includes(ladder)) return err(400, 'invalid_args', 'Choose goal, project, task or idea', { field: 'ladder' });
      if (typeof title !== 'string' || !title.trim()) return err(400, 'invalid_args', 'A title is required', { field: 'title' });
      title = title.trim().slice(0, 180);
      if (item) { item.status = 'Promoted'; item.expected = { status: 'Promoted' }; }
      const match = ladder === 'GOAL' && data.goalsList.find(g => g.ref.title?.toLowerCase() === title.toLowerCase());
      if (match) return ok(200, result('matched_existing', { entity: match.ref, verifiedWhat: `Matched the existing goal "${match.ref.title}"; nothing new created` }));
      const id = `aaaaaaaa-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
      const r = { id, title, url: `https://example.invalid/${id}`, private: false };
      if (ladder === 'GOAL') {
        data.goalsList.push({ ref: r, status: 'Incubating', area: null, outcomeType: null, priority: null, targetDate: null,
          card: { outcome: { state: 'no_metric', label: 'No metric yet' }, scope: null, secondary: { label: 'No milestones yet', milestonePercent: null, weightsValid: null }, health: null, lastChange: null,
            planning: { admissionReady: false, missing: ['Metric', 'Target', 'Target Date'], milestoneCount: 0, canPlan: true } } });
        data.detail[id] = { goal: { ref: r, status: 'Incubating', area: null, secondaryAreas: [], outcomeType: null, metric: null, unit: null, baseline: null, target: null, startDate: null, targetDate: null, priority: null, loadType: null },
          progress: { outcome: { state: 'no_metric', observed: null, label: 'No metric yet' }, milestones: { authoritative: true, percent: null, weightSum: null, weightsValid: null, benchmark: null, variancePp: null, health: null, recovery: null },
            scope: null, effort: { actualMinutes: null, tasksWithActual: 0, tasksCompleted: 0, label: 'Nothing logged yet' }, display: null, lastChange: null, historyFrom: null },
          milestones: [], projects: [], openTasks: [], planApproval: null };
        return ok(200, result('applied', { entity: r, verifiedWhat: `Goal "${title}" created as Incubating`, next: 'Plan it when you are ready: the planner proposes milestones for your approval.' }));
      }
      if (ladder === 'TASK') {
        data.tasks.push({ ref: r, status: 'Inbox', project: null, milestone: null, area: null, estMinutes: null, actualMinutes: null, energy: null, dueDate: null, scheduledFor: null, deferCount: 0, createdBy: 'Human', blockedBy: [], expected: { status: 'Inbox', actualMinutes: null } });
        return ok(200, result('applied', { entity: r, verifiedWhat: item ? `Promoted: task "${title}" created with status Inbox; the Inbox item reads Promoted` : `Task "${title}" created with status Inbox` }));
      }
      data.inbox.items.unshift({ ref: r, type: 'Idea', status: 'New', suggestedAction: null, suggestedArea: area, mentionCount: 1, promotionSignal: null, confidence: 1,
        detail: null, evidence: null, sourceConversation: null, created: today, needsYou: false, expected: { status: 'New' } });
      return ok(200, result('applied', { entity: r, verifiedWhat: `Idea "${title}" added to your Inbox` }));
    }

    if (command === 'inbox.discard' || command === 'inbox.defer' || command === 'inbox.clarify') {
      const item = data.inbox.items.find(i => i.ref.id === args.itemId);
      if (!item) return err(404, 'not_found', 'Inbox item not found');
      const s = stale(expected, item.expected); if (s) return s;
      if (command === 'inbox.clarify' && !(typeof args.note === 'string' && args.note.trim())) return err(422, 'reason_required', 'Add a note saying what it is', { field: 'note' });
      if (item.status === 'Promoted') return ok(422, result('rejected', { warnings: ['This item has already been promoted'] }));
      const target = command === 'inbox.discard' ? 'Discarded' : command === 'inbox.defer' ? 'Deferred' : 'Reviewed';
      if (command !== 'inbox.clarify') item.noted = [...(item.noted || []), { as: target, was: item.status }];   // the server notes it in Detail
      item.status = target;
      item.expected = { status: item.status };
      return ok(200, result('applied', { entity: item.ref,
        verifiedWhat: command === 'inbox.clarify' ? 'Item reads Reviewed, with your clarification in its detail' : `Item reads ${item.status}; its earlier status is noted in its detail`,
        next: command === 'inbox.clarify' ? 'Promote it when you are ready; the reconciler will read your note then.' : null }));
    }

    if (command === 'inbox.restore') {
      const item = data.inbox.items.find(i => i.ref.id === args.itemId);
      if (!item) return err(404, 'not_found', 'Inbox item not found');
      const s = stale(expected, item.expected); if (s) return s;
      if (item.status !== 'Deferred' && item.status !== 'Discarded') return ok(422, result('rejected', { warnings: [`This item is ${item.status}, not deferred or discarded`] }));
      const note = [...(item.noted || [])].reverse().find(n => n.as === item.status);
      if (!note) return ok(422, result('rejected', { warnings: ["The earlier status wasn't noted, so it can't be undone here. Change it in Notion."] }));
      item.status = note.was; item.expected = { status: item.status };
      return ok(200, result('applied', { entity: item.ref, verifiedWhat: `Item reads ${item.status} again` }));
    }

    if (command === 'decision.revise') {
      const d = data.decisions.find(x => x.ref.id === args.rowId);
      if (!d) return err(404, 'not_found', 'Decision not found');
      if (!expected) return err(400, 'invalid_args', 'expected is required for decisions', { field: 'expected' });
      const s = stale(expected, { status: d.expected.status, decision: d.answer?.decision ?? null }); if (s) return s;
      if (d.type === 'Plan Approval') return ok(422, result('rejected', { warnings: ["A plan's answer can't be changed once given. Ask for a revised plan instead."] }));
      if (d.status !== 'Decided') return ok(422, result('rejected', { warnings: [`This decision is ${d.status}, so there is no answer to change`] }));
      if (!d.allowedAnswers.includes(args.decision)) return err(422, 'validation_failed', `This row accepts: ${d.allowedAnswers.join(', ')}`, { field: 'decision' });
      const reasoning = typeof args.reasoning === 'string' && args.reasoning.trim() ? args.reasoning.trim() : null;
      if (!reasoning) return err(422, 'reason_required', 'Say why you are changing your answer', { field: 'reasoning' });
      const was = d.answer?.decision;
      d.answer = { decision: args.decision, reasoning: `${reasoning}\n\n(Changed from ${was}${d.answer?.reasoning ? `: ${d.answer.reasoning}` : ''})` };
      return ok(200, result('recorded', { entity: d.ref,
        verifiedWhat: `Decision reads Decided: ${args.decision}${was !== args.decision ? ` (was ${was})` : ''}, with your reasoning; the earlier answer is kept in the row`,
        next: 'Stored. Acting on this kind of decision arrives with Phase 7.' }));
    }

    if (command === 'milestone.complete' || command === 'milestone.reopen') {
      const m = allMilestones().find(x => x.ref.id === args.milestoneId);
      if (!m) return err(404, 'not_found', 'Milestone not found');
      if (!expected) return err(400, 'invalid_args', 'expected is required for milestone commands', { field: 'expected' });
      const s = stale(expected, m.expected); if (s) return s;
      if (command === 'milestone.complete') {
        if (m.status === 'Done') return ok(422, result('rejected', { warnings: ['Milestone is already Done'] }));
        const est = m.estHours;
        m.status = 'Done'; m.completionPercent = 100;
        if (est !== null) m.banking = { ...m.banking, state: 'banked', bankedHours: est, bankedOn: today, obsoleteHours: null };
        m.expected = { status: 'Done', completionPercent: 100, estHours: est, bankedHours: m.banking?.bankedHours ?? null, obsoleteHours: m.banking?.obsoleteHours ?? null };
        return ok(200, result('applied', { entity: m.ref, events: ['demo-event'],
          verifiedWhat: est === null ? 'Milestone reads Status Done, Completion 100 %' : `Milestone reads Status Done, Completion 100 %, Banked Hours ${est}, Banked On ${today}`,
          warnings: est === null ? ['Done, but no hours were banked because the milestone has no estimate'] : [] }));
      }
      if (m.status !== 'Done') return ok(422, result('rejected', { warnings: ['Milestone is not Done'] }));
      const p = args.completionPercent;
      if (!(typeof p === 'number' && p >= 0 && p <= 99)) return err(400, 'invalid_args', 'Completion must be from 0 to 99 %', { field: 'completionPercent' });
      if (!reasonText) return err(422, 'reason_required', 'Say why: a reason is needed for this change', { field: 'reason' });
      m.status = 'In Progress'; m.completionPercent = p;
      m.expected = { ...m.expected, status: 'In Progress', completionPercent: p };
      return ok(200, result('applied', { entity: m.ref, events: ['demo-event'], verifiedWhat: `Milestone reads Status In Progress, Completion ${p} %` }));
    }

    if (command === 'outcome.observe') {
      const d = data.detail[args.goalId];
      if (!d) return err(404, 'not_found', 'Goal not found');
      if (!d.goal.metric) return ok(422, result('rejected', { warnings: ['This goal has no metric yet'] }));
      const s = stale(expected, d.goal.expected || {}); if (s) return s;
      const { value, observedOn, evidence } = args;
      if (!(typeof value === 'number' && value >= 0)) return err(400, 'invalid_args', 'The value must be 0 or more', { field: 'value' });
      if (typeof observedOn !== 'string' || observedOn > today) return err(400, 'invalid_args', "The date can't be later than today", { field: 'observedOn' });
      if (typeof evidence !== 'string' || !evidence.trim()) return err(400, 'invalid_args', 'Say how you know: evidence is required', { field: 'evidence' });
      d.goal.expected = { observedValue: value, observedOn };
      const label = `${d.goal.metric} ${value} of ${d.goal.target ?? '?'}${d.goal.unit ? ` ${d.goal.unit}` : ''} (observed ${observedOn}, you)`;
      d.progress.outcome = { state: 'observed', observed: { value, on: observedOn, evidence: evidence.trim(), verified: false, source: 'you' }, label };
      const card = data.goalsList.find(g => g.ref.id === args.goalId); if (card) card.card.outcome = { state: 'observed', label };
      return ok(200, result('applied', { entity: d.goal.ref, events: ['demo-event'], verifiedWhat: `Goal reads Observed Value ${value}, Observed On ${observedOn}, Source You, Verified unchecked` }));
    }

    if (command === 'goal.plan') {
      const g = data.goalsList.find(x => x.ref.id === args.goalId);
      if (!g) return err(404, 'not_found', 'Goal not found');
      return ok(202, result('queued', { entity: g.ref, next: 'A plan will appear in Decisions in a few minutes, for your approval' }));
    }

    if (command === 'milestone.useTaskDerived' || command === 'milestone.setCompletion') {
      const m = allMilestones().find(x => x.ref.id === args.milestoneId);
      if (!m) return err(404, 'not_found', 'Milestone not found');
      if (!expected) return err(400, 'invalid_args', 'expected is required for milestone commands', { field: 'expected' });
      const s = stale(expected, m.expected); if (s) return s;
      if (m.status === 'Done') return ok(422, result('rejected', { warnings: ['Milestone is Done: reopen it first'] }));
      let value;
      if (command === 'milestone.useTaskDerived') {
        if (typeof m.taskDerivedPercent !== 'number' || m.taskDerivedPercent < 0 || m.taskDerivedPercent > 100) return ok(422, result('rejected', { warnings: ['Task-Derived % is not available for this milestone (no estimated tasks)'] }));
        value = Math.round(m.taskDerivedPercent * 10) / 10;
      } else {
        value = args.percent;
        if (!(typeof value === 'number' && value >= 0 && value <= 99)) return err(400, 'invalid_args', 'Completion must be 0–99 %; use complete for 100 %', { field: 'percent' });
        if (typeof m.completionPercent === 'number' && value < m.completionPercent && !reasonText) return err(422, 'reason_required', 'Say why: a reason is required when lowering Completion %', { field: 'reason' });
      }
      m.completionPercent = value; m.expected = { ...m.expected, completionPercent: value };
      return ok(200, result('applied', { entity: m.ref, verifiedWhat: `Milestone reads Completion ${value} %`,
        warnings: command === 'milestone.useTaskDerived' ? ['Accepted task-derived %'] : [] }));
    }

    return err(422, 'command_unavailable', `${command} is not available yet`);
  }

  function command(body, key) {
    counts.commands++;
    if (!key) return err(400, 'invalid_args', 'Idempotency-Key header is required', { field: 'Idempotency-Key' });
    const hash = JSON.stringify(body);
    const prior = idem.get(key);
    if (prior) {
      if (prior.hash !== hash) return err(409, 'idempotency_mismatch', 'This request id was already used for a different action');
      return { status: prior.status, body: prior.body.status ? { ...prior.body, replayed: true } : prior.body };
    }
    if (scenario === 'errors') return err(503, 'upstream_timeout', 'The server took too long; your action may still complete', { retryable: true });
    const out = exec(body || {});
    if (out.status < 500) idem.set(key, { hash, status: out.status, body: out.body });
    return out;
  }

  return {
    session: () => JSON.parse(JSON.stringify(session)),
    read: (resource, params) => JSON.parse(JSON.stringify(read(resource, params))),
    command: (body, key) => JSON.parse(JSON.stringify(command(body, key))),
    snapshot: () => ({ data, idem: [...idem], seq }),
    counts
  };
}
