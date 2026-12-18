// ===== Life OS Phase 4 shared helpers (lib p4-1) =====
// Pasted at the top of every Phase 4 Code node by build.sh. Edit src/lib.js, rebuild,
// re-paste. Pure functions only: no $env, no require, no network (Handoff: portability).

const LIB_VERSION = 'p4-lib-1';

// ---- Property specs: candidate names, allowed types, required. The resolver matches
// these against the live data-source schema, so a renamed property fails loudly.
const PROPS = {
  goals: {
    title: [['Goal', 'Name'], ['title'], true],
    status: [['Status'], ['select', 'status'], true],
    area: [['Area', 'Primary Area'], ['relation'], true],
    secondaryAreas: [['Secondary Areas', 'Secondary Area'], ['relation'], false],
    outcomeType: [['Outcome Type'], ['select'], true],
    metric: [['Metric'], ['rich_text'], true],
    baseline: [['Baseline'], ['number'], true],
    target: [['Target'], ['number'], true],
    unit: [['Unit'], ['rich_text'], true],
    startDate: [['Start Date'], ['date'], false],
    targetDate: [['Target Date'], ['date'], true],
    why: [['Why'], ['rich_text'], false],
    priority: [['Priority'], ['select'], false],
    timeHorizon: [['Time Horizon'], ['select'], false],
  },
  milestones: {
    title: [['Milestone', 'Name'], ['title'], true],
    goal: [['Goal'], ['relation'], true],
    sequence: [['Sequence'], ['number'], true],
    weight: [['Weight'], ['number'], true],
    dod: [['Definition of Done'], ['rich_text'], true],
    status: [['Status'], ['select', 'status'], true],
    estHours: [['Est. Hours', 'Est Hours', 'Estimated Hours'], ['number'], true],
    targetDate: [['Target Date'], ['date'], true],
    // Not in the live schema (Build Log §V: order is Sequence + Target Date). Optional:
    // written and verified only if someone adds it later.
    blockedBy: [['Blocked By'], ['relation'], false],
    rewardWorthy: [['Reward-worthy', 'Reward Worthy'], ['checkbox'], true],
    planRef: [['Plan Ref'], ['rich_text'], true],
  },
  projects: {
    title: [['Project', 'Name'], ['title'], true],
    goal: [['Goal'], ['relation'], true],
    status: [['Status'], ['select', 'status'], true],
    nextAction: [['Next Action'], ['relation'], true],
    area: [['Area', 'Primary Area'], ['relation'], false],
  },
  tasks: {
    title: [['Task', 'Name'], ['title'], true],
    project: [['Project'], ['relation'], true],
    milestone: [['Milestone'], ['relation'], true],
    area: [['Area', 'Primary Area'], ['relation'], true],
    status: [['Status'], ['select', 'status'], true],
    dod: [['Definition of Done'], ['rich_text'], true],
    estMinutes: [['Est. Minutes', 'Est Minutes', 'Estimated Minutes'], ['number'], true],
    energy: [['Energy'], ['select'], true],
    context: [['Context'], ['multi_select'], false],
    blockedBy: [['Blocked By'], ['relation'], true],
    createdBy: [['Created By'], ['select'], true],
    planRef: [['Plan Ref'], ['rich_text'], true],
  },
  areas: {
    title: [['Name', 'Area'], ['title'], true],
    targetPct: [['Target Allocation %', 'Target %'], ['number'], false],
  },
  decisions: {
    title: [['Decision', 'Name'], ['title'], true],
    status: [['Status'], ['select', 'status'], true],
    area: [['Area', 'Areas'], ['relation'], false],
    reason: [['Reason'], ['rich_text'], false],
    chosen: [['Chosen Option'], ['rich_text'], false],
    alternatives: [['Alternatives Considered'], ['rich_text'], false],
    date: [['Date'], ['date'], false],
    relatedGoal: [['Related Goal'], ['relation'], false],
    relatedProject: [['Related Project'], ['relation'], false],
  },
  capacity: {
    title: [['Profile Name', 'Name'], ['title'], true],
    status: [['Status'], ['select', 'status'], true],
    allocatable: [['Allocatable Hrs/Wk', 'Allocatable Hours/Wk'], ['number'], false],
    // Allocatable Hrs/Wk is a formula in Phase 1; n8n recomputes it from these.
    deepWeekday: [['Deep Hrs — Weekday'], ['number'], false],
    shallowWeekday: [['Shallow Hrs — Weekday'], ['number'], false],
    deepWeekend: [['Deep Hrs — Weekend Day'], ['number'], false],
    shallowWeekend: [['Shallow Hrs — Weekend Day'], ['number'], false],
    planningTarget: [['Planning Capacity Target %'], ['number'], false],
    effectiveFrom: [['Effective From'], ['date'], false],
  },
  dq: {
    title: [['Conflict', 'Title', 'Name'], ['title'], true],
    type: [['Type'], ['select'], true],
    status: [['Status'], ['select', 'status'], true],
    severity: [['Severity'], ['select'], false],
    detected: [['Detected'], ['date'], false],
    recommendation: [['Recommendation', 'CoS Recommendation'], ['rich_text'], true],
    rationale: [['Rationale'], ['rich_text'], true],
    options: [['Options & Costs', 'Options'], ['rich_text'], true],
    competing: [['Competing Items', "What's Competing"], ['rich_text'], false],
    yourDecision: [['Your Decision'], ['select'], true],
    yourReasoning: [['Your Reasoning'], ['rich_text'], true],
    appliedAt: [['Applied At'], ['date'], false],
    planJson: [['Plan JSON'], ['rich_text'], true],
    planId: [['Plan ID'], ['rich_text'], true],
    affectedGoals: [['Affected Goals'], ['relation'], false],
  },
};

// Select/status option names the workflows write or filter on. Checked against the
// schema so an unknown name never creates a stray option (Phase 3 doc §1).
const REQUIRED_OPTIONS = {
  goals: { status: ['Incubating', 'Active', 'Achieved', 'Abandoned', 'Superseded'],
           outcomeType: ['Milestone', 'Creation', 'Practice', 'Competitive', 'Ongoing'] },
  milestones: { status: ['Not Started', 'Done'] },
  projects: { status: ['Completed', 'Archived'] },
  tasks: { status: ['Inbox', 'Next', 'Completed', 'Cancelled'], createdBy: ['Decomposer'],
           energy: ['Deep', 'Shallow', 'Admin'] },
  decisions: { status: ['Active'] },
  capacity: { status: ['Active'] },
  dq: { type: ['Plan Approval'], status: ['Awaiting You', 'Decided', 'Applied'],
        yourDecision: ['Accepted', 'Modified', 'Rejected all'] },  // 'Chose alternative' also exists; plans don't use it
};

const TERMINAL_GOAL = ['achieved', 'abandoned', 'superseded'];
const TERMINAL_PROJECT = ['completed', 'archived'];
const CLOSED_TASK = ['completed', 'cancelled'];

function fail(msg) { throw new Error('[Phase 4] ' + msg); }
function normId(id) { return String(id || '').replace(/-/g, '').toLowerCase(); }
function sameId(a, b) { return normId(a) === normId(b) && normId(a) !== ''; }
function lc(s) { return String(s == null ? '' : s).trim().toLowerCase(); }

// ---- Schema resolution ----------------------------------------------------------
function optionNames(prop) {
  const holder = prop[prop.type];
  return holder && Array.isArray(holder.options) ? holder.options.map(o => o.name) : [];
}

function resolveOne(db, schemaProps, onlyKeys) {
  const spec = PROPS[db];
  const out = { names: {}, types: {}, options: {}, missing: [], wrongType: [], notes: [] };
  for (const key of Object.keys(spec)) {
    if (onlyKeys && !onlyKeys.includes(key)) continue;
    const [cands, types, required] = spec[key];
    let found = null;
    for (const c of cands) {
      const hit = Object.values(schemaProps).find(p => lc(p.name) === lc(c));
      if (hit) { found = hit; break; }
    }
    if (found && !types.includes(found.type)) {
      const msg = `${db}.${found.name} is ${found.type}, expected ${types.join('/')}`;
      (required ? out.wrongType : out.notes).push(msg + (required ? '' : ' (optional: ignored)'));
      out.names[key] = null;
      continue;
    }
    if (!found) { out.names[key] = null; if (required) out.missing.push(`${db}: "${cands[0]}"`); continue; }
    out.names[key] = found.name;
    out.types[key] = found.type;
    out.options[key] = optionNames(found);
  }
  const req = REQUIRED_OPTIONS[db] || {};
  for (const key of Object.keys(req)) {
    if (!out.names[key]) continue;
    for (const want of req[key]) {
      if (!out.options[key].some(o => lc(o) === lc(want))) {
        out.missing.push(`${db}.${out.names[key]}: option "${want}"`);
      }
    }
  }
  return out;
}

// S = resolved schema for all dbs. key lookup throws on a missing required property.
function N(S, db, key) {
  const n = S[db] && S[db].names[key];
  if (!n) fail(`property ${db}.${key} is not resolved`);
  return n;
}
function has(S, db, key) { return !!(S[db] && S[db].names[key]); }
function opt(S, db, key, wanted) {
  const o = (S[db].options[key] || []).find(x => lc(x) === lc(wanted));
  if (!o) fail(`option "${wanted}" missing on ${db}.${S[db].names[key]}`);
  return o;
}

// ---- Reading raw Notion pages ------------------------------------------------------
function plain(rt) { return Array.isArray(rt) ? rt.map(t => (t.plain_text != null ? t.plain_text : (t.text && t.text.content) || '')).join('') : ''; }

// Returns undefined if the property is absent, null if empty/unreadable.
// Formula and rollup values are NOT read (Handoff §5): they return null.
function readRaw(page, name) {
  if (!page || !page.properties || !name) return undefined;
  const p = page.properties[name];
  if (!p) return undefined;
  switch (p.type) {
    case 'title': return plain(p.title);
    case 'rich_text': return plain(p.rich_text);
    case 'number': return (p.number === undefined) ? null : p.number;
    case 'select': return p.select ? p.select.name : null;
    case 'status': return p.status ? p.status.name : null;
    case 'multi_select': return (p.multi_select || []).map(o => o.name);
    case 'date': return p.date ? p.date.start : null;
    case 'relation': return (p.relation || []).map(r => r.id);
    case 'checkbox': return p.checkbox === true;
    case 'url': return p.url == null ? null : p.url;
    default: return null;
  }
}
function rd(S, db, key, page) { return has(S, db, key) ? readRaw(page, N(S, db, key)) : undefined; }
function relationTruncated(page, name) { const p = page && page.properties && page.properties[name]; return !!(p && p.has_more); }

// ---- Writing ------------------------------------------------------------------------
function rt(text) {
  const s = String(text == null ? '' : text);
  if (s === '') return [];
  const chunks = [];
  for (let i = 0; i < s.length; i += 2000) chunks.push({ type: 'text', text: { content: s.slice(i, i + 2000) } });
  if (chunks.length > 100) fail(`text of ${s.length} chars exceeds Notion's 100-chunk limit`);
  return chunks;
}
function wr(S, db, key, value) {
  const name = N(S, db, key);
  const type = S[db].types[key];
  let body;
  switch (type) {
    case 'title': body = { title: rt(value) }; break;
    case 'rich_text': body = { rich_text: rt(value) }; break;
    case 'number': body = { number: value === undefined ? null : value }; break;
    case 'select': body = { select: value == null ? null : { name: opt(S, db, key, value) } }; break;
    case 'status': body = { status: { name: opt(S, db, key, value) } }; break;
    case 'multi_select': body = { multi_select: (value || []).map(v => ({ name: opt(S, db, key, v) })) }; break;
    case 'date': body = { date: value == null ? null : { start: value } }; break;
    case 'relation': body = { relation: (value || []).map(id => ({ id })) }; break;
    case 'checkbox': body = { checkbox: value === true }; break;
    default: fail(`cannot write ${db}.${name} of type ${type}`);
  }
  return [name, body];
}
function props(S, db, obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) { const [n, b] = wr(S, db, k, v); out[n] = b; }
  return out;
}

// ---- Filters --------------------------------------------------------------------------
function fEq(S, db, key, value) {
  const name = N(S, db, key), type = S[db].types[key];
  if (type === 'status') return { property: name, status: { equals: opt(S, db, key, value) } };
  if (type === 'select') return { property: name, select: { equals: opt(S, db, key, value) } };
  if (type === 'relation') return { property: name, relation: { contains: value } };
  if (type === 'rich_text') return { property: name, rich_text: { equals: value } };
  fail(`no equality filter for ${db}.${name} (${type})`);
}
function fStarts(S, db, key, prefix) { return { property: N(S, db, key), rich_text: { starts_with: prefix } }; }

// ---- Hashing (deterministic, dependency-free) -----------------------------------------
function stable(v) {
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
  return JSON.stringify(v === undefined ? null : v);
}
function cyrb53(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}
// Plan ID = hash of the plan body without its own plan_id field.
function planIdOf(plan) {
  const copy = Object.assign({}, plan); delete copy.plan_id;
  return 'p' + cyrb53(stable(copy)).toString(36);
}

// ---- Dates (Europe/London calendar dates as YYYY-MM-DD) --------------------------------
function localDate(d, tz) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
function addDays(ymd, n) {
  const [y, m, d] = ymd.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}
function daysBetween(a, b) {
  const pa = a.split('-').map(Number), pb = b.split('-').map(Number);
  return Math.round((Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) / 86400000);
}
function dateOnly(s) { return s == null ? null : String(s).slice(0, 10); }

function mapEnum(value, allowed) {
  const hit = allowed.find(a => lc(a) === lc(value));
  return hit === undefined ? null : hit;
}
// ===== end lib =====
