// Drives the built Code nodes the way the workflows wire them, against synthetic Notion pages.
// Run: sh build.sh && node test/run_tests.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const ROOT = path.join(__dirname, '..');
function runner() {
  const out = {};
  const $ = name => ({ first: () => { if (!out[name]) throw new Error(`node "${name}" has not run`); return out[name][0]; },
    all: () => { if (!out[name]) throw new Error(`node "${name}" has not run`); return out[name]; }, get isExecuted() { return !!out[name]; } });
  const rt = x => JSON.parse(JSON.stringify(x));
  return { out, set(n, items) { out[n] = rt(items); return out[n]; },
    code(n, file, input) { const src = fs.readFileSync(path.join(ROOT, 'nodes', file), 'utf8'); const items = input || [];
      out[n] = rt(new Function('$input', '$', src)({ all: () => items, first: () => items[0] }, $)); return out[n]; } };
}
// Synthetic Notion task page
const T = (n, o = {}) => ({ object: 'page', id: `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`, url: 'https://x/' + n, properties: {
  Task: { type: 'title', title: [{ plain_text: o.title || `Task ${n}` }] },
  Status: { type: 'select', select: { name: o.status || 'Next' } },
  'Scheduled For': { type: 'date', date: o.sched ? { start: o.sched } : null },
  'Due Date': { type: 'date', date: o.due ? { start: o.due } : null },
  'Est. Minutes': { type: 'number', number: o.est === undefined ? 60 : o.est },
  'Actual Minutes': { type: 'number', number: o.act === undefined ? null : o.act },
  'Defer Count': { type: 'number', number: o.defer === undefined ? 0 : o.defer },
  'Effective Sensitivity': { type: 'formula', formula: { type: 'string', string: o.priv ? '🔒 Private — set on record' : 'Normal — from area' } },
  Project: { type: 'relation', relation: o.project ? [{ id: o.project }] : [] },
} });
const id = n => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`;
let pass = 0; const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// ---------- classification ----------
test('classify: answers map to the four classes; "ran out of time" is Failure only on a day known to fit', () => {
  const lib = fs.readFileSync(path.join(ROOT, 'src/lib.js'), 'utf8');
  const classify = new Function(lib + ';return classify')();
  assert.strictEqual(classify('more_important', false), 'reprioritisation');
  assert.strictEqual(classify('bigger', false), 'bad_planning');
  assert.strictEqual(classify('avoiding', true), 'avoidance');
  assert.strictEqual(classify('out_of_time', false), 'failure');
  assert.strictEqual(classify('out_of_time', true), 'bad_planning');
  assert.strictEqual(classify('out_of_time', null), 'bad_planning');
  assert.strictEqual(classify('done', false), null);
});

// ---------- 20:30 review ----------
function review(pages, briefing, opts = {}) {
  const r = runner();
  if (opts.test) r.set('Test options', [{ json: opts.test }]);
  r.code('Context', 'review/01_context.js');
  r.set('Query tasks', [{ json: { object: 'list', results: pages, has_more: false } }]);
  r.set('Read briefing', briefing ? [{ json: { briefing } }] : [{ json: {} }]);
  r.code('Build items', 'review/02_build_items.js');
  return r;
}
test('review: planned = scheduled or due today; top 3 marked; cancelled left out; completed and minutes counted', () => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());
  const pages = [T(1, { sched: today }), T(2, { sched: today, status: 'Completed', act: 50 }), T(3, { due: today }),
    T(4, { sched: today, status: 'Cancelled' }), T(5, { sched: today, status: 'Completed' }), T(1, { sched: today })];
  const briefing = { top: [{ task: { ref: { id: id(1) } } }, { task: { ref: { id: id(9) } } }], load: { overMinutes: 0 }, capacity: { known: true } };
  const r = review(pages, briefing);
  const b = r.out['Build items'][0].json;
  assert.deepStrictEqual(b.items.map(i => [i.task_id.slice(-1), i.planned_reason, i.completed, i.day_over_capacity]),
    [['1', 'briefing_top', false, false], ['2', 'scheduled', true, false], ['3', 'due', false, false], ['5', 'scheduled', true, false]]);
  assert.deepStrictEqual({ ...b.summary }, { planned: 4, completed: 2, open: 2, missingMinutes: 1, dayOverCapacity: false, briefingFound: true, topNotFound: 1 });
  assert.strictEqual(b.send, true);
  assert.strictEqual(b.message.push_text, 'Your evening review is ready');
  assert.strictEqual(b.message.email_text, null);
  assert.strictEqual(b.message.dedupe_key, `review-${today}`);
  assert.ok(!JSON.stringify(b.items).includes('Task '), 'no titles in review_items');
});
test('review: no briefing → day_over_capacity null; over capacity → true; nothing planned → no push', () => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());
  let b = review([T(1, { sched: today })], null).out['Build items'][0].json;
  assert.strictEqual(b.items[0].day_over_capacity, null);
  b = review([T(1, { sched: today })], { top: [], load: { overMinutes: 30 }, capacity: { known: true } }).out['Build items'][0].json;
  assert.strictEqual(b.items[0].day_over_capacity, true);
  b = review([T(1, { sched: today })], { top: [], load: { overMinutes: null }, capacity: { known: false } }).out['Build items'][0].json;
  assert.strictEqual(b.items[0].day_over_capacity, null);
  b = review([], null).out['Build items'][0].json;
  assert.strictEqual(b.send, false);
  b = review([T(2, { sched: today, status: 'Completed', act: 30 })], null).out['Build items'][0].json;
  assert.strictEqual(b.send, false, 'all done and logged: nothing to ask');
});
test('review (6B): on a Sunday with the weekly review stored, the push announces it, even with nothing to answer', () => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());
  const r = runner();
  r.code('Context', 'review/01_context.js');
  r.set('Query tasks', [{ json: { object: 'list', results: [T(2, { sched: today, status: 'Completed', act: 30 })], has_more: false } }]);
  r.set('Read briefing', [{ json: { briefing: null, weekly_ready: true } }]);
  const b = r.code('Build items', 'review/02_build_items.js')[0].json;
  assert.strictEqual(b.send, true); assert.strictEqual(b.message.push_text, 'Your weekly review is ready'); assert.strictEqual(b.message.ref.weekly, true);
  r.set('Read briefing', [{ json: { briefing: null, weekly_ready: false } }]);
  const c = r.code('Build items', 'review/02_build_items.js')[0].json;
  assert.strictEqual(c.send, false); assert.strictEqual(c.message.push_text, 'Your evening review is ready');
});
test('review: manual runs and other dates never write; a renamed property fails loudly', () => {
  const r = review([], null, { test: { asOf: '2026-12-01', allowWrites: true } });
  assert.strictEqual(r.out.Context[0].json.writes_on, false);
  assert.strictEqual(r.out.Context[0].json.query.filter.or[0].date.equals, '2026-12-01');
  const r2 = review([], null, { test: {} });
  assert.strictEqual(r2.out.Context[0].json.writes_blocked, 'manual_run');
  const bad = T(1); delete bad.properties['Defer Count'];
  assert.throws(() => review([bad], null), /Defer Count/);
});

// ---------- close ----------
function close(rows, pages, backFn) {
  const r = runner();
  r.code('Prepare', 'close/01_prepare.js', [{ json: { user_id: 'owner', today: '2026-12-17' } }]);
  r.set('Read open', rows.map(x => ({ json: x })));
  const reads = r.code('Build reads', 'close/02_build_reads.js');
  r.set('Get pages', reads.map(it => { const p = pages.find(pg => pg.id === it.json.task_id); return { json: p || { object: 'error', status: 404 } }; }));
  const plan = r.code('Plan close', 'close/03_plan_close.js');
  if (!plan[0].json.skip) {
    r.set('Write Defer Count', plan);
    r.set('Read back', plan.map(it => {
      const p = JSON.parse(JSON.stringify(pages.find(pg => pg.id === it.json.task_id)));
      p.properties['Defer Count'].number = backFn ? backFn(it.json) : it.json.after;
      return { json: p };
    }));
  }
  r.code('Finish close', 'close/04_finish_close.js');
  return r;
}
const row = (n, o = {}) => ({ id: o.rid || n, review_date: o.date || '2026-12-16', task_id: id(o.task || n), completed: !!o.completed,
  answer: o.answer || null, classification: null, day_over_capacity: o.over === undefined ? false : o.over, defer_counted: !!o.counted });
test('close: classes from answers, Unreviewed when unanswered, done later counts as done, Defer Count +1 once', () => {
  const rows = [row(1, { answer: 'out_of_time' }), row(2, { answer: 'avoiding' }), row(3), row(4, { completed: true }), row(5, { answer: 'bigger' }),
    row(6, { answer: 'more_important', over: true })];
  const pages = [T(1, { defer: 0 }), T(2, { defer: 2 }), T(3), T(4, { status: 'Completed' }), T(5, { status: 'Completed' }), T(6, { priv: true })];
  const r = close(rows, pages);
  const F = r.out['Finish close'][0].json;
  assert.deepStrictEqual(F.updates.map(u => [u.id, u.completed, u.classification, u.defer_counted]),
    [[1, false, 'failure', true], [2, false, 'avoidance', true], [3, false, 'unreviewed', true], [4, true, null, false], [5, true, null, false], [6, false, 'reprioritisation', true]]);
  const w = r.out['Plan close'].map(i => [i.json.task_id.slice(-1), i.json.after]);
  assert.deepStrictEqual(w, [['1', 1], ['2', 3], ['3', 1], ['6', 1]]);
  assert.strictEqual(F.reviewRows.length, 1);
  const p = F.reviewRows[0].body.properties;
  assert.deepStrictEqual([p.Planned.number, p.Completed.number, p.Deferred.number, p['Count — Failure'].number, p['Count — Avoidance'].number,
    p['Count — Bad Planning'].number, p['Count — Reprioritisation'].number], [6, 2, 4, 1, 1, 0, 1]);
  const misses = p.Misses.rich_text[0].text.content;
  assert.ok(misses.includes('Task 1: Failure') && misses.includes('1 private task') && misses.includes('Unreviewed: 1'));
  assert.ok(!misses.includes('Task 6'), 'no private title');
  assert.strictEqual(F.escalations.length, 0);
});
test('close: a task planned on two open days gets +2 in one write; already-counted rows are not counted again', () => {
  const rows = [row(1, { task: 7, date: '2026-12-15' }), row(2, { task: 7, date: '2026-12-16' }), row(3, { task: 8, counted: true })];
  const r = close(rows, [T(7, { defer: 1 }), T(8, { defer: 4 })]);
  assert.deepStrictEqual(r.out['Plan close'].map(i => [i.json.task_id.slice(-1), i.json.after]), [['7', 3]]);
  const F = r.out['Finish close'][0].json;
  assert.strictEqual(F.reviewRows.length, 2);
  assert.strictEqual(F.updates.find(u => u.id === 3).defer_counted, false);
});
test('close: Defer Count reaching 5 raises one Decision Queue row; private task title withheld', () => {
  const rows = [row(1, { task: 1 }), row(2, { task: 2 }), row(3, { task: 3 })];
  const r = close(rows, [T(1, { defer: 4, project: 'bbbbbbbb-0000-4000-8000-000000000001' }), T(2, { defer: 4, priv: true }), T(3, { defer: 5 })]);
  const E = r.out['Finish close'][0].json.escalations;
  assert.strictEqual(E.length, 2, 'only tasks crossing to 5, not one already past it');
  const a = E[0].body.properties, b = E[1].body.properties;
  assert.strictEqual(a.Type.select.name, 'Repeated Deferral');
  assert.strictEqual(a.Conflict.title[0].text.content, 'Deferred 5 times: Task 1');
  assert.deepStrictEqual(a['Affected Projects'].relation, [{ id: 'bbbbbbbb-0000-4000-8000-000000000001' }]);
  assert.strictEqual(a['Authority Level'].select.name, '2 — Ask first');
  assert.ok(/Protected block[\s\S]*Reduce scope[\s\S]*Delegate[\s\S]*Drop it/.test(a['Options & Costs'].rich_text[0].text.content));
  assert.strictEqual(b.Conflict.title[0].text.content, 'A private task was deferred 5 times');
  assert.strictEqual(b.Sensitivity.select.name, 'Private');
});
test('close: a failed Defer Count write keeps its whole day open (retried tomorrow, no Reviews row yet); other days close', () => {
  const rows = [row(1, { task: 1, date: '2026-12-15' }), row(2, { task: 2, date: '2026-12-16' }), row(3, { task: 3, date: '2026-12-16', completed: true })];
  const r = close(rows, [T(1), T(2), T(3, { status: 'Completed' })], w => (w.task_id.endsWith('2') ? 0 : w.after));
  const F = r.out['Finish close'][0].json;
  assert.deepStrictEqual(F.updates.map(u => u.id), [1]);
  assert.deepStrictEqual(F.reviewRows.map(x => x.review_date), ['2026-12-15']);
  assert.strictEqual(F.counts.deferFailed, 1);
  assert.strictEqual(F.counts.keptOpen, 2);
});
test('close: an unreadable task keeps its day open (never closed on a guess); cancelled tasks drop out of the counts', () => {
  const rows = [row(1, { task: 1 }), row(2, { task: 2 }), row(3, { task: 3, date: '2026-12-15' })];
  const r = close(rows, [T(2), T(3, { status: 'Cancelled' })]);
  const F = r.out['Finish close'][0].json;
  assert.deepStrictEqual(F.updates.map(u => u.id), [3], 'the 16th waits; the 15th closes');
  assert.strictEqual(F.reviewRows[0].body.properties.Planned.number, 0);
  assert.strictEqual(F.counts.unreadable, 1);
});
test('close: nothing to write → a single skip item; no Reviews row when nothing was open', () => {
  const r = close([row(1, { completed: true })], [T(1, { status: 'Completed' })]);
  assert.strictEqual(r.out['Plan close'][0].json.skip, true);
  assert.strictEqual(r.out['Finish close'][0].json.reviewRows.length, 1);
});

for (const [name, fn] of tests) { try { fn(); pass += 1; } catch (e) { console.log('FAIL', name, '\n ', e.message); } }
console.log(`${pass}/${tests.length} passed`);
process.exit(pass === tests.length ? 0 : 1);
