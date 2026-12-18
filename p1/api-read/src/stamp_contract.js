// api-read · Stamp contract. Sets server.contract on /session from Route's CONTRACT, so a contract bump
// doesn't need the 27 KB Shape node re-uploaded. Fold into Shape when it is next edited. Other answers pass through.
const C = $('Route').first().json;
return $input.all().map(item => {
  const j = item.json || {};
  const server = j.body && j.body.server;
  if (C.kind === 'session' && j.status === 200 && server && C.contract) return { json: { ...j, body: { ...j.body, server: { ...server, contract: C.contract } } } };
  return item;
});
