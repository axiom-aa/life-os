// Local harness: runs the S4 Code nodes wired as in n8n, against an in-memory Notion and a real Postgres 16
// loaded with Progress Spec §5 DDL. Synthetic data only.
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const SRC = path.join(__dirname, '..', 'src');
const LIB = fs.readFileSync(path.join(SRC, 'lib.js'), 'utf8');

function runCode(file, input, nodes = {}) {
  const code = fs.readFileSync(path.join(SRC, file + '.js'), 'utf8');
  const wrap = items => ({ first: () => items[0], all: () => items, last: () => items[items.length - 1] });
  const $input = wrap(input.map(j => ({ json: j })));
  const $ = name => { if (!(name in nodes)) throw new Error(`${file}: node ${name} not available`); return wrap(nodes[name].map(j => ({ json: j }))); };
  const body = process.env.SHAKE ? require('child_process').execFileSync('python3', ['-c', "import sys;sys.path.insert(0,'/home/claude/s4/build');from shake import shake;print(shake(open(sys.argv[1]).read()))", path.join(SRC, file + '.js')]).toString() : LIB + '\n' + code;
  const fn = new Function('$input', '$', body);
  const out = fn($input, $);
  return out.map(i => i.json);
}

// ---------- in-memory Notion ----------
const DS = { goals: 'e9cce342-1db9-47e9-9c78-ce683dbee867', milestones: 'a857ad40-8a6a-48da-9c80-55402a9e5114', tasks: '677c42f7-3830-4a41-ab50-db4cd9d4496f' };
const SCHEMA = {
  milestones: { Milestone: 'title', Status: ['select', ['Not Started', 'In Progress', 'Blocked', 'Done']], 'Est. Hours': 'number', 'Completion %': 'number',
    'Banked Hours': 'number', 'Banked On': 'date', 'Obsolete Hours': 'number', 'Scope Note': 'rich_text', Goal: 'relation', Weight: 'number', Tasks: 'relation' },
  goals: { Goal: 'title', Status: ['select', ['Incubating', 'Active']], 'Observed Value': 'number', 'Observed On': 'date', 'Observation Evidence': 'rich_text',
    'Observation Source': ['select', ['You', 'Workflow']], 'Observation Verified': 'checkbox' },
  tasks: { Task: 'title', 'Actual Minutes': 'number', Milestone: 'relation' }
};
class Notion {
  constructor() { this.pages = {}; this.n = 0; this.writes = 0; }
  id() { this.n++; return `4253955f-f96c-81${String(this.n).padStart(2, '0')}-8000-${String(this.n).padStart(12, '0')}`; }
  create(kind, vals) {
    const id = this.id();
    this.pages[id] = { kind, vals: Object.assign({}, vals), in_trash: false };
    return id;
  }
  raw(id) { return this.pages[id]; }
  wrapVal(type, v) {
    const t = Array.isArray(type) ? type[0] : type;
    switch (t) {
      case 'title': return { type: 'title', title: v ? [{ plain_text: v }] : [] };
      case 'rich_text': return { type: 'rich_text', rich_text: v ? [{ plain_text: v }] : [] };
      case 'number': return { type: 'number', number: v === undefined ? null : v };
      case 'select': return { type: 'select', select: v == null ? null : { name: v } };
      case 'date': return { type: 'date', date: v == null ? null : { start: v, end: null } };
      case 'checkbox': return { type: 'checkbox', checkbox: !!v };
      case 'relation': return { type: 'relation', relation: (v || []).map(x => ({ id: x })) };
    }
  }
  formulas(p) {
    const v = p.vals, f = {};
    if (p.kind === 'milestones') {
      const blank = x => x === null || x === undefined;
      const isBanked = v.Status === 'Done' && !blank(v['Banked Hours']);
      const ov = blank(v['Obsolete Hours']) ? 0 : v['Obsolete Hours'];
      const size = isBanked ? v['Banked Hours'] - ov : (blank(v['Est. Hours']) ? null : v['Est. Hours']);
      const known = !blank(v['Completion %']) || v.Status === 'Not Started';
      const done = isBanked ? v['Banked Hours'] - ov : (blank(v['Est. Hours']) || !known ? null : v['Est. Hours'] * (blank(v['Completion %']) ? 0 : v['Completion %']) / 100);
      let bc = '';
      if (v.Status === 'Done' && blank(v['Banked Hours']) && blank(v['Est. Hours'])) bc = '⚠ Done, no estimate: not banked';
      else if (v.Status === 'Done' && blank(v['Banked Hours'])) bc = '⚠ Done, not banked yet';
      else if (v.Status !== 'Done' && !blank(v['Banked Hours'])) bc = `⚠ Reopened, was banked ${v['Banked Hours']} h`;
      else if (ov > (blank(v['Banked Hours']) ? 0 : v['Banked Hours'])) bc = '⚠ Obsolete exceeds banked';
      else if (v.Status !== 'Done' && blank(v['Est. Hours'])) bc = '⚠ No estimate';
      f['Is Banked'] = { type: 'formula', formula: { type: 'boolean', boolean: isBanked } };
      f['Scope Size Hours'] = { type: 'formula', formula: { type: 'number', number: size } };
      f['Scope Done Hours'] = { type: 'formula', formula: { type: 'number', number: done } };
      f['Banking Check'] = { type: 'formula', formula: { type: 'string', string: bc } };
      f['Task-Derived %'] = { type: 'formula', formula: { type: 'number', number: v._taskDerived === undefined ? null : v._taskDerived } };
    }
    return f;
  }
  get(id) {
    const p = this.pages[id];
    if (!p) return { error: { message: 'Could not find page with ID: ' + id, status: 404 } };
    const props = {};
    for (const [name, type] of Object.entries(SCHEMA[p.kind])) props[name] = this.wrapVal(type, p.vals[name]);
    Object.assign(props, this.formulas(p));
    return { object: 'page', id, url: 'https://www.notion.so/' + id.replace(/-/g, ''), in_trash: p.in_trash, archived: p.in_trash,
      parent: { type: 'data_source_id', data_source_id: DS[p.kind], database_id: 'x' }, properties: props };
  }
  patch(id, body) {
    const p = this.pages[id];
    if (!p) return { error: { message: 'Could not find page', status: 404 } };
    if (this.failNextPatch) { this.failNextPatch = false; return { error: { message: 'Service unavailable\nmore', status: 503 } }; }
    if (this.timeoutLanded) { this.timeoutLanded = false; const ok = this.patch(id, body); return ok.error ? ok : { error: { message: 'timeout of 30000ms exceeded' } }; }
    const schema = SCHEMA[p.kind];
    const next = Object.assign({}, p.vals);
    for (const [name, val] of Object.entries(body.properties || {})) {
      if (!(name in schema)) return { error: { message: `${name} is not a property that exists.`, status: 400 } };
      const t = Array.isArray(schema[name]) ? schema[name][0] : schema[name];
      if (!(t in val)) return { error: { message: `${name} is expected to be ${t}.`, status: 400 } };
      const x = val[t];
      if (t === 'select') { if (x && !schema[name][1].includes(x.name)) return { error: { message: 'Invalid select option ' + x.name, status: 400 } }; next[name] = x ? x.name : null; }
      else if (t === 'date') next[name] = x ? x.start : null;
      else if (t === 'rich_text') { if (x.some(r => r.text.content.length > 2000)) return { error: { message: 'too long', status: 400 } }; next[name] = x.map(r => r.text.content).join('') || null; }
      else if (t === 'number') { if (x !== null && typeof x !== 'number') return { error: { message: 'number', status: 400 } }; next[name] = x; }
      else if (t === 'checkbox') next[name] = !!x;
      else return { error: { message: 'unsupported in mock ' + t, status: 400 } };
    }
    p.vals = next; this.writes++;
    return this.get(id);
  }
}

// ---------- Postgres ----------
async function pgClient() {
  const c = new Client({ host: '127.0.0.1', port: 5432, user: 'lifeos_n8n', password: 'x', database: 'lifeos' });
  await c.connect();
  return c;
}

// ---------- workflows, wired as in n8n ----------
function mkEnv(notion, pg) {
  const env = { notion, pg, pgDown: false, calls: { record: 0 } };
  env.pgQuery = async sql => { if (env.pgDown) throw new Error('connect ECONNREFUSED 127.0.0.1:5432'); return (await pg.query(sql)).rows; };
  // sub_record_event
  env.record = async input => {
    env.calls.record++;
    if (env.subDown) throw new Error('Workflow is not active and cannot be executed.');
    const b = runCode('re_build', [input]);
    if (b[0].skip) return runCode('re_result', b, { 'Build inserts': b })[0].result;
    let rows = [];
    try {
      if (env.pgDown) throw new Error('connect ECONNREFUSED 127.0.0.1:5432');
      await pg.query('BEGIN');
      for (const it of b) rows = rows.concat((await pg.query(it.sql)).rows);
      await pg.query('COMMIT');
    } catch (e) {
      try { await pg.query('ROLLBACK'); } catch (_) {}
      return runCode('re_failed', [{ error: { message: e.message } }], { 'Build inserts': b })[0].result;
    }
    return runCode('re_result', rows, { 'Build inserts': b })[0].result;
  };
  // sub_bank_milestone
  env.bank = async input => {
    if (env.subDown) throw new Error('Workflow is not active and cannot be executed.');
    const ctx = runCode('bk_context', [input]);
    const page = notion.get(ctx[0].milestone_id);
    const dec = runCode('bk_decide', [page], { Context: ctx });
    if (!dec[0].write) return dec[0].result;
    const patch = notion.patch(dec[0].page_id, dec[0].body);
    const rb = notion.get(dec[0].page_id);
    const ver = runCode('bk_verify', [rb], { Context: ctx, 'Bank decide': dec, 'Patch milestone': [patch] });
    if (!ver[0].hasEvents) return ver[0].result;
    let rec; try { rec = await env.record(ver[0]); } catch (e) { rec = { error: { message: e.message } }; }
    return runCode('final', [rec], { 'Has events?': ver })[0].result;
  };
  // sub_scope_command
  env.scope = async input => {
    const chk = runCode('sc_check', [input]);
    let rows;
    try { rows = await env.pgQuery(chk[0].replay_sql); if (!rows.length) rows = [{}]; }
    catch (e) { rows = [{ error: { message: e.message } }]; }
    const route = runCode('sc_route', rows, { 'Check command': chk });
    const R = route[0];
    if (R.route === 'reject' || R.route === 'replay') return R.result;
    const nodes = { Route: route };
    if (R.route === 'complete') {
      const bi = runCode('sc_bank_input', [{}], nodes);
      let res; try { res = await env.bank(bi[0]); } catch (e) { res = { error: { message: e.message } }; }
      return runCode('sc_after_bank', [res], nodes)[0].result;
    }
    let ver;
    if (R.route === 'explain') {
      let found;
      try { found = await env.pgQuery(R.find_sql); if (!found.length) found = [{}]; } catch (e) { found = [{ error: { message: e.message } }]; }
      ver = runCode('sc_explain', found, nodes);
    } else {
      const page = notion.get(R.page_id);
      const comp = runCode('sc_compute', [page], nodes);
      if (!comp[0].write) return comp[0].result;
      const patch = notion.patch(comp[0].page_id, comp[0].body);
      const rb = notion.get(comp[0].page_id);
      ver = runCode('sc_verify', [rb], Object.assign({}, nodes, { 'Compute write': comp, 'Patch page': [patch] }));
    }
    if (!ver[0].hasEvents) return ver[0].result;
    let rec; try { rec = await env.record(ver[0]); } catch (e) { rec = { error: { message: e.message } }; }
    return runCode('final', [rec], { 'Has events?': ver })[0].result;
  };
  return env;
}
module.exports = { runCode, Notion, pgClient, mkEnv, DS };
