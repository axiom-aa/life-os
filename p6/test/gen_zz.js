// Expands zz_6a_tests.js (helper form) into plain SDK code (no arrow functions, no template literals).
const fs = require('fs');
const src = fs.readFileSync(__dirname + '/zz_6a_tests.js', 'utf8');
const PG = "{ postgres: { id: 'tHjIlzrQVlVvPUO3', name: 'Life OS Postgres (lifeos_n8n)' } }";
let out = src.replace(/^const PG = .*\n/m, '').replace(/^const q = [\s\S]*?credentials: PG \} \}\);\n/m, '');
out = out.replace(/q\('([^']+)', ("(?:[^"\\]|\\.)*")(?:, ("(?:[^"\\]|\\.)*"))?\)/g, (m, name, query, params) =>
  `node({ type: 'n8n-nodes-base.postgres', version: 2.6, config: { name: '${name}', executeOnce: true, alwaysOutputData: true, onError: 'continueRegularOutput', parameters: { operation: 'executeQuery', query: ${query}, options: { ${params ? `queryReplacement: ${params}` : ''} } }, credentials: ${PG} } })`);
out = out.replace(/jsCode: `([\s\S]*?)` \}/, (m, body) => `jsCode: ${JSON.stringify(body)} }`);
fs.writeFileSync(__dirname + '/zz_6a_tests.sdk.js', out);
console.log(out.length, /=>/.test(out.replace(/jsCode: "(?:[^"\\]|\\.)*"/g, '')) ? 'ARROW LEFT' : 'clean');
