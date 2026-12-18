// sub_record_event · Record failed (Postgres error output, after 3 attempts). Nothing was inserted (one transaction).
const meta = $('Build inserts').first().json;
const e = $input.first().json.error;
const msg = e ? String(e.message || e.description || e).split('\n')[0].slice(0, 300) : 'insert failed';
return [{ json: { result: {
  ok: false, recorded: 0, duplicates: 0, failed: meta.total, eventIds: [], results: [],
  errors: meta.invalid.concat([{ idx: null, errors: ['postgres: ' + msg] }]) } } }];
