// ===== Life OS 5B helpers (lib p5b-1) =====
const LIB_VERSION = 'p5b-lib-1';
function fail(msg) { throw new Error('[sub_send_message] ' + msg); }
const londonParts = d => Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map(p => [p.type, p.value]));
const londonDate = d => { const p = londonParts(d); return `${p.year}-${p.month}-${p.day}`; };
// The next fixed slot (06:30 or 20:30 Europe/London) strictly after `now`, as an ISO instant.
function nextFixedSlot(now) {
  const t = new Date(Math.floor(now.getTime() / 60000) * 60000 + 60000);
  for (let i = 0; i < 2 * 24 * 60; i += 1) {
    const d = new Date(t.getTime() + i * 60000), p = londonParts(d);
    if ((p.hour === '06' || p.hour === '20') && p.minute === '30') return d.toISOString();
  }
  fail('no fixed slot found in 48 h');
}
// Push text is never record text: fixed phrases and counts only (the gateway checks the same list).
const PUSH_ALLOWED = [/^Your briefing is ready$/, /^\d{1,2} decisions? waiting$/, /^Your evening review is ready$/, /^Your weekly review is ready$/, /^Life OS test message$/];
