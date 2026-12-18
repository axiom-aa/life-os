// ---- Life OS S4 shared helpers (Progress Spec §6). Pasted at the top of each Code node. ----
const UUID_RE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;
const isUuid = v => typeof v === 'string' && UUID_RE.test(v);
const normId = v => String(v).replace(/-/g, '').toLowerCase();
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const isDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v + 'T00:00:00Z'));
const londonToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const shortDate = d => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;
const fmtH = n => (n === null || n === undefined) ? 'blank' : String(Math.round(n * 100) / 100);
const same = (a, b) => {
  const an = a === undefined || a === null, bn = b === undefined || b === null;
  if (an || bn) return an && bn;
  if (isNum(a) && isNum(b)) return Math.abs(a - b) < 1e-9;
  return a === b;
};
// Plain value of a Notion property as returned by GET /v1/pages/{id}. undefined = property missing.
function readProp(p) {
  if (!p || typeof p !== 'object') return undefined;
  switch (p.type) {
    case 'number': return p.number;
    case 'select': return p.select ? p.select.name : null;
    case 'status': return p.status ? p.status.name : null;
    case 'date': return p.date ? p.date.start : null;
    case 'checkbox': return p.checkbox === true;
    case 'title': return (p.title || []).map(t => t.plain_text || '').join('');
    case 'rich_text': return (p.rich_text || []).map(t => t.plain_text || '').join('');
    case 'relation': return (p.relation || []).map(r => r.id);
    case 'formula': { const f = p.formula || {}; const v = f[f.type]; return v === undefined ? null : (f.type === 'date' ? (v ? v.start : null) : v); }
    case 'rollup': { const r = p.rollup || {}; return r.type === 'number' ? r.number : null; }
    default: return null;
  }
}
// Notion property value for a write
function wProp(type, v) {
  switch (type) {
    case 'number': return { number: v === undefined ? null : v };
    case 'select': return { select: v == null ? null : { name: v } };
    case 'date': return { date: v == null ? null : { start: v } };
    case 'checkbox': return { checkbox: v === true };
    case 'rich_text': return { rich_text: v ? [{ type: 'text', text: { content: String(v).slice(0, 2000) } }] : [] };
    default: throw new Error('wProp: unsupported type ' + type);
  }
}
// Read-back value of a written property, normalised like the value we wrote
function readBack(page, name, type) {
  const v = readProp(page.properties ? page.properties[name] : undefined);
  if (type === 'rich_text') return v === undefined ? undefined : (v || null);
  return v;
}
function baseResult(requestId) {
  return { status: null, code: null, verified: false, verifiedWhat: null, next: null, entity: null,
           events: [], warnings: [], replayed: false, requestId: requestId || null };
}
function titleOf(props) {
  for (const k of Object.keys(props || {})) if (props[k] && props[k].type === 'title') return readProp(props[k]);
  return null;
}
// Milestone fields (Progress Spec §3.1, §6.2). type = Notion type used for writes.
const MS = {
  status:        { name: 'Status',          type: 'select',    label: 'Status' },
  estHours:      { name: 'Est. Hours',      type: 'number',    label: 'Est. Hours' },
  completionPct: { name: 'Completion %',    type: 'number',    label: 'Completion %' },
  bankedHours:   { name: 'Banked Hours',    type: 'number',    label: 'Banked Hours' },
  bankedOn:      { name: 'Banked On',       type: 'date',      label: 'Banked On' },
  obsoleteHours: { name: 'Obsolete Hours',  type: 'number',    label: 'Obsolete Hours' },
  scopeNote:     { name: 'Scope Note',      type: 'rich_text', label: 'Scope Note' },
  goal:          { name: 'Goal',            type: 'relation',  label: 'Goal' },
  taskDerived:   { name: 'Task-Derived %',  type: 'formula',   label: 'Task-Derived %' }
};
const GS = {
  observedValue: { name: 'Observed Value',       type: 'number',    label: 'Observed Value' },
  observedOn:    { name: 'Observed On',          type: 'date',      label: 'Observed On' },
  evidence:      { name: 'Observation Evidence', type: 'rich_text', label: 'Evidence' },
  obsSource:     { name: 'Observation Source',   type: 'select',    label: 'Source' },
  obsVerified:   { name: 'Observation Verified', type: 'checkbox',  label: 'Verified' }
};
const DS = { goals: 'e9cce342-1db9-47e9-9c78-ce683dbee867', milestones: 'a857ad40-8a6a-48da-9c80-55402a9e5114' };
function readFields(page, map) {
  const out = {}, missing = [];
  for (const [k, f] of Object.entries(map)) {
    const v = readProp(page.properties[f.name]);
    if (v === undefined) missing.push(f.name); else out[k] = v;
  }
  return { cur: out, missing };
}
// One readable line from an HTTP node error (Notion puts its message inside a JSON body)
function errLine(e) {
  const pick = x => typeof x === 'string' ? x : null;
  const raw = e == null ? 'no response' : (pick(e) || pick(e.message) || pick(e.description) || pick(e.error && e.error.message) || JSON.stringify(e));
  const m = raw.match(/message\\*"\s*:\s*\\*"([^"\\]+)/);
  return (m ? m[1] : raw.split('\n')[0]).slice(0, 200);
}
// Checks a GET page response: returns { error: result } or { page }
function checkPage(page, dsId, requestId, what) {
  const r = baseResult(requestId);
  if (!page || page.error || page.object !== 'page') {
    return { error: Object.assign(r, { status: 'failed', code: 'upstream_unavailable', warnings: ['notion_read_failed: ' + errLine(page && page.error)] }) };
  }
  if (page.in_trash || page.archived) return { error: Object.assign(r, { status: 'rejected', code: 'not_found', warnings: [what + ' is in the trash'] }) };
  const ds = page.parent && (page.parent.data_source_id || page.parent.database_id);
  if (!ds || normId(page.parent.data_source_id || '') !== normId(dsId)) return { error: Object.assign(r, { status: 'rejected', code: 'not_found', warnings: ['not a ' + what] }) };
  return { page };
}
// Builds a write: { properties, written: [{key,name,type,value}] }
function buildWrite(map, values, fault) {
  const properties = {}, written = [];
  for (const [k, v] of Object.entries(values)) {
    const f = map[k];
    const name = (fault && fault === k) ? f.name + ' (fault test)' : f.name;
    properties[name] = wProp(f.type, v);
    written.push({ key: k, name: f.name, type: f.type, value: v === undefined ? null : v, label: f.label });
  }
  return { properties, written };
}
function compareWritten(page, written) {
  const bad = [];
  for (const w of written) {
    const got = readBack(page, w.name, w.type);
    const want = w.type === 'rich_text' ? (w.value ? String(w.value).slice(0, 2000) : null) : w.value;
    if (!same(got, want)) bad.push(`${w.name}: wrote ${JSON.stringify(want)}, read ${JSON.stringify(got)}`);
  }
  return bad;
}
function describeWritten(prefix, written) {
  const parts = written.filter(w => w.key !== 'scopeNote' && w.key !== 'evidence').map(w => {
    if (w.type === 'checkbox') return `${w.label} ${w.value ? 'checked' : 'unchecked'}`;
    if (w.key === 'completionPct') return `Completion ${fmtH(w.value)} %`;
    if (w.type === 'number') return `${w.label} ${fmtH(w.value)}`;
    return `${w.label} ${w.value === null ? 'blank' : w.value}`;
  });
  return `${prefix} reads ${parts.join(', ')}`;
}
// ---- end helpers ----
