// import_chat · Failed writes. A follow-up write that hit a timeout, a dropped connection or a Notion 429/5xx gets one
// more try after 5 s (Retry writes). A write Notion refused for a reason (400, 404) is not retried; Summarise reports it.
const asked = $('Follow-ups').all().map(i => i.json).filter(j => !j.skip);
const got = $('Follow-up write').all().map(i => i.json || {});
const out = [];
asked.forEach((f, i) => {
  const r = got[i] || {};
  const transient = !!r.error || (r.object === 'error' && (r.status === 429 || r.status >= 500));
  if (transient) out.push({ ...f, index: i });
});
return out.length ? out.map(j => ({ json: j })) : [{ json: { skip: true } }];
