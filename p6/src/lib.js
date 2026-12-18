// ===== Life OS Phase 6 shared helpers (lib p6-1) =====
// Pasted at the top of every 05_daily_briefing Code node by build.sh. Edit src/lib.js, rebuild,
// re-paste. Pure functions only: no $env, no require, no network (Handoff: portability).
const LIB_VERSION = 'p6-lib-1';

function fail(msg) { throw new Error('[06_review] ' + msg); }
const normId = v => String(v || '').replace(/-/g, '').toLowerCase();
const dash = id => { const h = normId(id); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`; };

// ---- Reading raw Notion pages (formulas and rollups as returned; never recomputed)
function readProp(p) {
  if (!p || typeof p !== 'object') return undefined;
  switch (p.type) {
    case 'number': return p.number;
    case 'select': return p.select ? p.select.name : null;
    case 'status': return p.status ? p.status.name : null;
    case 'multi_select': return (p.multi_select || []).map(o => o.name);
    case 'date': return p.date ? p.date.start : null;
    case 'checkbox': return p.checkbox === true;
    case 'title': return (p.title || []).map(t => t.plain_text || '').join('');
    case 'rich_text': return (p.rich_text || []).map(t => t.plain_text || '').join('');
    case 'relation': return (p.relation || []).map(r => r.id);
    case 'formula': { const f = p.formula || {}; const x = f[f.type]; return x === undefined ? null : (f.type === 'date' ? (x ? x.start : null) : x); }
    case 'rollup': { const r = p.rollup || {}; if (r.type === 'number') return r.number; if (r.type === 'date') return r.date ? r.date.start : null; if (r.type === 'array') return (r.array || []).map(readProp); return null; }
    default: return null;
  }
}
const P = page => (page && page.properties) || {};
const v = (page, name) => { const x = readProp(P(page)[name]); return x === undefined ? null : x; };
const text = (page, name) => { const x = v(page, name); return typeof x === 'string' && x.trim() ? x.trim() : null; };
const num = (page, name) => { const x = v(page, name); return typeof x === 'number' && isFinite(x) ? x : null; };
const rels = (page, name) => { const x = v(page, name); return Array.isArray(x) ? x : []; };
const titleOf = page => { for (const k of Object.keys(P(page))) if (P(page)[k] && P(page)[k].type === 'title') return readProp(P(page)[k]) || 'Untitled'; return 'Untitled'; };
const hasProp = (page, name) => Object.prototype.hasOwnProperty.call(P(page), name);

// ---- Dates (Europe/London calendar dates, YYYY-MM-DD)
const londonDate = d => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const day = x => (typeof x !== 'string' || !x ? null : x.length <= 10 ? x : londonDate(new Date(x)));
const dateOf = (page, name) => day(v(page, name));
function addDays(ymd, n) { const [y, m, d] = ymd.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); }
function daysBetween(a, b) { const pa = a.split('-').map(Number), pb = b.split('-').map(Number); return Math.round((Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) / 86400000); }
const DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function weekdayOf(ymd) { const [y, m, d] = ymd.split('-').map(Number); return DOW[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]; }
const isWeekend = ymd => ['Saturday', 'Sunday'].includes(weekdayOf(ymd));
const shortDate = d => `${weekdayOf(d).slice(0, 3)} ${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;
const longDate = d => `${weekdayOf(d)} ${Number(d.slice(8, 10))} ${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][Number(d.slice(5, 7)) - 1]}`;

// ---- Labels
const round = (x, dp = 1) => (x === null || x === undefined ? null : Math.round(x * 10 ** dp) / 10 ** dp);
const fmtNum = x => (Number.isInteger(x) ? String(x) : String(round(x, 1)));
const fmtMin = m => { const h = Math.floor(m / 60), r = Math.round(m % 60); return h && r ? `${h} h ${r} min` : h ? `${h} h` : `${r} min`; };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const inDays = n => (n === 0 ? 'today' : n === 1 ? 'tomorrow' : n < 0 ? `${plural(-n, 'day')} overdue` : `in ${n} days`);

// ---- Sensitivity (contract §13). Private → true; Normal → false; missing/unreadable → null (fail closed).
function privacyOf(page, ds) {
  if (ds === 'areas') { const s = text(page, 'Default Sensitivity'); return s === 'Private' ? true : s === 'Normal' ? false : null; }
  const s = v(page, 'Effective Sensitivity');
  if (typeof s !== 'string') return null;
  if (/failing closed|unknown|missing/i.test(s)) return null;
  if (/private/i.test(s)) return true;
  if (/normal/i.test(s)) return false;
  return null;
}

// ---- Goal health formula text → contract value (same mapping as api-read)
function healthOf(s) {
  if (typeof s !== 'string' || !s.trim()) return null;
  for (const [re, val] of [[/on track/i, 'On Track'], [/slipping/i, 'Slipping'], [/at risk/i, 'At Risk'], [/failing/i, 'Failing'], [/ahead/i, 'On Track']]) if (re.test(s)) return val;
  return null;
}

// Reason codes for deferrals (Phase 5 design §3 5A step 4). Order = how they are listed.
// ---- Phase 6: the four-way classification (Build Guide §7.1; Phase 6 design §1, P6-3: code, no AI)
const ANSWERS = ['out_of_time', 'more_important', 'bigger', 'avoiding'];   // "Done" goes through task.complete
const ANSWER_LABELS = { out_of_time: 'Ran out of time', more_important: 'Something more important came up', bigger: 'Turned out bigger', avoiding: 'Avoiding it' };
// dayOver: true = the day was planned over capacity, false = it fitted, null = unknown (no briefing or capacity unknown).
// "Ran out of time" is Failure only when the day is known to have fitted; otherwise the day itself wasn't planned to fit.
function classify(answer, dayOver) {
  switch (answer) {
    case 'more_important': return 'reprioritisation';
    case 'bigger': return 'bad_planning';
    case 'avoiding': return 'avoidance';
    case 'out_of_time': return dayOver === false ? 'failure' : 'bad_planning';
    default: return null;
  }
}
const CLASS_LABELS = { failure: 'Failure', reprioritisation: 'Legitimate reprioritisation', bad_planning: 'Bad planning', avoidance: 'Avoidance', unreviewed: 'Unreviewed' };
// ===== end lib =====
