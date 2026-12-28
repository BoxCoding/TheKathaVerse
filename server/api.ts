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
import { addDefect, approvedFilm, approveFilm, assetPath, buildAssembly, chooseAsset, closeDefect, defectClose, defectInput,
  defects, filmCandidate, getAsset, importAsset, intake, projectAssets, reviewInput, selectAsset } from './production.ts';
import { applyStoryDraft, changePaid, costSummary, draftApplication, paidApproval, paidCapabilities, paidJobs, priceJob, queuePaid, quoteRequest, settlement } from './live-providers.ts';
import { analytics, cancelPublishing, confirmChannel, disconnect, finishConnection, inventory, laneSchema, publishApproval,
  publishInput, publishPlan, publishingJobs, queuePublishing, reportsInput, startConnection, studioOrigin, youtubeChannels, youtubeStatus } from './youtube.ts';
import { intelligence, intelligenceInput, intelligenceKind, saveIntelligence } from './intelligence.ts';
import { mediaGrant, sharingKey, verifyMediaGrant } from './media-grants.ts';

const loginSchema = z.object({ password: z.string().max(512) }).strict();
const revisionSchema = z.object({ revision: z.number().int().min(1) }).strict();
const splitInput = revisionSchema.extend({ shotId: uuid, offsetMs: z.number().int().min(1000).max(119000).multipleOf(100) });
const restoreInput = revisionSchema.extend({ target: z.number().int().positive() });
const renderInput = revisionSchema.extend({ mode: z.enum(['demo','assembly']).default('demo') });
const youtubeLane = z.object({ lane: laneSchema }).strict();
const youtubeChannel = youtubeLane.extend({ channelId: z.string().regex(/^UC[A-Za-z0-9_-]{22}$/) });
const approvedJob = z.object({ jobId: uuid }).strict();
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
describe('/api/projects/{id}/workflow', 'get', 'Read current gates and durable workflow jobs');
describe('/api/projects/{id}/history', 'get', 'List persisted timeline and project revisions');
describe('/api/projects/{id}/history/restore', 'post', 'Save a new revision from an immutable old revision', restoreInput);
describe('/api/projects/{id}/split', 'post', 'Split a cut outside its dialogue window', splitInput);
describe('/api/projects/{id}/render', 'post', 'Queue a demo or production media render', renderInput, 202);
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
describe('/api/projects/{id}/production', 'get', 'List authorized media, selected takes, defects and assembly jobs');
describe('/api/projects/{id}/production/assets', 'post', 'Import authorized media bytes with encoded provenance in X-KV-Intake', undefined, 201);
describe('/api/projects/{id}/production/select', 'post', 'Select an exact current asset', selectAsset);
describe('/api/projects/{id}/production/defects', 'post', 'Record a specific quality defect', defectInput, 201);
describe('/api/projects/{id}/production/defects/{defectId}', 'patch', 'Record a reviewed defect resolution', defectClose);
describe('/api/projects/{id}/production/candidate', 'post', 'Read the final review scope', approvedJob);
describe('/api/projects/{id}/production/approval', 'post', 'Approve the exact production cut', reviewInput, 201);
describe('/api/projects/{id}/providers', 'get', 'Read provider jobs and cost ledger');
describe('/api/projects/{id}/providers/quote', 'post', 'Request a scoped paid provider quote', quoteRequest, 201);
describe('/api/projects/{id}/providers/jobs', 'post', 'Reserve an approved charge and enqueue the quoted job', paidApproval, 202);
describe('/api/projects/{id}/intelligence', 'get', 'Read source records, canon, experiments, and rollout plans');
describe('/api/projects/{id}/intelligence', 'post', 'Save a reviewed planning record', intelligenceInput, 201);
describe('/api/youtube/status', 'get', 'Read connection status');
describe('/api/youtube/connect', 'post', 'Begin an OAuth request scoped to a workflow', youtubeLane);
describe('/api/youtube/channels', 'get', 'List authorized channels');
describe('/api/youtube/channel', 'post', 'Confirm exact authorized channel', youtubeChannel);
describe('/api/youtube/disconnect', 'post', 'Remove the connection and revoke OAuth authorization', youtubeLane);
describe('/api/youtube/inventory', 'get', 'Read the confirmed channel inventory');
describe('/api/youtube/analytics', 'post', 'Request a permitted official YouTube report', reportsInput);
describe('/api/projects/{id}/publishing', 'get', 'List recorded YouTube tasks');
describe('/api/projects/{id}/publishing/preview', 'post', 'Preview the exact external mutation', publishInput);
describe('/api/projects/{id}/publishing/jobs', 'post', 'Queue an exact owner-approved YouTube operation', publishApproval, 202);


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
  const configuredOrigin = process.env.KV_PUBLIC_ORIGIN;
  const gateway = configuredOrigin ? studioOrigin(configuredOrigin) : null;
  if (gateway ? req.headers.host !== gateway.host : !/^(127\.0\.0\.1|localhost)(:\d{1,5})?$/.test(req.headers.host ?? '')) {
    throw new Fault(403, 'STUDIO_HOST', 'Use the configured Studio address.');
  }
  const origin = gateway?.origin ?? `http://${req.headers.host}`;
  if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method ?? '') &&
      (req.headers['sec-fetch-site'] === 'cross-site' || req.headers.origin && req.headers.origin !== origin)) {
    throw new Fault(403, 'CROSS_ORIGIN', 'The request origin must match Studio.');
  }
}

const secureCookie = () => process.env.KV_PUBLIC_ORIGIN?.startsWith('https://') ? '; Secure' : '';
function oauthCookie(req: IncomingMessage) {
  return req.headers.cookie?.match(/(?:^|;\s*)kv_oauth=([A-Za-z0-9_-]{43})(?:;|$)/)?.[1] ?? '';
}
function assetMetadata(req: IncomingMessage) {
  const raw = req.headers['x-kv-intake'];
  if (typeof raw !== 'string' || raw.length > 14000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) {
    throw new Fault(422, 'MEDIA_METADATA', 'Provide validated upload provenance.');
  }
  let decoded: unknown;
  try { decoded = JSON.parse(Buffer.from(raw, 'base64').toString()); }
  catch { throw new Fault(422, 'MEDIA_METADATA', 'Provide validated upload provenance.'); }
  return intake.parse(decoded);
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

async function streamProductionAsset(res: ServerResponse, store: Store, project: string, id: string) {
  const asset = getAsset(store, project, id);
  const path = assetPath(store, asset.id);
  const info = await stat(path);
  if (info.size !== asset.size) throw new Fault(409, 'MEDIA_INTEGRITY', 'The media size no longer matches its stored record.');
  res.writeHead(200, { 'Content-Type': asset.mime, 'Content-Length': asset.size, 'Cache-Control': 'private, no-store' });
  return createReadStream(path).on('error', () => res.destroy()).pipe(res);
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
  if (process.env.KV_PUBLIC_ORIGIN && !password) throw new Error('Set KV_OWNER_PASSWORD for the configured public origin.');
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
      if (route === '/api/youtube/oauth/callback' && method === 'GET') {
        res.setHeader('Set-Cookie', 'kv_oauth=; HttpOnly; SameSite=Lax; Path=/api/youtube/oauth/callback; Max-Age=0' + secureCookie());
        try {
          await finishConnection(store, url.searchParams.get('state') ?? '', oauthCookie(req), url.searchParams.get('code') ?? '');
          res.writeHead(303, { Location: '/?youtube=connected#publishing', 'Cache-Control': 'no-store' }).end();
        } catch {
          res.writeHead(303, { Location: '/?youtube=authorization-failed#publishing', 'Cache-Control': 'no-store' }).end();
        }
        return;
      }
      const share = /^\/api\/shared-media\/([a-f0-9-]{36})\/([a-f0-9-]{36})$/.exec(route);
      if (share && method === 'GET') {
        const asset = getAsset(store, uuid.parse(share[1]), uuid.parse(share[2]));
        verifyMediaGrant(sharingKey(), url.searchParams.get('grant') ?? '', { project: asset.project_id, asset: asset.id, checksum: asset.checksum });
        return await streamProductionAsset(res, store, asset.project_id, asset.id);
      }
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
        res.setHeader('Set-Cookie', `kv_session=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${seconds}${secureCookie()}`);
        return json(res, { authenticated: true, mode: 'demo' });
      }
      if (!token) throw new Fault(401, 'SESSION_REQUIRED', 'Open the local owner workspace to continue.');
      if (route === '/api/auth/logout' && method === 'POST') {
        await body(req);
        store.db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hash(token));
        res.setHeader('Set-Cookie', 'kv_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' + secureCookie());
        return json(res, { authenticated: false });
      }
      if (route === '/api/providers' && method === 'GET') return json(res, [localRenderer.capability, ...paidCapabilities()]);
      if (route === '/api/openapi.json' && method === 'GET') return json(res, docs);
      if (route === '/api/projects' && method === 'GET') {
        store.ensurePilot();
        return json(res, store.list());
      }
      if (route === '/api/projects' && method === 'POST') return json(res, store.create(briefSchema.parse(await body(req))), 201);
      if (route === '/api/concepts' && method === 'GET') return json(res, concepts.map(([title, genre, premise]) => ({ title, genre, premise })));
      const parts = route.split('/').slice(2);
      const [area, key, action, filename, sub, tail] = parts;
      if (area === 'youtube') {
        if (key === 'status' && method === 'GET') return json(res, youtubeStatus(store));
        if (key === 'connect' && method === 'POST') {
          const { lane } = youtubeLane.parse(await body(req));
          const start = startConnection(store, lane, hash(token));
          res.setHeader('Set-Cookie', `kv_oauth=${start.browser}; HttpOnly; SameSite=Lax; Path=/api/youtube/oauth/callback; Max-Age=600${secureCookie()}`);
          return json(res, { url: start.url });
        }
        if (key === 'channels' && method === 'GET') return json(res, await youtubeChannels(store, laneSchema.parse(url.searchParams.get('lane'))));
        if (key === 'channel' && method === 'POST') {
          const input = youtubeChannel.parse(await body(req));
          return json(res, await confirmChannel(store, input.lane, input.channelId));
        }
        if (key === 'disconnect' && method === 'POST') {
          const { lane } = youtubeLane.parse(await body(req));
          return json(res, await disconnect(store, lane));
        }
        if (key === 'inventory' && method === 'GET') return json(res, await inventory(store, url.searchParams.get('cursor') ?? undefined));
        if (key === 'analytics' && method === 'POST') return json(res, await analytics(store, reportsInput.parse(await body(req))));
      }
      if (area === 'projects' && key) {
        const id = uuid.parse(key);
        if (action === 'production') {
          if (!filename && method === 'GET') {
            const jobs = store.db.prepare(`SELECT * FROM jobs WHERE project_id=? AND json_type(spec, '$.assembly')='object' ORDER BY rowid DESC LIMIT 30`)
              .all(id) as unknown as import('./store.ts').JobRow[];
            return json(res, { assets: projectAssets(store, id), defects: defects(store, id), jobs: jobs.map(jobView), sharing: !!sharingKey() });
          }
          if (filename === 'assets' && !sub && method === 'POST') {
            if (req.headers['content-type'] !== 'application/octet-stream') throw new Fault(415, 'MEDIA_BYTES', 'Send binary media as application/octet-stream.');
            return json(res, await importAsset(store, id, assetMetadata(req), req, { origin: 'owner-upload' }), 201);
          }
          if (filename === 'assets' && sub && tail === 'share' && method === 'POST') {
            await body(req);
            const key = sharingKey();
            if (!key) throw new Fault(409, 'MEDIA_SHARING_DISABLED', 'Configure an instance-specific signed media key.');
            const asset = getAsset(store, id, uuid.parse(sub));
            const grant = mediaGrant(key, { project: id, asset: asset.id, checksum: asset.checksum });
            store.event(id, null, 'media.link_created', 'Owner created a five-minute link for a specific media asset.');
            return json(res, { url: `/api/shared-media/${id}/${asset.id}?grant=${encodeURIComponent(grant.token)}`, expires: grant.expires });
          }
          if (filename === 'assets' && sub && method === 'GET') return await streamProductionAsset(res, store, id, uuid.parse(sub));
          if (filename === 'select' && method === 'POST') {
            const { assetId } = selectAsset.parse(await body(req));
            return json(res, chooseAsset(store, id, assetId));
          }
          if (filename === 'defects' && !sub && method === 'POST') return json(res, addDefect(store, id, defectInput.parse(await body(req))), 201);
          if (filename === 'defects' && sub && method === 'PATCH') {
            const { resolution } = defectClose.parse(await body(req));
            return json(res, closeDefect(store, id, uuid.parse(sub), resolution));
          }
          if (filename === 'candidate' && method === 'POST') {
            const { jobId } = approvedJob.parse(await body(req));
            const current = filmCandidate(store, id, jobId);
            let approved = false;
            try { approvedFilm(store, id, jobId); approved = true; } catch { /* The final candidate is still awaiting approval. */ }
            return json(res, { jobId, checksum: current.checksum, file: current.render.items['preview.mp4'], approved });
          }
          if (filename === 'approval' && method === 'POST') return json(res, approveFilm(store, id, reviewInput.parse(await body(req))), 201);
        }
        if (action === 'providers') {
          if (!filename && method === 'GET') return json(res, { jobs: paidJobs(store, id), ledger: costSummary(store, id), capabilities: paidCapabilities() });
          if (filename === 'apply-draft' && method === 'POST') return json(res, applyStoryDraft(store, id, draftApplication.parse(await body(req))));
          if (filename === 'quote' && method === 'POST') return json(res, priceJob(store, id, quoteRequest.parse(await body(req))), 201);
          if (filename === 'jobs' && !sub && method === 'POST') return json(res, queuePaid(store, id, paidApproval.parse(await body(req))), 202);
          if (filename === 'jobs' && sub && tail === 'settle' && method === 'POST') return json(res, changePaid(store, id, uuid.parse(sub), settlement.parse(await body(req))));
          if (filename === 'jobs' && sub && tail === 'cancel' && method === 'POST') {
            await body(req);
            return json(res, changePaid(store, id, uuid.parse(sub)));
          }
        }
        if (action === 'publishing') {
          if (!filename && method === 'GET') return json(res, publishingJobs(store, id));
          if (filename === 'preview' && method === 'POST') return json(res, publishPlan(store, id, publishInput.parse(await body(req))));
          if (filename === 'jobs' && !sub && method === 'POST') return json(res, queuePublishing(store, id, publishApproval.parse(await body(req))), 202);
          if (filename === 'jobs' && sub && tail === 'cancel' && method === 'POST') {
            await body(req);
            return json(res, cancelPublishing(store, id, uuid.parse(sub)));
          }
        }
        if (action === 'intelligence' && !filename) {
          if (method === 'GET') return json(res, intelligence(store, id, intelligenceKind.optional().parse(url.searchParams.get('kind') ?? undefined)));
          if (method === 'POST') return json(res, saveIntelligence(store, id, intelligenceInput.parse(await body(req))), 201);
        }
        if (action === 'workflow' && method === 'GET') {
          const item = store.detail(id);
          return json(res, { projectId: id, revision: item.revision, stage: item.stage, approvals: item.approvals,
            renders: item.jobs, providers: paidJobs(store,id), publishing: publishingJobs(store,id), defects: defects(store,id) });
        }
        if (action === 'history' && !filename && method === 'GET') return json(res, store.history(id));
        if (action === 'history' && filename === 'restore' && method === 'POST') {
          const { revision,target } = restoreInput.parse(await body(req));
          return json(res, store.restoreRevision(id,revision,target));
        }
        if (action === 'split' && method === 'POST') {
          const input = splitInput.parse(await body(req));
          return json(res, store.splitShot(id,input.revision,input.shotId,input.offsetMs));
        }
        if (!action && method === 'GET') return json(res, store.detail(id));
        if (!action && method === 'PATCH') return json(res, store.patch(id, patchSchema.parse(await body(req))));
        if (action === 'approvals' && method === 'POST') {
          const input = approvalSchema.parse(await body(req));
          return json(res, store.approve(id, input.gate, input.checksum, input.revision));
        }
        if (action === 'render' && method === 'POST') {
          const { revision, mode } = renderInput.parse(await body(req));
          return json(res, store.enqueue(id, revision, mode === 'assembly' ? (snapshot) => buildAssembly(store, id, snapshot) : undefined), 202);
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
        const status = youtubeStatus(store);
        return json(res, { label: demoLabel, connectedChannel: status.write.channelId, publishingAvailable: status.writesEnabled && !!status.write.channelId, visibility: 'private' });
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
