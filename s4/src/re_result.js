// sub_record_event · Record result. Fixed shape: { ok, recorded, duplicates, failed, eventIds, results, errors }
const meta = $('Build inserts').first().json;
const rows = $input.all().map(i => i.json).filter(r => r && r.idx !== undefined && r.idx !== null);
const results = rows.map(r => ({ idx: Number(r.idx), eventId: r.new_id || r.existing_id || null, duplicate: !r.new_id }))
  .sort((a, b) => a.idx - b.idx);
const recorded = results.filter(r => !r.duplicate).length;
const duplicates = results.length - recorded;
const failed = meta.invalid.length + Math.max(0, meta.sent - results.length);
return [{ json: { result: {
  ok: failed === 0, recorded, duplicates, failed,
  eventIds: results.filter(r => !r.duplicate).map(r => r.eventId),
  results, errors: meta.invalid } } }];
