// Phase 3 workflows: 01_conversation_sync (capture + LLM extraction) and sub_reconcile_item (reconciler).
// workflow.json is the n8n export with each Code node's body moved to src/ (and pinned data, IDs and
// instance details removed). This script checks every Code node compiles, and writes workflow.full.json
// with the code put back in, ready to import into n8n.  Run: node p3/build.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
let checked = 0;
for (const folder of ['conversation_sync', 'reconcile_item']) {
  const dir = path.join(here, folder);
  const wf = JSON.parse(fs.readFileSync(path.join(dir, 'workflow.json'), 'utf8'));
  for (const node of wf.nodes) {
    const m = /^\/\/ Source: p3\/[^/]+\/src\/(.+\.js)$/.exec(node.parameters?.jsCode ?? '');
    if (!m) continue;
    const code = fs.readFileSync(path.join(dir, 'src', m[1]), 'utf8');
    new AsyncFunction('$input', '$', '$now', '$runIndex', code);   // throws on a syntax error
    node.parameters.jsCode = code.split('\n').slice(1).join('\n'); // drop the header comment
    checked++;
  }
  fs.writeFileSync(path.join(dir, 'workflow.full.json'), JSON.stringify(wf, null, 2) + '\n');
}
console.log(`p3: ${checked} Code nodes compile; workflow.full.json written`);
