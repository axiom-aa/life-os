// nightly_progress_snapshot · Report (§7.2 node 12). Counts, and whether the run failed (healthcheck /fail).
const C = $('Context').first().json;
const get = name => { try { return $(name).all().map(i => i.json); } catch (e) { return null; } };
const B = (get('Build snapshots') || [])[0] || {};
const D = (get('Diff and match') || [])[0] || null;
const W = (get('Write snapshots') || [])[0] || null;
const R = (get('Record events') || [])[0] || null;
const K = get('Bank milestones');
const problems = [];
if (B.ok === false) problems.push(...B.errors);
if (D && D.ok === false) problems.push(...D.errors);
let written = null;
if (D && D.ok) {
  if (!W || W.error) problems.push('snapshot write failed: ' + (W && W.error ? errLine(W.error) : 'no result'));
  else written = W;
  if (D.events.length && (!R || R.error || R.ok !== true)) problems.push('events not recorded: ' + (R ? (R.error ? errLine(R.error) : JSON.stringify(R.errors || []).slice(0, 200)) : 'no result'));
}
let banked = 0, bankNoChange = 0, bankFailed = 0;
for (const k of (K || [])) {
  if (!k || k.skip) continue;
  if (k.status === 'applied') banked++;
  else if (k.status === 'no_change') bankNoChange++;
  else { bankFailed++; problems.push('banking ' + (k.status || 'error') + ': ' + (k.error ? errLine(k.error) : (k.warnings || []).join('; '))); }
}
const report = {
  runDate: C.runDate, test: C.test, ok: problems.length === 0,
  goals: B.goals || 0, snapshotsWritten: written ? written.w0 || 0 : 0,
  unexplained: D && D.ok ? D.counts.unexplained : 0,
  eventsRecorded: R && R.ok ? R.recorded : 0, eventDuplicates: R && R.ok ? R.duplicates : 0,
  banked, bankNoChange, bankFailed,
  displaySet: D && D.ok ? D.counts.displaySet : 0, displayRescaled: D && D.ok ? D.counts.displayRescaled : 0,
  healthcheck: problems.length ? 'fail' : 'success',
  problems
};
return [{ json: { report, failed: problems.length > 0, suffix: problems.length ? '/fail' : '', ping: C.ping,
  message: problems.length ? 'nightly_progress_snapshot: ' + problems.join(' | ').slice(0, 500) : null } }];
