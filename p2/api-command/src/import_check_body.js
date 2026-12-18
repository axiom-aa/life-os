// api-command · Import check (P2d). Reads the pasted answer: JSON out of the text, checked and normalised.
// Output: { action: 'stop', status, body } → Finish answers;  { action: 'continue', data, warnings, hash, findBody } → Read areas (import).
const R = $('Route').first().json;
const stop = (status, code, message) => [{ json: { action: 'stop', status, body: { error: { code, message, field: 'text', current: null, retryable: false } } } }];
const x = importExtract(R.args.text);
if (x.error) return stop(422, 'validation_failed', x.error);
const n = importNormalise(x.obj);
if (n.errors.length) return stop(422, 'validation_failed', n.errors.slice(0, 3).join(' '));
const hash = importHash(n.data);
// The same answer imported before (any status but Failed) is found by its Content Hash
const findBody = { page_size: 5, filter: { and: [{ property: 'Content Hash', rich_text: { equals: `import:${hash}` } },
  { property: 'Sync Status', select: { does_not_equal: 'Failed' } }] } };
return [{ json: { action: 'continue', data: n.data, warnings: n.warnings, hash, findBody } }];
