// Node: Schema items — Code. One item per data source; feeds "Get schemas"
// (HTTP GET https://api.notion.com/v1/data_sources/{{ $json.id }}, Notion bearer (HTTP),
//  Notion-Version header, Settings → Batching 1 item / 400 ms).
const ctx = $('Context').first().json;
const keys = Object.keys(PROPS);
for (const k of keys) {
  const id = ctx.dataSources[k];
  if (!id || id === 'PASTE') fail(`Context.dataSources.${k} is not set`);
}
return keys.map(k => ({ json: { key: k, id: ctx.dataSources[k] } }));
