// Static dev server for demo mode. Binds 127.0.0.1 only and works on Windows paths (fix I9).
// `npm run dev` → http://localhost:4173 (demo). For the app in API mode against a fake gateway: `npm run mock`.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
export const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.md': 'text/plain; charset=utf-8' };

/** Serves one file from ROOT, refusing anything outside it. Returns false if not found. */
export async function serveStatic(req, res, root = ROOT) {
  let path;
  try { path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); } catch { return false; }
  if (path.endsWith('/')) path += 'index.html';
  const full = resolve(join(root, path));
  if (!(full === root || full.startsWith(root + sep))) { res.writeHead(403).end('Forbidden'); return true; }
  try {
    const s = await stat(full);
    if (!s.isFile()) return false;
    const bytes = await readFile(full);
    res.writeHead(200, { 'Content-Type': MIME[extname(full)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
    res.end(bytes);
    return true;
  } catch { return false; }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 4173;
  const host = process.env.HOST || '127.0.0.1';
  createServer(async (req, res) => { if (!(await serveStatic(req, res))) res.writeHead(404).end('Not found'); })
    .listen(port, host, () => console.log(`Future Self (demo mode) → http://localhost:${port}`));
}
