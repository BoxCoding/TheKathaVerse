import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createServer as createViteServer } from 'vite';
import { createApi, localGuard } from './api.ts';
import { Store } from './store.ts';

const store = new Store();
const handle = createApi(store);
const vite = await createViteServer({ server: { middlewareMode: true, allowedHosts: ['127.0.0.1', 'localhost'] } });
const server = createServer((req, res) => {
  try { localGuard(req); }
  catch { res.writeHead(403).end('Open Studio on localhost.'); return; }
  if (req.url?.startsWith('/api/')) void handle(req, res);
  else vite.middlewares(req, res);
});
const worker = spawn(process.execPath, ['server/worker.ts'], { stdio: 'inherit' });
worker.on('error', () => console.error('Could not start the local worker.'));
const port = Number(process.env.KV_PORT ?? 4173);
server.listen(port, '127.0.0.1', () => console.log(`KathaVerse Studio at http://127.0.0.1:${port}`));
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => {
  worker.kill(signal);
  void vite.close().finally(() => server.close(() => process.exit(0)));
});
