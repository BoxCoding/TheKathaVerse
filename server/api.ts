import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import { brandSchema, briefSchema, gateSchema, legacySchema, patchSchema, researchSchema, uuid } from './contracts.ts';
import { concepts, demoLabel } from './creative.ts';
import { captions, files, screenplay } from './media.ts';
import type { MediaFile } from './media.ts';
import { Fault, hash, jobView, now, Store } from './store.ts';
import type { RenderSpec } from './store.ts';
import { attemptDir } from './worker.ts';
import { localRenderer } from './providers.ts';

const loginSchema = z.object({ password: z.string().max(512) }).strict();
const revisionSchema = z.object({ revision: z.number().int().min(1) }).strict();
const approvalSchema = revisionSchema.extend({ gate: gateSchema, checksum: z.string().regex(/^[a-f0-9]{64}$/) });
const assetInput = z.object({ type: z.enum(['image/png', 'image/jpeg']), data: z.string().max(2800000) }).strict();
const noteSchema = z.object({ text: z.string().trim().min(1).max(2500) }).strict();
const docs = {
  openapi: '3.1.0', info: { title: 'KathaVerse Studio Local API', version: '3.0.0' },
  components: { securitySchemes: { ownerCookie: { type: 'apiKey', in: 'cookie', name: 'kv_session' } } },
  security: [{ ownerCookie: [] }],
  paths: {} as Record<string, Record<string, unknown>>,
};
function describe(url: string, method: string, summary: string, schema?: z.ZodType, status = 200) {
  const parameters = [...url.matchAll(/\{([^}]+)\}/g)].map(([, name]) => ({ name, in: 'path', required: true,
    schema: ['id'].includes(name) ? { type: 'string', format: 'uuid' } : { type: 'string' } }));
  docs.paths[url] ??= {};
  docs.paths[url][method] = {
    summary, ...(parameters.length ? { parameters } : {}),
    ...(schema ? { requestBody: { required: true, content: { 'application/json': { schema: z.toJSONSchema(schema, { target: 'openapi-3.0' }) } } } } : {}),
    responses: { [status]: { description: 'Successful operation' }, default: { description: 'Structured error' } },
    ...(['/api/auth/login', '/api/auth/session', '/api/health'].includes(url) ? { security: [] } : {}),
  };
}
describe('/api/auth/session', 'get', 'Read local owner session');
describe('/api/auth/login', 'post', 'Create local owner session', loginSchema);
describe('/api/auth/logout', 'post', 'Revoke local owner session', z.object({}));
describe('/api/health', 'get', 'Check local media tooling');
describe('/api/projects', 'get', 'List projects');
describe('/api/projects', 'post', 'Create project', briefSchema, 201);
describe('/api/projects/{id}', 'get', 'Read the current project revision');
describe('/api/projects/{id}', 'patch', 'Create a new project revision', patchSchema);
describe('/api/projects/{id}/approvals', 'post', 'Approve an exact revision and scope', approvalSchema);
describe('/api/projects/{id}/render', 'post', 'Queue an idempotent local render', revisionSchema, 202);
describe('/api/projects/{id}/events', 'get', 'List recorded workflow events');
describe('/api/projects/{id}/screenplay.txt', 'get', 'Download working screenplay');
describe('/api/jobs/{id}', 'get', 'Read render job');
describe('/api/jobs/{id}/events', 'get', 'Stream persisted job state over SSE');
describe('/api/jobs/{id}/cancel', 'post', 'Request local render cancellation', z.object({}));
describe('/api/jobs/{id}/resume', 'post', 'Retry a failed or cancelled render', z.object({}));
describe('/api/jobs/{id}/files/{name}', 'get', 'Stream a verified render output');
describe('/api/legacy', 'get', 'List provisional audit worksheet');
describe('/api/legacy/{id}', 'patch', 'Save owner worksheet notes', legacySchema);
describe('/api/brand', 'get', 'Read local brand profile');
describe('/api/brand', 'patch', 'Save local brand profile', brandSchema);
describe('/api/assets', 'post', 'Import an owner-supplied brand reference', assetInput, 201);
describe('/api/assets/{id}', 'get', 'Read imported brand image');
describe('/api/research', 'get', 'List owner-supplied source records');
describe('/api/research', 'post', 'Save a source link and evidence', researchSchema, 201);
describe('/api/notes', 'get', 'List manual creative observations');
describe('/api/notes', 'post', 'Save a manual creative observation', noteSchema, 201);
describe('/api/concepts', 'get', 'List internally authored evergreen concepts');
describe('/api/providers', 'get', 'Read capabilities for configured media providers');

function json(res: ServerResponse, value: unknown, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}
function download(res: ServerResponse, text: string, filename: string, mediaType = 'text/plain; charset=utf-8') {
  res.writeHead(200, { 'Content-Type': mediaType, 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="${filename}"` });
  res.end(text);
}

async function body(req: IncomingMessage, max = 160000) {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    throw new Fault(415, 'JSON_REQUIRED', 'Send an application/json request.');
  }
  if (Number(req.headers['content-length']) > max) throw new Fault(413, 'PAYLOAD_LIMIT', 'The submitted data exceeds the size limit.');
  const buffers: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > max) throw new Fault(413, 'PAYLOAD_LIMIT', 'The submitted data exceeds the size limit.');
    buffers.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(buffers).toString()) as unknown; }
  catch { throw new Fault(400, 'INVALID_JSON', 'The request contains invalid JSON.'); }
}

export function localGuard(req: IncomingMessage) {
  if (!/^(127\.0\.0\.1|localhost)(:\d{1,5})?$/.test(req.headers.host ?? '')) {
    throw new Fault(403, 'LOCAL_ONLY', 'Open Studio on localhost.');
  }
  if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method ?? '') &&
      (req.headers['sec-fetch-site'] === 'cross-site' || req.headers.origin && req.headers.origin !== `http://${req.headers.host}`)) {
    throw new Fault(403, 'CROSS_ORIGIN', 'The request origin must match Studio.');
  }
}

function session(req: IncomingMessage, store: Store) {
  const token = req.headers.cookie?.match(/(?:^|;\s*)kv_session=([a-f0-9]{64})(?:;|$)/)?.[1];
  return token && store.db.prepare('SELECT token_hash FROM sessions WHERE token_hash=? AND expires>?')
    .get(hash(token), Date.now()) ? token : null;
}

function assetBytes(input: z.infer<typeof assetInput>) {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(input.data)) throw new Fault(422, 'INVALID_ASSET', 'Upload a valid PNG or JPEG.');
  const bytes = Buffer.from(input.data, 'base64');
  const png = bytes.length >= 33 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    && bytes.toString('ascii', 12, 16) === 'IHDR' && bytes.readUInt32BE(16) <= 10000 && bytes.readUInt32BE(20) <= 10000;
  const jpeg = bytes.length >= 30 && bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
    && bytes.subarray(-2).equals(Buffer.from([255, 217]));
  if (bytes.length > 2000000 || !(input.type === 'image/png' ? png : jpeg)) throw new Fault(422, 'INVALID_ASSET', 'Use a valid PNG or JPEG under 2 MB.');
  return bytes;
}

async function sendMedia(req: IncomingMessage, res: ServerResponse, store: Store, id: string, name: string, attachment: boolean) {
  const job = store.job(id);
  const report = jobView(job).result;
  const filename = name as MediaFile;
  if (!Object.hasOwn(files, name) || job.state !== 'succeeded' || !report?.items[filename]) {
    throw new Fault(404, 'FILE_NOT_FOUND', 'Render file unavailable.');
  }
  const path = join(attemptDir(store, job), name);
  const file = await stat(path).catch(() => null);
  if (!file?.isFile() || file.size !== report.items[filename].bytes) throw new Fault(404, 'FILE_NOT_FOUND', 'Render file unavailable.');
  const headers: Record<string, string | number> = { 'Content-Type': files[filename], 'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, no-store', 'Content-Length': file.size,
    'Content-Disposition': `${attachment || name.endsWith('.html') ? 'attachment' : 'inline'}; filename="${name}"` };
  const range = req.headers.range;
  if (range) {
    const match = range.match(/^bytes=(\d*)-(\d*)$/);
    const start = match?.[1] ? Number(match[1]) : match?.[2] ? Math.max(0, file.size - Number(match[2])) : NaN;
    const end = match?.[1] && match[2] ? Math.min(Number(match[2]), file.size - 1) : file.size - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= file.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${file.size}` }).end();
      return;
    }
    headers['Content-Range'] = `bytes ${start}-${end}/${file.size}`;
    headers['Content-Length'] = end - start + 1;
    res.writeHead(206, headers);
    if (req.method === 'HEAD') res.end();
    else createReadStream(path, { start, end }).on('error', () => res.destroy()).pipe(res);
    return;
  }
  res.writeHead(200, headers);
  if (req.method === 'HEAD') res.end();
  else createReadStream(path).on('error', () => res.destroy()).pipe(res);
}

function events(req: IncomingMessage, res: ServerResponse, store: Store, id: string) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
  let last = '';
  const publish = () => {
    const data = JSON.stringify(jobView(store.job(id)));
    if (data !== last) { last = data; res.write(`data: ${data}\n\n`); }
    else res.write(': keepalive\n\n');
  };
  publish();
  const tick = setInterval(publish, 1500);
  const deadline = setTimeout(() => res.end(), 25000);
  res.on('close', () => { clearInterval(tick); clearTimeout(deadline); });
}

export function createApi(store: Store, password = process.env.KV_OWNER_PASSWORD ?? '') {
  let loginWindow = Date.now();
  let loginTries = 0;
  return async (req: IncomingMessage, res: ServerResponse) => {
    const method = req.method ?? 'GET';
    try {
      localGuard(req);
      const url = new URL(req.url ?? '/', 'http://localhost');
      const route = url.pathname;
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Frame-Options', 'DENY');
      res.setHeader('Referrer-Policy', 'no-referrer');
      if (route === '/api/health' && method === 'GET') return json(res, { status: 'ok', media: await localRenderer.status() });
      const token = session(req, store);
      if (route === '/api/auth/session' && method === 'GET') return json(res, { authenticated: !!token, passwordRequired: !!password, mode: 'demo' });
      if (route === '/api/auth/login' && method === 'POST') {
        const input = loginSchema.parse(await body(req));
        if (Date.now() - loginWindow > 60000) { loginWindow = Date.now(); loginTries = 0; }
        if (password && loginTries >= 8) throw new Fault(429, 'LOGIN_LIMIT', 'Try again in one minute.');
        if (password && !timingSafeEqual(Buffer.from(hash(password)), Buffer.from(hash(input.password)))) {
          loginTries++;
          throw new Fault(401, 'INVALID_LOGIN', 'The owner password did not match.');
        }
        loginTries = 0;
        const value = randomBytes(32).toString('hex');
        const seconds = 8 * 60 * 60;
        store.db.prepare('DELETE FROM sessions WHERE expires<=? OR token_hash=?').run(Date.now(), token ? hash(token) : '');
        store.db.prepare('INSERT INTO sessions VALUES (?,?)').run(hash(value), Date.now() + seconds * 1000);
        res.setHeader('Set-Cookie', `kv_session=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${seconds}`);
        return json(res, { authenticated: true, mode: 'demo' });
      }
      if (!token) throw new Fault(401, 'SESSION_REQUIRED', 'Open the local owner workspace to continue.');
      if (route === '/api/auth/logout' && method === 'POST') {
        await body(req);
        store.db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hash(token));
        res.setHeader('Set-Cookie', 'kv_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
        return json(res, { authenticated: false });
      }
      if (route === '/api/providers' && method === 'GET') return json(res, [localRenderer.capability]);
      if (route === '/api/openapi.json' && method === 'GET') return json(res, docs);
      if (route === '/api/projects' && method === 'GET') {
        store.ensurePilot();
        return json(res, store.list());
      }
      if (route === '/api/projects' && method === 'POST') return json(res, store.create(briefSchema.parse(await body(req))), 201);
      if (route === '/api/concepts' && method === 'GET') return json(res, concepts.map(([title, genre, premise]) => ({ title, genre, premise })));
      const parts = route.split('/').slice(2);
      const [area, key, action, filename] = parts;
      if (area === 'projects' && key) {
        const id = uuid.parse(key);
        if (!action && method === 'GET') return json(res, store.detail(id));
        if (!action && method === 'PATCH') return json(res, store.patch(id, patchSchema.parse(await body(req))));
        if (action === 'approvals' && method === 'POST') {
          const input = approvalSchema.parse(await body(req));
          return json(res, store.approve(id, input.gate, input.checksum, input.revision));
        }
        if (action === 'render' && method === 'POST') {
          const { revision } = revisionSchema.parse(await body(req));
          return json(res, store.enqueue(id, revision), 202);
        }
        if (action === 'events' && method === 'GET') {
          store.project(id);
          return json(res, store.events(id, null, z.coerce.number().int().min(0).parse(url.searchParams.get('after') ?? 0)));
        }
        if (['screenplay.txt', 'captions.srt'].includes(action) && method === 'GET') {
          const { snapshot, pilot } = store.project(id);
          const draft: RenderSpec = { snapshot, pilot, approval: '', inputHash: '' };
          return action === 'screenplay.txt' ? download(res, screenplay(draft), 'screenplay.txt') : download(res, captions(draft).srt, 'captions.srt');
        }
      }
      if (area === 'jobs' && key) {
        const id = uuid.parse(key);
        if (!action && method === 'GET') return json(res, jobView(store.job(id)));
        if (action === 'events' && method === 'GET') { store.job(id); return events(req, res, store, id); }
        if ((action === 'cancel' || action === 'resume') && method === 'POST') { await body(req); return json(res, store.jobAction(id, action)); }
        if (action === 'files' && filename && ['GET', 'HEAD'].includes(method)) return await sendMedia(req, res, store, id, filename, url.searchParams.has('download'));
      }
      if (area === 'legacy' && !key && method === 'GET') return json(res, store.legacy());
      if (area === 'legacy' && key && method === 'PATCH') return json(res, store.saveLegacy(uuid.parse(key), legacySchema.parse(await body(req))));
      if (route === '/api/brand' && method === 'GET') return json(res, store.brand());
      if (route === '/api/brand' && method === 'PATCH') return json(res, store.saveBrand(brandSchema.parse(await body(req))));
      if (route === '/api/assets' && method === 'POST') {
        const input = assetInput.parse(await body(req, 2850000));
        return json(res, { id: store.saveAsset(input.type, assetBytes(input)) }, 201);
      }
      if (area === 'assets' && key && method === 'GET') {
        const asset = store.asset(uuid.parse(key));
        res.writeHead(200, { 'Content-Type': asset.media_type, 'Cache-Control': 'private, no-store', 'Content-Length': asset.data.byteLength });
        return res.end(asset.data);
      }
      if ((route === '/api/research' || route === '/api/notes') && ['GET', 'POST'].includes(method)) {
        const table = route === '/api/research' ? 'research' : 'notes';
        if (method === 'GET') return json(res, store.db.prepare(`SELECT * FROM ${table} ORDER BY rowid DESC LIMIT 100`).all()
          .map((row) => ({ id: row.id, createdAt: row.created_at, ...JSON.parse(String(row.entry)) })));
        const input = await body(req);
        const entry = table === 'research' ? researchSchema.parse(input) : noteSchema.parse(input);
        const id = randomBytes(16).toString('hex');
        const createdAt = now();
        store.db.prepare(`INSERT INTO ${table} VALUES (?,?,?)`).run(id, JSON.stringify(entry), createdAt);
        return json(res, { id, createdAt, ...entry }, 201);
      }
      if (route === '/api/publishing/status' && method === 'GET') {
        return json(res, { label: demoLabel, connectedChannel: null, publishingAvailable: false, visibility: 'private' });
      }
      throw new Fault(404, 'ROUTE_NOT_FOUND', 'This local API endpoint is unavailable.');
    } catch (error) {
      if (res.headersSent) { res.end(); return; }
      if (error instanceof Fault) return json(res, { error: { code: error.code, message: error.message } }, error.status);
      if (error instanceof z.ZodError) return json(res, { error: { code: 'INVALID_INPUT',
        message: error.issues.map((issue) => `${issue.path.length ? issue.path.join('.') + ': ' : ''}${issue.message}`).join(' · ') } }, 422);
      console.error('Local API failure:', error instanceof Error ? error.name : 'unknown error');
      return json(res, { error: { code: 'INTERNAL_ERROR', message: 'Studio could not complete the request.' } }, 500);
    }
  };
}
