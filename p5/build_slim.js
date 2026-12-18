// Builds nodes/ with only the lib helpers each node uses (smaller paste/upload). Same code, tree-shaken.
const fs = require('fs'), path = require('path');
const lib = fs.readFileSync(path.join(__dirname, 'src/lib.js'), 'utf8');
const lines = lib.split('\n');
// Split lib into top-level declarations (a declaration starts at column 0 with const/function/let)
const decls = []; let cur = null;
for (const line of lines) {
  const m = /^(?:const|let|function)\s+([A-Za-z_$][\w$]*)/.exec(line);
  if (m) { cur = { name: m[1], text: [] }; decls.push(cur); }
  if (cur) cur.text.push(line);
}
// Leading comments before each decl stay with the previous one; fine for code, trimmed below.
decls.forEach(d => { while (d.text.length && /^\s*(\/\/.*)?$/.test(d.text[d.text.length - 1])) d.text.pop(); d.body = d.text.join('\n'); });
const uses = (code, name) => new RegExp(`(^|[^\\w$.])${name.replace(/\$/g, '\\$')}([^\\w$]|$)`).test(code);
const header = '// ===== Life OS Phase 5 shared helpers (lib p5-1, only what this node uses; full lib in src/lib.js) =====\n';
for (const f of fs.readdirSync(path.join(__dirname, 'src')).filter(f => /^\d/.test(f)).sort()) {
  const body = fs.readFileSync(path.join(__dirname, 'src', f), 'utf8');
  const need = new Set(); let changed = true; let corpus = body;
  while (changed) { changed = false; for (const d of decls) if (!need.has(d.name) && uses(corpus, d.name)) { need.add(d.name); corpus += '\n' + d.body; changed = true; } }
  if (need.has('fail') || true) need.add('LIB_VERSION');
  const kept = decls.filter(d => need.has(d.name)).map(d => d.body).join('\n');
  const out = header + kept + '\n// ===== end lib =====\n' + body;
  new Function('$input', '$', out);
  fs.writeFileSync(path.join(__dirname, 'nodes', f), out);
}
console.log('slim built');
