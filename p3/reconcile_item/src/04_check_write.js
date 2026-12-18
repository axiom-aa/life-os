// n8n Code node "Check write" (sub_reconcile_item). Runs inside n8n: $input, $(), $now and $runIndex are n8n globals.
// Check write. sub_reconcile_item, Gate 3C.
// A write only counts once Notion's returned page shows the value we sent.
// A mismatch fails the run loudly instead of reporting a write that didn't land.

const A = $('Apply policy').first().json;
const page = $input.first().json;
if (page.object !== 'page' || typeof page.id !== 'string') {
  throw new Error(`Write for "${A.title}" did not return a page`);
}
const e = A.write.expect;
const p = page.properties ?? {};
let actual;
if (e.kind === 'title') {
  const t = Object.values(p).find(v => v.type === 'title');
  actual = t ? (t.title ?? []).map(x => x.plain_text ?? '').join('') : null;
} else if (e.kind === 'number') {
  actual = p[e.prop]?.number ?? null;
} else if (e.kind === 'date') {
  actual = p[e.prop]?.date?.start ?? null;
} else if (e.kind === 'select') {
  actual = p[e.prop]?.select?.name ?? null;
}
if (actual !== e.value) {
  throw new Error(`Read-back for "${A.title}": ${e.prop ?? 'title'} is ${JSON.stringify(actual)}, expected ${JSON.stringify(e.value)}`);
}

const { write, ...rest } = A;
// Proposals about a record created just now point at its new id
const proposals = (rest.proposals ?? []).map(p => ({
  ...p,
  target_id: p.target_id ?? page.id,
  db: p.db ?? rest.db,
}));
return [{ json: { ...rest, proposals, target_id: page.id, url: page.url ?? rest.url, confirmed: true } }];
