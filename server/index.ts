import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { createApi, localGuard } from './api.ts';
import { Store } from './store.ts';

const directory = resolve('dist');
const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.jpg': 'image/jpeg', '.png': 'image/png', '.woff2': 'font/woff2',
};
const store = new Store();
const handle = createApi(store);
const port = Number(process.env.KV_PORT ?? 4173);

const server = createServer(async (req, res) => {
  if (req.url?.startsWith('/api/')) { await handle(req, res); return; }
  try {
    localGuard(req);
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
    const url = new URL(req.url ?? '/', 'http://localhost');
    const name = decodeURIComponent(url.pathname);
    const target = resolve(directory, '.' + (name === '/' ? '/index.html' : name));
    if (!target.startsWith(directory + sep)) { res.writeHead(404).end(); return; }
    const file = await stat(target).catch(() => null);
    if (!file?.isFile()) { res.writeHead(404).end('Build the Studio with npm run build.'); return; }
    res.writeHead(200, {
      'Content-Type': mime[extname(target)] ?? 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; media-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      'Cache-Control': name.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    if (req.method === 'HEAD') res.end(); else createReadStream(target).on('error', () => res.destroy()).pipe(res);
  } catch { res.writeHead(403).end('Open Studio on localhost.'); }
});
const bind = process.env.KV_BIND_ADDR ?? '127.0.0.1';
if (!['127.0.0.1','0.0.0.0'].includes(bind)) throw new Error('KV_BIND_ADDR must be a loopback or container bind address.');
server.listen(port, bind, () => console.log(`KathaVerse Studio at ${process.env.KV_PUBLIC_ORIGIN || `http://127.0.0.1:${port}`}`));
