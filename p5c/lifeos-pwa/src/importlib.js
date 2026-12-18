// Copied from api-command (src/import_lib.js) so the demo backend checks a pasted answer exactly as the server does.
// ===== Import (P2d) helpers: read, check and map a lifeos.import.v1 answer. Pure: no $, no network. =====
// Shared by api-command's Import check / Import plan nodes (and copied into the PWA demo backend).
const IMPORT_LIMITS = { chars: 50000, goals: 8, items: 60 };
const IMPORT_APPS = ['ChatGPT', 'Claude', 'Gemini', 'Other'];
const MONTHS_I = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const iShort = d => `${Number(d.slice(8, 10))} ${MONTHS_I[Number(d.slice(5, 7)) - 1]}`;

// The first JSON object in the pasted text: a fenced block if there is one, else the outermost braces.
// Tolerates trailing commas, and curly quotes when nothing else parses.
function importExtract(text) {
  const t = String(text || '');
  const fence = t.match(/```(?:json|JSON)?\s*([\s\S]*?)```/);
  let body = fence ? fence[1] : t;
  const a = body.indexOf('{'), b = body.lastIndexOf('}');
  if (a < 0 || b <= a) return { error: 'No JSON found. Copy the whole code block the chat sent back.' };
  body = body.slice(a, b + 1);
  const noTrailing = s => s.replace(/,\s*([}\]])/g, '$1');
  const tries = [body, noTrailing(body), noTrailing(body.replace(/[“”]/g, '"').replace(/[‘’]/g, "'"))];
  let lastErr = null;
  for (const s of tries) { try { const o = JSON.parse(s); if (o && typeof o === 'object' && !Array.isArray(o)) return { obj: o }; } catch (e) { lastErr = e; } }
  return { error: `The JSON is broken (${String(lastErr && lastErr.message || 'unreadable').slice(0, 80)}). Ask the chat: "Send it again as one valid JSON block."` };
}

const iStr = (v, n) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
const iText = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
function iNum(v) {
  if (typeof v === 'number' && isFinite(v)) return v;
  if (typeof v === 'string' && /^\s*-?[\d,]+(\.\d+)?\s*$/.test(v)) { const n = Number(v.replace(/[,\s]/g, '')); return isFinite(n) ? n : null; }
  return null;
}
function iDate(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v.trim())) return null;
  const d = new Date(v.trim() + 'T00:00:00Z');
  return isNaN(d) || d.toISOString().slice(0, 10) !== v.trim() ? null : v.trim();
}
const iEnum = (v, list, dflt) => { const s = iStr(v, 40).toLowerCase(); const hit = list.find(x => x.toLowerCase() === s); return hit === undefined ? dflt : hit; };
const iList = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);

// Checks and normalises the parsed object. Unknown fields are ignored; bad values become null with a warning.
function importNormalise(o) {
  const errors = [], warnings = [];
  if (o.format !== 'lifeos.import.v1') {
    if (!Array.isArray(o.goals)) return { errors: ['This is not a Life OS import (no "goals" list). Paste the answer to the Life OS prompt.'] };
    warnings.push('The answer did not say "format": "lifeos.import.v1"; read it anyway.');
  }
  const src = o.source && typeof o.source === 'object' ? o.source : {};
  const goalsIn = Array.isArray(o.goals) ? o.goals : [];
  if (goalsIn.length > IMPORT_LIMITS.goals) errors.push(`${goalsIn.length} goals: import at most ${IMPORT_LIMITS.goals} at a time. Ask the chat to split them, or import the rest from a second answer.`);
  const seen = new Set();
  const refOf = (v, prefix, i) => { let r = iStr(v, 20) || `${prefix}${i + 1}`; if (seen.has(r)) r = `${prefix}${i + 1}#${seen.size}`; seen.add(r); return r; };
  const goals = goalsIn.slice(0, IMPORT_LIMITS.goals).map((g, i) => {
    g = g && typeof g === 'object' ? g : {};
    const m = g.metric && typeof g.metric === 'object' ? g.metric : {};
    const ms = iList(g.milestones, 20).map((x, j) => ({ seq: j + 1, title: iStr(x && x.title, 180), done_when: iText(x && x.done_when, 500),
      est_hours: (n => (n !== null && n > 0 && n <= 2000 ? n : null))(iNum(x && x.est_hours)), target_date: iDate(x && x.target_date),
      status: iEnum(x && x.status, ['not_started', 'in_progress', 'done'], 'not_started') })).filter(x => x.title);
    const steps = iList(g.first_steps, 20).map(x => ({ title: iStr(x && x.title, 180), done_when: iText(x && x.done_when, 500),
      est_minutes: (n => (n !== null && n > 0 && n <= 600 ? Math.round(n) : null))(iNum(x && x.est_minutes)) })).filter(x => x.title);
    let plan = iEnum(g.plan_detail, ['detailed', 'outline', 'none'], null);
    if (plan === null) plan = ms.length || steps.length ? 'outline' : 'none';
    if (plan !== 'none' && !ms.length && !steps.length) plan = 'none';
    const out = {
      ref: refOf(g.ref, 'G', i), title: iStr(g.title, 180), why: iText(g.why, 500),
      primary_area: iStr(g.primary_area || g.life_area, 60), secondary_areas: iList(g.secondary_areas, 4).map(x => iStr(x, 60)).filter(Boolean),
      status: iEnum(g.status, ['committed', 'considering', 'paused', 'done', 'dropped'], 'committed'),
      outcome_type: iEnum(g.outcome_type, ['Milestone', 'Creation', 'Practice', 'Competitive', 'Ongoing'], null),
      metric: { name: iStr(m.name, 120), unit: iStr(m.unit, 30), start_value: iNum(m.start_value), current_value: iNum(m.current_value),
        current_as_of: iDate(m.current_as_of), target: iNum(m.target) },
      target_date: iDate(g.target_date), target_date_set_by: iEnum(g.target_date_set_by, ['me', 'assistant'], null),
      plan_detail: plan, milestones: plan === 'none' ? [] : ms, first_steps: plan === 'none' ? [] : steps,
      done_so_far: iList(g.done_so_far, 20).map(x => iStr(x, 300)).filter(Boolean), open_questions: iList(g.open_questions, 10).map(x => iStr(x, 300)).filter(Boolean),
      evidence: iText(g.evidence, 300), confidence: iEnum(g.confidence, ['stated', 'inferred'], 'stated'),
    };
    if (!out.title) errors.push(`Goal ${i + 1} has no title.`);
    if (g.target_date && !out.target_date) warnings.push(`"${out.title}": target date "${String(g.target_date).slice(0, 20)}" isn't a real date; left empty.`);
    return out;
  });
  const goalRefs = new Set(goals.map(g => g.ref));
  const projects = iList(o.projects, 30).map((p, i) => {
    p = p && typeof p === 'object' ? p : {};
    const goal_ref = iStr(p.goal_ref, 20);
    if (goal_ref && !goalRefs.has(goal_ref)) warnings.push(`Project "${iStr(p.title, 60)}" points at goal ${goal_ref}, which isn't in the answer; imported on its own.`);
    return { ref: refOf(p.ref, 'P', i), title: iStr(p.title, 180), goal_ref: goalRefs.has(goal_ref) ? goal_ref : null,
      primary_area: iStr(p.primary_area || p.life_area, 60), status: iEnum(p.status, ['active', 'planned', 'paused', 'done'], 'planned'), why: iText(p.why, 500) };
  }).filter(p => p.title);
  const projRefs = new Set(projects.map(p => p.ref));
  const tasks = iList(o.tasks, 40).map(t => {
    t = t && typeof t === 'object' ? t : {};
    const pr = iStr(t.project_ref, 20), gr = iStr(t.goal_ref, 20);
    return { title: iStr(t.title, 180), project_ref: projRefs.has(pr) ? pr : null, goal_ref: goalRefs.has(gr) ? gr : null, due: iDate(t.due),
      est_minutes: (n => (n !== null && n > 0 && n <= 600 ? Math.round(n) : null))(iNum(t.est_minutes)) };
  }).filter(t => t.title);
  const decisions = iList(o.decisions, 20).map(d => (d && typeof d === 'object' ? { title: iStr(d.decision || d.title, 180), reason: iText(d.reason, 500),
    alternatives: iText(d.alternatives, 500), date: iDate(d.date) } : {})).filter(d => d.title);
  const commitments = iList(o.commitments, 20).map(c => (c && typeof c === 'object' ? { title: iStr(c.what || c.title, 180), to_whom: iStr(c.to_whom, 60),
    due: iDate(c.due) } : {})).filter(c => c.title);
  const ideas = iList(o.ideas, 30).map(x => (x && typeof x === 'object' ? { title: iStr(x.title, 180), why: iText(x.why, 500), primary_area: iStr(x.primary_area || x.life_area, 60),
    suggested_by: iEnum(x.suggested_by, ['me', 'assistant'], 'me') } : {})).filter(x => x.title);
  const total = goals.length + projects.length + tasks.length + decisions.length + commitments.length + ideas.length;
  if (!total) errors.push('Nothing to import: the answer has no goals, projects, tasks, decisions, commitments or ideas.');
  if (total > IMPORT_LIMITS.items) errors.push(`${total} items: import at most ${IMPORT_LIMITS.items} at a time.`);
  const data = { source: { app: iStr(src.app, 30), chat_title: iStr(src.chat_title, 120), discussed_from: iDate(src.discussed_from), discussed_to: iDate(src.discussed_to) },
    summary: iText(o.summary, 500), goals, projects, tasks, decisions, commitments, ideas };
  return { errors, warnings, data };
}

// Stable 128-bit hash of the normalised data: the same answer pasted twice gives the same hash, whatever its spacing.
function importHash(data) {
  const canon = v => Array.isArray(v) ? `[${v.map(canon).join(',')}]` : v && typeof v === 'object'
    ? `{${Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',')}}` : JSON.stringify(v === undefined ? null : v);
  const s = canon(data);
  const h32 = seed => { let x = seed >>> 0; for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619) >>> 0; } return x.toString(16).padStart(8, '0'); };
  return [2166136261, 3735928559, 2654435761, 1597334677].map(h32).join('');
}

// Area names from the chat → your Areas: case, spacing and "&"/"and" ignored.
const iAreaKey = s => String(s || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
function importAreaMatch(name, areas) { const k = iAreaKey(name); if (!k) return null; const a = areas.find(x => iAreaKey(x.title) === k); return a ? a.id : null; }

// What would happen to each item (the preview the app shows). Keys are stable across preview and start.
function importItems(data, areas) {
  const items = [];
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  for (const g of data.goals) {
    const primary = importAreaMatch(g.primary_area, areas);
    const secondary = g.secondary_areas.map(x => importAreaMatch(x, areas)).filter(id => id && id !== primary);
    const steps = g.milestones.length || g.first_steps.length;
    const lockedNote = g.status === 'done' ? 'Not imported: done before the import' : g.status === 'dropped' ? 'Not imported: dropped in that chat' : null;
    const note = lockedNote || (g.status === 'committed'
      ? `New goal, Incubating · ${steps ? `plan of ${plural(g.milestones.length || g.first_steps.length, g.milestones.length ? 'checkpoint' : 'first step')} for your approval` : 'no plan yet: plan it later'}`
      : `Inbox, as an aspiration (${g.status} in that chat)`);
    items.push({ key: `goal:${g.ref}`, kind: 'goal', title: g.title, note, include: !lockedNote, locked: !!lockedNote, parentKey: null,
      area: { primary, secondary }, needsArea: !primary,
      details: { why: g.why || null, outcomeType: g.outcome_type, metric: g.metric.name || null, unit: g.metric.unit || null, start: g.metric.start_value,
        current: g.metric.current_value, target: g.metric.target, targetDate: g.target_date, targetDateSetBy: g.target_date_set_by,
        checkpoints: g.milestones.length, firstSteps: g.first_steps.length, doneSoFar: g.done_so_far.length, confidence: g.confidence } });
  }
  for (const p of data.projects) {
    const locked = p.status === 'done';
    items.push({ key: `project:${p.ref}`, kind: 'project', title: p.title, include: !locked, locked,
      note: locked ? 'Not imported: done before the import' : `New project, Incubating${p.goal_ref ? ' · under its goal' : ''}`,
      parentKey: p.goal_ref ? `goal:${p.goal_ref}` : null, area: { primary: importAreaMatch(p.primary_area, areas), secondary: [] }, needsArea: false, details: {} });
  }
  data.tasks.forEach((t, i) => items.push({ key: `task:${i}`, kind: 'task', title: t.title, include: true, locked: false,
    note: `Task, status Inbox${t.due ? ` · due ${t.due}` : ''}`, parentKey: t.project_ref ? `project:${t.project_ref}` : t.goal_ref ? `goal:${t.goal_ref}` : null,
    area: { primary: null, secondary: [] }, needsArea: false, details: { due: t.due, estMinutes: t.est_minutes } }));
  data.decisions.forEach((d, i) => items.push({ key: `decision:${i}`, kind: 'decision', title: d.title, include: true, locked: false,
    note: 'Decision, in force: future plans follow it', parentKey: null, area: { primary: null, secondary: [] }, needsArea: false, details: { reason: d.reason || null } }));
  data.commitments.forEach((c, i) => items.push({ key: `commitment:${i}`, kind: 'commitment', title: c.title, include: true, locked: false,
    note: 'Listed for you to confirm: commitments are never recorded automatically', parentKey: null, area: { primary: null, secondary: [] }, needsArea: false,
    details: { toWhom: c.to_whom || null, due: c.due } }));
  data.ideas.forEach((x, i) => items.push({ key: `idea:${i}`, kind: 'idea', title: x.title, include: x.suggested_by === 'me', locked: false,
    note: x.suggested_by === 'me' ? 'Inbox, as an idea' : 'Suggested by the assistant, not by you: tick to keep it as an Inbox idea', parentKey: null,
    area: { primary: importAreaMatch(x.primary_area, areas), secondary: [] }, needsArea: false, details: { suggestedBy: x.suggested_by } }));
  // Items with no Area of their own take their parent's, else the first goal's; only goals must have their own
  const firstGoal = items.find(x => x.kind === 'goal' && x.include);
  for (const x of items) {
    if (x.kind === 'goal' || x.area.primary) continue;
    const parent = x.parentKey && items.find(y => y.key === x.parentKey);
    const via = parent && (parent.area.primary || (parent.parentKey && (items.find(y => y.key === parent.parentKey) || {}).area?.primary));
    x.area.primary = via || (firstGoal && firstGoal.area.primary) || null;
    x.needsArea = !x.area.primary && x.kind !== 'idea';
  }
  return items;
}

// The job import_chat carries out, from the preview items plus your choices (include list and Area changes).
function importJob(data, areas, include, choices, ctx) {
  const items = importItems(data, areas);
  const inc = new Set(Array.isArray(include) ? include.map(String) : []);
  const areaById = id => areas.find(a => String(a.id).replace(/-/g, '') === String(id || '').replace(/-/g, '')) || null;
  const errors = [];
  const pick = new Map();
  for (const x of items) {
    if (x.locked || !inc.has(x.key)) continue;
    const ch = choices && typeof choices[x.key] === 'object' && choices[x.key] ? choices[x.key] : {};
    let primary = ch.primary !== undefined ? ch.primary : x.area.primary;
    if (ch.primary !== undefined && ch.primary !== null && !areaById(ch.primary)) { errors.push(`That Area was not found (${x.title}).`); continue; }
    let secondary = Array.isArray(ch.secondary) ? ch.secondary.filter(id => areaById(id)) : x.area.secondary;
    pick.set(x.key, { ...x, area: { primary, secondary: secondary.filter(id => id !== primary) } });
  }
  // A child whose parent is included takes the parent's Area unless you chose one
  for (const x of pick.values()) {
    if (x.kind === 'goal' || (choices && choices[x.key] && choices[x.key].primary !== undefined)) continue;
    const parent = x.parentKey && pick.get(x.parentKey);
    if (parent && parent.area.primary) x.area.primary = parent.area.primary;
  }
  for (const x of pick.values()) if (!x.area.primary && x.kind !== 'idea') errors.push(`Choose an Area for "${x.title}".`);
  if (!pick.size) errors.push('Nothing is ticked to import.');
  if (errors.length) return { errors };
  const nameOf = id => (areaById(id) || {}).title || null;
  const label = ctx.label || `${ctx.app} — ${data.source.chat_title || data.summary.slice(0, 60) || 'imported chat'}`;
  const job = { label, labelDated: `${label}, ${iShort(ctx.today)}`, app: ctx.app, today: ctx.today, summary: data.summary, goals: [], others: [], tasks: [] };
  const D = iShort(ctx.today);
  const ev = s => s || `From ${label} (imported ${D})`;
  for (const g of data.goals) {
    const x = pick.get(`goal:${g.ref}`); if (!x) continue;
    const goal = { key: x.key, ladder: g.status === 'committed' ? 'GOAL' : 'ASPIRATION', title: g.title, why: g.why || null, area: nameOf(x.area.primary),
      areaId: x.area.primary, secondaryAreaIds: x.area.secondary, evidence: ev(g.evidence), metricName: g.metric.name || null, metricUnit: g.metric.unit || null };
    if (goal.ladder === 'GOAL') {
      goal.writes = { outcomeType: g.outcome_type, baseline: g.metric.start_value, target: g.metric.target, targetDate: g.target_date };
      goal.observation = g.metric.current_value === null ? null : { value: g.metric.current_value, on: g.metric.current_as_of && g.metric.current_as_of <= ctx.today ? g.metric.current_as_of : ctx.today };
      goal.before = { doneSoFar: g.done_so_far, openQuestions: g.open_questions, targetDateSetBy: g.target_date_set_by };
      goal.plan = g.plan_detail !== 'none' && (g.milestones.length || g.first_steps.length)
        ? { label: job.labelDated, milestones: g.milestones, first_steps: g.first_steps, done_so_far: g.done_so_far, open_questions: g.open_questions } : null;
    } else goal.detail = [g.why, g.milestones.length ? `Had a plan of ${g.milestones.length} checkpoints in that chat.` : ''].filter(Boolean).join(' ') || null;
    job.goals.push(goal);
  }
  for (const p of data.projects) {
    const x = pick.get(`project:${p.ref}`); if (!x) continue;
    job.others.push({ key: x.key, ladder: 'PROJECT', title: p.title, why: p.why || null, area: nameOf(x.area.primary), parentKey: pick.has(x.parentKey || '') ? x.parentKey : null, evidence: ev('') });
  }
  data.decisions.forEach((d, i) => { const x = pick.get(`decision:${i}`); if (x) job.others.push({ key: x.key, ladder: 'DECISION', title: d.title, why: d.reason || null,
    detail: d.alternatives ? `Alternatives considered: ${d.alternatives}` : null, area: nameOf(x.area.primary), parentKey: null, evidence: ev('') }); });
  data.commitments.forEach((c, i) => { const x = pick.get(`commitment:${i}`); if (x) job.others.push({ key: x.key, ladder: 'COMMITMENT', title: c.title, area: nameOf(x.area.primary),
    people: c.to_whom && !/^(self|me|myself)$/i.test(c.to_whom) ? [c.to_whom] : [], due: c.due, parentKey: null, evidence: ev('') }); });
  data.ideas.forEach((d, i) => { const x = pick.get(`idea:${i}`); if (x) job.others.push({ key: x.key, ladder: 'IDEA', title: d.title, why: d.why || null,
    area: nameOf(x.area.primary), parentKey: null, evidence: ev(d.suggested_by === 'assistant' ? `Suggested by the assistant in ${label}; kept by you` : '') }); });
  data.tasks.forEach((t, i) => { const x = pick.get(`task:${i}`); if (x) job.tasks.push({ key: x.key, ladder: 'TASK', title: t.title, area: nameOf(x.area.primary),
    parentKey: pick.has(x.parentKey || '') ? x.parentKey : null, due: t.due, estMinutes: t.est_minutes, evidence: ev('') }); });
  const usedAreas = [...pick.values()].map(x => x.area.primary).filter(Boolean);
  job.private = usedAreas.some(id => (areaById(id) || {}).private === true);
  job.primaryAreaId = (job.goals[0] && job.goals[0].areaId) || usedAreas[0] || null;
  job.count = pick.size;
  return { job };
}
// ===== end import helpers =====

export { IMPORT_LIMITS, importExtract, importNormalise, importHash, importItems, importJob, importAreaMatch };
