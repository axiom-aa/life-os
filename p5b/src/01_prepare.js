// Node: Prepare — Code. Checks the caller's message and shapes the outbox insert (mode "new"), or passes an
// outbox id through (mode "release", from 05b_release_outbox).
const i = $input.first().json || {};
const now = new Date();
const today = londonDate(now);
if (i.mode === 'release') {
  if (!/^[0-9a-f-]{36}$/i.test(String(i.outbox_id || ''))) fail('release needs outbox_id');
  return [{ json: { mode: 'release', outbox_id: i.outbox_id, today, now: now.toISOString() } }];
}
const KINDS = ['briefing', 'review', 'blocking', 'nudge', 'system'], SLOTS = ['morning', 'evening', 'floating', 'none'];
const need = (c, m) => { if (!c) fail(m); };
need(KINDS.includes(i.kind), `kind must be one of ${KINDS.join(', ')}`);
need(SLOTS.includes(i.slot), `slot must be one of ${SLOTS.join(', ')}`);
need(['blocking', 'normal'].includes(i.priority || 'normal'), 'priority must be blocking or normal');
need(typeof i.thread_key === 'string' && i.thread_key.trim(), 'thread_key is required');
need(typeof i.dedupe_key === 'string' && i.dedupe_key.trim(), 'dedupe_key is required');
need(typeof i.push_text === 'string' && PUSH_ALLOWED.some(re => re.test(i.push_text)), 'push_text is not one of the allowed phrases (no record text in push)');
need(i.email_text === undefined || i.email_text === null || (typeof i.email_text === 'string' && i.email_text.length <= 20000), 'email_text over 20000 characters');
need(i.email_subject === undefined || i.email_subject === null || (typeof i.email_subject === 'string' && i.email_subject.length <= 120), 'email_subject over 120 characters');
const isTest = i.is_test === true;
const row = {
  user_id: i.user_id || 'owner', local_date: today, kind: i.kind, slot: i.slot, unsolicited: i.unsolicited !== false,
  thread_key: i.thread_key.trim(), dedupe_key: i.dedupe_key.trim(), priority: i.priority || 'normal', push_text: i.push_text,
  email_subject: i.email_subject || '', email_text: i.email_text || '', private_omitted: Number.isInteger(i.private_omitted) ? i.private_omitted : 0,
  ref: JSON.stringify(i.ref || {}), is_test: isTest,
};
return [{ json: { mode: 'new', today, now: now.toISOString(), row,
  params: [row.user_id, row.local_date, row.kind, row.slot, row.unsolicited, row.thread_key, row.dedupe_key, row.priority,
    row.push_text, row.email_subject, row.email_text, row.private_omitted, row.ref, row.is_test] } }];
