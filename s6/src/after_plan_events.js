// 04b_apply_plan · After plan events (§8 node 16). A history failure never undoes the applied plan:
// the row note says so, and "History failed?" raises the error workflow after the healthcheck ping.
const B = $('Build plan events').first().json;
const get = name => { try { return $(name).first().json; } catch (e) { return null; } };
let historyFailed = false;
if (B.hasEvents) {
  const rec = get('Record plan events'), tr = get('Set track scale');
  if (!rec || rec.error || rec.ok !== true) historyFailed = true;
  if (tr && tr.error) historyFailed = true;
}
const out = JSON.parse(JSON.stringify(B.verify));
if (historyFailed && out.row_update) out.row_update.markdown += '\n\nPlan applied; history event not recorded.';
out.history_failed = historyFailed;
return [{ json: out }];
