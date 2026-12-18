const fs = require('fs'), path = require('path'), assert = require('assert');
const SRC = f => fs.readFileSync(path.join(__dirname, '..', 'src', 'lib.js'), 'utf8') + fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');
function run(file, input, nodes = {}) {
  const $ = n => ({ first: () => { if (!nodes[n]) throw new Error(`"${n}" not run`); return nodes[n][0]; }, all: () => nodes[n], get isExecuted() { return !!nodes[n]; } });
  return new Function('$input', '$', SRC(file))({ all: () => input, first: () => input[0] }, $);
}
const tests = []; const test = (n, f) => tests.push({ n, f });
const msg = o => ({ kind: 'briefing', slot: 'morning', thread_key: 'briefing-x', dedupe_key: 'briefing-x', push_text: 'Your briefing is ready', ...o });
const decide = (row, mode = 'new', now = '2026-12-16T06:31:00Z') => run('02_decide.js', [{ json: row }], { Prepare: [{ json: { mode, now, outbox_id: row.id } }] })[0].json;
const row = o => ({ id: '11111111-1111-4111-8111-111111111111', status: 'queued', unsolicited: true, slot: 'morning', priority: 'normal', thread_key: 't-new', quiet_until: null, sent_today: [], ...o });

test('prepare: shapes the insert and refuses record text in push', () => {
  const p = run('01_prepare.js', [{ json: msg({ email_text: 'x' }) }])[0].json;
  assert.strictEqual(p.mode, 'new'); assert.strictEqual(p.params.length, 14); assert.strictEqual(p.row.unsolicited, true);
  assert.throws(() => run('01_prepare.js', [{ json: msg({ push_text: 'Write the PhD topic profiles' }) }]), /not one of the allowed/);
  assert.throws(() => run('01_prepare.js', [{ json: msg({ kind: 'chat' }) }]), /kind must be/);
  assert.strictEqual(run('01_prepare.js', [{ json: { mode: 'release', outbox_id: '11111111-1111-4111-8111-111111111111' } }])[0].json.mode, 'release');
});
test('decide: a repeated dedupe key (nothing inserted) sends nothing', () => {
  assert.strictEqual(decide({}).status, 'suppressed_dedupe');
});
test('decide: the morning briefing goes out in the morning slot', () => {
  const d = decide(row()); assert.strictEqual(d.action, 'send');
});
test('decide: quiet-until holds everything, Blocking included, until the time', () => {
  const d = decide(row({ slot: 'floating', priority: 'blocking', quiet_until: '2026-12-16T09:00:00Z' }));
  assert.strictEqual(d.status, 'held_quiet'); assert.strictEqual(d.release_after, '2026-12-16T09:00:00.000Z');
  const later = decide(row({ status: 'held_quiet', slot: 'floating', priority: 'blocking', quiet_until: '2026-12-16T09:00:00Z' }), 'release', '2026-12-16T09:05:00Z');
  assert.strictEqual(later.action, 'send', 'released after quiet ends');
});
test('decide: a fourth unsolicited message in a day waits for the next fixed slot', () => {
  const sent = [{ thread_key: 'a', slot: 'morning' }, { thread_key: 'b', slot: 'evening' }, { thread_key: 'c', slot: 'floating' }];
  const d = decide(row({ slot: 'floating', priority: 'blocking', sent_today: sent }), 'new', '2026-12-16T21:00:00Z');
  assert.strictEqual(d.status, 'held_budget'); assert.strictEqual(d.release_after, '2026-12-17T06:30:00.000Z');
});
test('decide: a thread counts once; a second Blocking item waits; non-urgent waits for 20:30', () => {
  assert.strictEqual(decide(row({ thread_key: 'a', sent_today: [{ thread_key: 'a', slot: 'morning' }] })).action, 'send');
  assert.strictEqual(decide(row({ slot: 'floating', priority: 'blocking', sent_today: [{ thread_key: 'z', slot: 'floating' }] })).status, 'held_budget');
  const n = decide(row({ slot: 'none' }), 'new', '2026-12-16T10:00:00Z');
  assert.strictEqual(n.status, 'held_budget'); assert.strictEqual(n.release_after, '2026-12-16T20:30:00.000Z');
  assert.strictEqual(decide(row({ unsolicited: false, slot: 'none' })).action, 'send', 'asked-for messages are free');
});
test('decide: summer time: the slot is 06:30 London, 05:30 UTC', () => {
  const d = decide(row({ slot: 'none' }), 'new', '2027-07-01T10:00:00Z');
  assert.strictEqual(d.release_after, '2027-07-01T19:30:00.000Z');
});
test('finish with push: devices 0 → skipped, not counted; sent → delivered; gateway error → failed (partial with email)', () => {
  const D = { Decide: [{ json: { outbox_id: 'o1' } }] };
  const E = { 'Send email': [{ json: { accepted: ['a@b'] } }] };
  const P = body => ({ 'Send push': [{ json: { statusCode: 200, body } }] });
  let r = run('03_finish.js', [], { ...D, ...E, ...P({ devices: 0, sent: 0, failed: 0, revoked: 0 }) })[0].json;
  assert.strictEqual(r.status, 'sent'); assert.deepStrictEqual(r.deliveries.map(d => d.status), ['delivered', 'skipped']);
  r = run('03_finish.js', [], { ...D, ...E, ...P({ devices: 2, sent: 1, failed: 0, revoked: 1 }) })[0].json;
  assert.strictEqual(r.status, 'sent'); assert.strictEqual(r.deliveries[1].detail, '1 of 2 devices, 1 revoked');
  r = run('03_finish.js', [], { ...D, ...E, 'Send push': [{ json: { statusCode: 422, body: { error: { code: 'text_not_allowed' } } } }] })[0].json;
  assert.strictEqual(r.status, 'partial'); assert.strictEqual(r.deliveries[1].detail, 'gateway 422 text_not_allowed');
  r = run('03_finish.js', [], { ...D, 'Send push': [{ json: { error: { code: 'ECONNREFUSED' } } }] })[0].json;
  assert.strictEqual(r.status, 'failed'); assert.strictEqual(r.deliveries[0].detail, 'gateway no answer ECONNREFUSED');
  r = run('03_finish.js', [], { ...D, ...P({ devices: 1, sent: 1, failed: 0, revoked: 0 }) })[0].json;
  assert.strictEqual(r.status, 'sent');
});

test('finish: email accepted → sent; refused → failed; no adapter → sent with a skipped delivery', () => {
  const D = { Decide: [{ json: { outbox_id: 'x' } }] };
  assert.strictEqual(run('03_finish.js', [], { ...D, 'Send email': [{ json: { accepted: ['a@b'] } }] })[0].json.status, 'sent');
  assert.strictEqual(run('03_finish.js', [], { ...D, 'Send email': [{ json: { error: { message: 'Invalid login' } } }] })[0].json.status, 'failed');
  const s = run('03_finish.js', [], D)[0].json; assert.strictEqual(s.status, 'sent'); assert.strictEqual(s.deliveries[0].status, 'skipped');
});
test('briefing message: private items become a count; push text is fixed', () => {
  const ref = (t, p) => ({ id: 'i', title: t, url: 'u', private: p });
  const A = { user_id: 'owner', briefing_date: '2026-12-16', briefing: { title: 'Wednesday 16 December', capacity: { label: '4 h available' }, load: { label: 'fits' },
    top: [{ rank: 1, task: { ref: ref('Public task', false), estMinutes: 90, energy: 'Deep' }, goal: { ref: ref('G', false) }, reason: 'Because.' },
      { rank: 2, task: { ref: ref('Secret task', true), estMinutes: 10 }, goal: null, reason: 'x' }],
    deferred: [{ task: { ref: ref('Hidden', null) }, goal: null, reasonLabel: 'Blocked', reason: 'y' }], goals: [], commitmentsDue: [], decisionsWaiting: { count: 0 }, reward: null, observation: null } };
  const m = run('04_briefing_message.js', [], { 'Assemble briefing': [{ json: A }] })[0].json;
  assert.ok(m.email_text.includes('Public task')); assert.ok(!m.email_text.includes('Secret')); assert.ok(!m.email_text.includes('Hidden'));
  assert.strictEqual(m.private_omitted, 2); assert.match(m.email_text, /And 2 private items/);
  assert.strictEqual(m.push_text, 'Your briefing is ready'); assert.strictEqual(m.dedupe_key, 'briefing-2026-12-16');
  run('01_prepare.js', [{ json: m }]);   // passes sub_send_message's checks
});
let pass = 0; for (const t of tests) { try { t.f(); pass++; console.log('ok  ', t.n); } catch (e) { console.log('FAIL', t.n, '\n     ', e.message.split('\n')[0]); } }
console.log(`\n${pass}/${tests.length} passed`); process.exit(pass === tests.length ? 0 : 1);
