// Builds nodes/review and nodes/close with only the lib helpers each node uses. Same code, tree-shaken.
const fs = require('fs'), path = require('path');
const lines = fs.readFileSync(path.join(__dirname, 'src/lib.js'), 'utf8').split('\n');
const decls = []; let cur = null;
for (const line of lines) {
  const m = /^(?:const|let|function)\s+([A-Za-z_$][\w$]*)/.exec(line);
  if (m) { cur = { name: m[1], text: [] }; decls.push(cur); }
  if (cur) cur.text.push(line);
}
decls.forEach(d => { while (d.text.length && /^\s*(\/\/.*)?$/.test(d.text[d.text.length - 1])) d.text.pop(); d.body = d.text.join('\n'); });
const uses = (code, name) => new RegExp(`(^|[^\\w$.])${name.replace(/\$/g, '\\$')}([^\\w$]|$)`).test(code);
const header = '// ===== Life OS Phase 6 shared helpers (lib p6-1, only what this node uses; full lib in p6/src/lib.js) =====\n';
for (const [dir, out] of [['src', 'review'], ['close', 'close']]) {
  fs.mkdirSync(path.join(__dirname, 'nodes', out), { recursive: true });
  for (const f of fs.readdirSync(path.join(__dirname, dir)).filter(f => /^\d/.test(f)).sort()) {
    const body = fs.readFileSync(path.join(__dirname, dir, f), 'utf8');
    const need = new Set(['LIB_VERSION']); let changed = true; let corpus = body;
    while (changed) { changed = false; for (const d of decls) if (!need.has(d.name) && uses(corpus, d.name)) { need.add(d.name); corpus += '\n' + d.body; changed = true; } }
    const code = header + decls.filter(d => need.has(d.name)).map(d => d.body).join('\n') + '\n// ===== end lib =====\n' + body;
    new Function('$input', '$', code);
    fs.writeFileSync(path.join(__dirname, 'nodes', out, f), code);
  }
}
console.log('slim built');
