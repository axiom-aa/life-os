// Node: Resolve schema — Code. Pairs "Schema items" with "Get schemas" by index and
// resolves every property and option name. Missing required ones stop the run with a
// list of what to add in Notion (this is a configuration error, not a data error).
const asked = $('Schema items').all().map(i => i.json);
const got = $input.all().map(i => i.json);
if (asked.length !== got.length) fail(`schema reads: asked ${asked.length}, got ${got.length}`);

const S = {};
const problems = [];
const notes = [];
asked.forEach((a, i) => {
  const r = got[i];
  if (!r || r.object !== 'data_source' || !r.properties) {
    problems.push(`${a.key}: not a data source (${r && (r.message || r.code || r.object)})`);
    return;
  }
  const res = resolveOne(a.key, r.properties);
  S[a.key] = { ds: a.id, names: res.names, types: res.types, options: res.options };
  problems.push(...res.missing, ...res.wrongType);
  notes.push(...res.notes);
});
if (problems.length) fail('Notion schema does not match Phase 4 needs:\n- ' + problems.join('\n- '));
return [{ json: { S, schemaNotes: notes } }];
