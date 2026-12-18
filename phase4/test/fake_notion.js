// Minimal in-memory Notion (API 2026-03-11 shapes) for testing the Code nodes.
// Synthetic data only.
let seq = 0;
const uid = () => { seq++; const h = seq.toString(16).padStart(12, '0'); return `00000000-0000-4000-8000-${h}`; };
const norm = id => String(id).replace(/-/g, '').toLowerCase();

class FakeNotion {
  constructor(schemas) {
    this.schemas = schemas; // { dsId: { key, properties: {Name: {name,type,options}} } }
    this.pages = {};        // id -> { id, url, parent_ds, properties(read format), created_time }
    this.clock = 0;
    this.calls = [];
    this.failOn = null;     // function(method, body) -> error message or null
  }
  schemaResponse(dsId) {
    const s = this.schemas[dsId];
    if (!s) return { object: 'error', status: 404, code: 'object_not_found', message: 'no ds' };
    const properties = {};
    for (const [name, p] of Object.entries(s.properties)) {
      properties[name] = { id: name, name, type: p.type };
      if (['select', 'status', 'multi_select'].includes(p.type)) properties[name][p.type] = { options: (p.options || []).map(o => ({ name: o })) };
    }
    return { object: 'data_source', id: dsId, properties };
  }
  toRead(dsId, props) {
    const sch = this.schemas[dsId].properties;
    const out = {};
    for (const [name, p] of Object.entries(sch)) {
      const w = props[name];
      const t = p.type;
      let v;
      const txt = arr => (arr || []).map(x => ({ type: 'text', text: x.text, plain_text: x.text.content }));
      switch (t) {
        case 'title': v = { title: txt(w && w.title) }; break;
        case 'rich_text': v = { rich_text: txt(w && w.rich_text) }; break;
        case 'number': v = { number: w ? w.number : null }; break;
        case 'select': v = { select: w ? w.select : null }; break;
        case 'status': v = { status: w ? w.status : null }; break;
        case 'multi_select': v = { multi_select: w ? w.multi_select : [] }; break;
        case 'date': v = { date: w ? w.date : null }; break;
        case 'relation': v = { relation: w ? w.relation : [], has_more: false }; break;
        case 'checkbox': v = { checkbox: w ? w.checkbox : false }; break;
        case 'formula': v = { formula: { type: 'number', number: 99 } }; break;
        default: v = {};
      }
      out[name] = Object.assign({ id: name, type: t }, v);
    }
    return out;
  }
  checkWrite(dsId, props) {
    const sch = this.schemas[dsId].properties;
    for (const [name, w] of Object.entries(props)) {
      const p = sch[name];
      if (!p) throw new Error(`unknown property ${name}`);
      const t = Object.keys(w)[0];
      if (t !== p.type) throw new Error(`${name}: wrote ${t}, schema ${p.type}`);
      if (t === 'select' && w.select && !p.options.includes(w.select.name)) throw new Error(`stray option ${w.select.name} on ${name}`);
      if (t === 'status' && !p.options.includes(w.status.name)) throw new Error(`stray option ${w.status.name} on ${name}`);
      if (t === 'multi_select') w.multi_select.forEach(o => { if (!p.options.includes(o.name)) throw new Error(`stray option ${o.name}`); });
      if ((t === 'rich_text' || t === 'title')) w[t].forEach(c => { if (c.text.content.length > 2000) throw new Error('chunk > 2000'); });
    }
  }
  seed(dsId, props, id) {
    id = id || uid();
    this.checkWrite(dsId, props);
    this.pages[norm(id)] = { object: 'page', id, url: `https://www.notion.so/${norm(id)}`, parent_ds: dsId,
      created_time: new Date(Date.UTC(2026, 10, 1, 0, this.clock++)).toISOString(), in_trash: false,
      properties: this.toRead(dsId, props) };
    return this.pages[norm(id)];
  }
  create(body) {
    this.calls.push(['POST /pages', body]);
    const err = this.failOn && this.failOn('create', body);
    if (err) return { object: 'error', status: 400, code: 'validation_error', message: err };
    try { return this.seed(body.parent.data_source_id, body.properties); }
    catch (e) { return { object: 'error', status: 400, code: 'validation_error', message: e.message }; }
  }
  get(id) {
    const p = this.pages[norm(id)];
    return p ? JSON.parse(JSON.stringify(p)) : { object: 'error', status: 404, code: 'object_not_found', message: 'not found' };
  }
  patch(id, body) {
    this.calls.push(['PATCH /pages', id, body]);
    const p = this.pages[norm(id)];
    if (!p) return { object: 'error', status: 404, code: 'object_not_found', message: 'not found' };
    const err = this.failOn && this.failOn('patch', body);
    if (err) return { object: 'error', status: 400, code: 'validation_error', message: err };
    try { this.checkWrite(p.parent_ds, body.properties); } catch (e) { return { object: 'error', status: 400, message: e.message }; }
    const merged = this.toRead(p.parent_ds, body.properties);
    for (const name of Object.keys(body.properties)) p.properties[name] = merged[name];
    return this.get(id);
  }
  match(page, f) {
    if (f.and) return f.and.every(x => this.match(page, x));
    if (f.or) return f.or.some(x => this.match(page, x));
    const p = page.properties[f.property];
    if (!p) throw new Error(`filter on unknown property ${f.property}`);
    const plain = arr => arr.map(x => x.plain_text).join('');
    if (f.relation) return p.relation.some(r => norm(r.id) === norm(f.relation.contains));
    if (f.select) { const v = p.select && p.select.name; return f.select.equals !== undefined ? v === f.select.equals : v !== f.select.does_not_equal; }
    if (f.status) { const v = p.status && p.status.name; return f.status.equals !== undefined ? v === f.status.equals : v !== f.status.does_not_equal; }
    if (f.rich_text) { const v = plain(p.rich_text); return f.rich_text.equals !== undefined ? v === f.rich_text.equals : v.startsWith(f.rich_text.starts_with); }
    throw new Error('unsupported filter ' + JSON.stringify(f));
  }
  query(dsId, body) {
    this.calls.push(['QUERY', dsId, body]);
    if (!this.schemas[dsId]) return { object: 'error', status: 404, message: 'no ds' };
    let rows = Object.values(this.pages).filter(p => p.parent_ds === dsId && !p.in_trash);
    if (body.filter) rows = rows.filter(p => this.match(p, body.filter));
    if (body.sorts) rows.sort((a, b) => a.created_time.localeCompare(b.created_time));
    return { object: 'list', results: rows.slice(0, body.page_size || 100).map(p => JSON.parse(JSON.stringify(p))), has_more: rows.length > (body.page_size || 100) };
  }
}
module.exports = { FakeNotion, uid };
