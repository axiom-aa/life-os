// Node: Decide — Code. After "Load message" (the outbox row, quiet_until, and today's delivered unsolicited
// messages). Budget (Handoff: message budget): at most 3 unsolicited threads a day: the 06:30 slot, the 20:30
// slot and one floating slot for a Blocking item. A thread counts once. Quiet-until holds everything, Blocking
// included, and never drops. Non-urgent items wait for the next fixed slot; a released item may use any of
// the 3 places still free. Decides only; "Hold" or the adapters act.
const P = $('Prepare').first().json;
const r = $input.first().json || {};
const now = new Date(P.now);
const done = (status, reason) => [{ json: { action: 'done', status, reason, outbox_id: r.id || P.outbox_id || null } }];
if (!r.id) return P.mode === 'new' ? done('suppressed_dedupe', 'same dedupe key already used today') : done('not_found', 'no such outbox row');
if (P.mode === 'release' && !['held_quiet', 'held_budget'].includes(r.status)) return done(r.status, 'not held');
if (P.mode === 'new' && r.status !== 'queued') return done(r.status, 'already decided');
const hold = (status, releaseAfter, reason) => [{ json: { action: 'hold', outbox_id: r.id, status, release_after: releaseAfter, reason } }];
const send = reason => [{ json: { action: 'send', outbox_id: r.id, status: 'sending', release_after: null, reason } }];

if (r.quiet_until != null && !Number.isFinite(Date.parse(r.quiet_until))) throw Error('Invalid quiet time');
if (r.quiet_until && new Date(r.quiet_until) > now) return hold('held_quiet', new Date(r.quiet_until).toISOString(), 'quiet until set');
if (!r.unsolicited) return send('asked for');
const sent = Array.isArray(r.sent_today) ? r.sent_today : (typeof r.sent_today === 'string' ? JSON.parse(r.sent_today) : null);
if (!Array.isArray(sent) || sent.some(s => !s?.thread_key)) throw Error('Missing message budget');
if (sent.some(s => s.thread_key === r.thread_key)) return send('same thread as a message already sent today');
const threads = new Set(sent.map(s => s.thread_key)).size;
const next = nextFixedSlot(now);
if (threads >= 3) return hold('held_budget', next, '3 unsolicited messages already today');
if (P.mode === 'release') return send('released into a free place');
const used = slot => sent.some(s => s.slot === slot);
if (r.slot === 'morning' || r.slot === 'evening') return used(r.slot) ? hold('held_budget', next, `${r.slot} slot already used`) : send(`${r.slot} slot`);
if (r.slot === 'floating') {
  if (r.priority !== 'blocking') return hold('held_budget', next, 'floating slot is for Blocking items; waits for the next fixed slot');
  return used('floating') ? hold('held_budget', next, 'floating slot already used today') : send('floating slot (Blocking)');
}
return hold('held_budget', next, 'non-urgent: waits for the next fixed slot');
