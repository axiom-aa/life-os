// ===== Import (P2d) helpers: read, check and map a lifeos.import.v1 answer. Pure: no $, no network. =====
// Shared by api-command's Import check / Import plan nodes (and copied into the PWA demo backend).
const IMPORT_LIMITS = { chars: 50000, goals: 8, items: 60 };
const IMPORT_APPS = ['ChatGPT', 'Claude', 'Gemini', 'Other'];
const MONTHS_I = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const iShort = d => `${Number(d.slice(8, 10))} ${MONTHS_I[Number(d.slice(5, 7)) - 1]}`;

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
    detail: null, alternatives: d.alternatives || null, area: nameOf(x.area.primary), parentKey: null, evidence: ev('') }); });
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
