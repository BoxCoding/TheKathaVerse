import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { open, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { uuid } from './contracts.ts';
import { approvedFilm, verifyAssetBytes } from './production.ts';
import { digest, Fault, hash, now } from './store.ts';
import type { Store } from './store.ts';

export const googleScopes = {
  read: ['https://www.googleapis.com/auth/youtube.readonly', 'https://www.googleapis.com/auth/yt-analytics.readonly'],
  write: ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.force-ssl'],
} as const;
export const laneSchema = z.enum(['read','write']);
type Lane = z.infer<typeof laneSchema>;
const channelSchema = z.string().regex(/^UC[A-Za-z0-9_-]{22}$/);
const videoSchema = z.string().regex(/^[A-Za-z0-9_-]{11}$/);
const cursorSchema = z.string().regex(/^[A-Za-z0-9_=-]{1,512}$/);
const tokenSchema = z.object({ access_token: z.string().min(1), refresh_token: z.string().optional(), expires_in: z.number().int().positive(),
  scope: z.string().optional() });
type Token = { access: string; refresh: string; expires: number; scopes: string[] };
type Connection = { lane: Lane; token_box: string; connection_id: string; channel_id: string | null; updated_at: string };
type Runtime = { clientId?: string; clientSecret?: string; origin?: string; key?: Buffer; writes: boolean; fetch?: typeof fetch };

export function youtubeRuntime(): Runtime {
  const value = process.env.KV_TOKEN_KEY;
  return { clientId: process.env.KV_YOUTUBE_CLIENT_ID, clientSecret: process.env.KV_YOUTUBE_CLIENT_SECRET,
    origin: process.env.KV_PUBLIC_ORIGIN || process.env.KV_LOCAL_ORIGIN || `http://127.0.0.1:${process.env.KV_PORT ?? 4173}`,
    key: value ? Buffer.from(value, 'base64') : undefined, writes: process.env.KV_ENABLE_YOUTUBE_WRITES === '1' };
}

export function studioOrigin(origin: string) {
  const url = new URL(origin);
  const loopback = ['localhost','127.0.0.1'].includes(url.hostname);
  if (url.origin !== origin || (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:'))) throw new Error('Set a canonical HTTPS main origin or a loopback HTTP origin.');
  return url;
}
const configured = (config: Runtime) => !!(config.clientId && config.clientSecret && config.origin && config.key?.length === 32);
function configRequired(config: Runtime) {
  if (!configured(config)) throw new Fault(409, 'YOUTUBE_CONFIGURATION', 'Configure Google OAuth and a 32-byte token encryption key.');
  return studioOrigin(config.origin!);
}
const redirectUri = (config: Runtime) => configRequired(config).origin + '/api/youtube/oauth/callback';

function seal(config: Runtime, binding: string, value: unknown) {
  configRequired(config);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', config.key!, iv);
  cipher.setAAD(Buffer.from(binding));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64url');
}
function openBox<T>(config: Runtime, binding: string, sealed: string): T {
  configRequired(config);
  try {
    const bytes = Buffer.from(sealed, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', config.key!, bytes.subarray(0, 12));
    decipher.setAAD(Buffer.from(binding));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString()) as T;
  } catch { throw new Fault(409, 'YOUTUBE_CONNECTION_LOCKED', 'Connect again with the configured token key.'); }
}

async function google(config: Runtime, url: URL | string, init: RequestInit = {}) {
  return (config.fetch ?? fetch)(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(35000) });
}
async function checked(response: Response, label: string) {
  if (!response.ok) throw new Fault(response.status === 401 || response.status === 403 ? 409 : 502, 'YOUTUBE_API', `${label} is unavailable (HTTP ${response.status}). Check the connection and granted permissions.`);
  return response.json() as Promise<unknown>;
}
async function exchange(config: Runtime, params: Record<string, string>) {
  const response = await google(config, 'https://oauth2.googleapis.com/token', { method: 'POST',
    body: new URLSearchParams({ ...params, client_id: config.clientId!, client_secret: config.clientSecret! }) });
  return tokenSchema.parse(await checked(response, 'Google OAuth token exchange'));
}
const connection = (store: Store, lane: Lane) => store.db.prepare('SELECT * FROM youtube_connections WHERE lane=?').get(lane) as Connection | undefined;
const credentials = (config: Runtime, row: Connection) => openBox<Token>(config, row.lane + ':' + row.connection_id, row.token_box);
const consent = (lane: Lane, scopes: string[]) => googleScopes[lane].every((scope) => scopes.includes(scope));

export function youtubeStatus(store: Store, runtime = youtubeRuntime()) {
  const record = (lane: Lane) => {
    const row = connection(store, lane);
    return { connected: !!row, channelId: row?.channel_id ?? null, updatedAt: row?.updated_at ?? null };
  };
  return { configured: configured(runtime), writesEnabled: runtime.writes, read: record('read'), write: record('write') };
}

export function startConnection(store: Store, lane: Lane, ownerSession: string, runtime = youtubeRuntime()) {
  configRequired(runtime);
  if (lane === 'write' && !runtime.writes) throw new Fault(409, 'YOUTUBE_WRITES_DISABLED', 'Enable the publishing integration before connecting a write credential.');
  const state = randomBytes(32).toString('base64url');
  const browser = randomBytes(32).toString('base64url');
  const verifier = randomBytes(48).toString('base64url');
  const challenge = Buffer.from(hash(verifier), 'hex').toString('base64url');
  const expires = Date.now() + 600000;
  store.transaction(() => {
    store.db.prepare('DELETE FROM oauth_states WHERE expires<=? OR owner_session=?').run(Date.now(), ownerSession);
    store.db.prepare('INSERT INTO oauth_states VALUES (?,?,?,?,?,?)').run(hash(state), hash(browser), ownerSession, verifier, lane, expires);
  });
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({ client_id: runtime.clientId!, redirect_uri: redirectUri(runtime),
    response_type: 'code', access_type: 'offline', prompt: 'consent', state,
    code_challenge: challenge, code_challenge_method: 'S256', scope: googleScopes[lane].join(' ') }).toString();
  return { url: url.href, browser };
}

export async function finishConnection(store: Store, state: string, browser: string, code: string, runtime = youtubeRuntime()) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(state) || !/^[A-Za-z0-9_-]{43}$/.test(browser) || !code || code.length > 3000) {
    throw new Fault(400, 'OAUTH_STATE', 'Start a new Google authorization from the Studio.');
  }
  const row = store.transaction(() => {
    const result = store.db.prepare(`SELECT o.* FROM oauth_states o JOIN sessions s ON o.owner_session=s.token_hash
      WHERE o.state_hash=? AND o.browser_hash=? AND o.expires>? AND s.expires>?`).get(hash(state), hash(browser), Date.now(), Date.now());
    if (!result) throw new Fault(400, 'OAUTH_STATE', 'The Google authorization expired or belongs to another browser.');
    store.db.prepare('DELETE FROM oauth_states WHERE state_hash=?').run(hash(state));
    return result;
  });
  const lane = laneSchema.parse(row.lane);
  configRequired(runtime);
  if (lane === 'write' && !runtime.writes) throw new Fault(409, 'YOUTUBE_WRITES_DISABLED', 'The publishing integration is disabled.');
  const result = await exchange(runtime, { grant_type: 'authorization_code', code, code_verifier: String(row.verifier), redirect_uri: redirectUri(runtime) });
  const scopes = result.scope?.split(' ') ?? [];
  if (!consent(lane, scopes) || !result.refresh_token) throw new Fault(409, 'OAUTH_SCOPE', 'Google did not grant the required authorization scopes.');
  const id = randomUUID();
  const tokens: Token = { access: result.access_token, refresh: result.refresh_token, expires: Date.now() + result.expires_in * 1000, scopes };
  const box = seal(runtime, lane + ':' + id, tokens);
  store.transaction(() => {
    const session = store.db.prepare('SELECT token_hash FROM sessions WHERE token_hash=? AND expires>?').get(String(row.owner_session), Date.now());
    if (!session) throw new Fault(409, 'OAUTH_STATE', 'The Studio session expired while Google authorization was running.');
    store.db.prepare(`INSERT INTO youtube_connections VALUES (?,?,?,NULL,?) ON CONFLICT(lane)
      DO UPDATE SET token_box=excluded.token_box,connection_id=excluded.connection_id,channel_id=NULL,updated_at=excluded.updated_at`)
      .run(lane, box, id, now());
    store.event(null, null, 'youtube.connected', `Google OAuth connected with ${lane} permissions. Channel confirmation pending.`);
  });
  return lane;
}

async function access(store: Store, lane: Lane, runtime: Runtime, expected?: string) {
  const row = connection(store, lane);
  if (!row || expected && row.connection_id !== expected) throw new Fault(409, 'YOUTUBE_DISCONNECTED', 'Connect the required YouTube account again.');
  let tok = credentials(runtime, row);
  if (!consent(lane, tok.scopes)) throw new Fault(409, 'OAUTH_SCOPE', 'The connection does not have the required scopes.');
  if (tok.expires <= Date.now() + 60000) {
    const refreshed = await exchange(runtime, { grant_type: 'refresh_token', refresh_token: tok.refresh });
    const scopes = refreshed.scope?.split(' ') ?? tok.scopes;
    if (!consent(lane, scopes)) throw new Fault(409, 'OAUTH_SCOPE', 'The refreshed account has insufficient scopes.');
    tok = { access: refreshed.access_token, refresh: refreshed.refresh_token ?? tok.refresh, scopes, expires: Date.now() + refreshed.expires_in * 1000 };
    const saved = store.db.prepare('UPDATE youtube_connections SET token_box=?,updated_at=? WHERE lane=? AND connection_id=?')
      .run(seal(runtime, lane + ':' + row.connection_id, tok), now(), lane, row.connection_id);
    if (!saved.changes) throw new Fault(409, 'YOUTUBE_DISCONNECTED', 'The connection changed while refreshing authorization.');
  }
  return { token: tok.access, row };
}

export async function disconnect(store: Store, lane: Lane, runtime = youtubeRuntime()) {
  const row = connection(store, lane);
  if (!row) return { disconnected: true, revoked: false };
  const tok = credentials(runtime, row);
  store.transaction(() => {
    store.db.prepare('DELETE FROM youtube_connections WHERE lane=? AND connection_id=?').run(lane, row.connection_id);
    store.event(null, null, 'youtube.disconnected', `The ${lane} connection was removed locally.`);
  });
  const revoked = await google(runtime, 'https://oauth2.googleapis.com/revoke', { method: 'POST',
    body: new URLSearchParams({ token: tok.refresh }) }).then((response) => response.ok).catch(() => false);
  return { disconnected: true, revoked };
}

function headers(token: string, extra?: Record<string,string>) {
  return { Authorization: 'Bearer ' + token, ...extra };
}
function dataUrl(route: string, params: Record<string,string> = {}) {
  const url = new URL('https://www.googleapis.com/youtube/v3/' + route);
  url.search = new URLSearchParams(params).toString();
  return url;
}
const channelResult = z.object({ items: z.array(z.object({ id: channelSchema, snippet: z.object({ title: z.string() }),
  contentDetails: z.object({ relatedPlaylists: z.object({ uploads: z.string() }) }) })).default([]) });
async function owned(runtime: Runtime, token: string) {
  const response = await google(runtime, dataUrl('channels', { part: 'id,snippet,contentDetails', mine: 'true', maxResults: '50' }), { headers: headers(token) });
  return channelResult.parse(await checked(response, 'YouTube channels')).items;
}

export async function youtubeChannels(store: Store, lane: Lane, runtime = youtubeRuntime()) {
  const { token } = await access(store, lane, runtime);
  return (await owned(runtime, token)).map((entry) => ({ id: entry.id, title: entry.snippet.title }));
}

export async function confirmChannel(store: Store, lane: Lane, id: string, runtime = youtubeRuntime()) {
  const { token, row } = await access(store, lane, runtime);
  const found = (await owned(runtime, token)).find((item) => item.id === id);
  if (!found) throw new Fault(422, 'YOUTUBE_CHANNEL_MISMATCH', 'This channel is not listed for the connected account.');
  const saved = store.db.prepare('UPDATE youtube_connections SET channel_id=?,updated_at=? WHERE lane=? AND connection_id=?')
    .run(id, now(), lane, row.connection_id);
  if (!saved.changes) throw new Fault(409, 'YOUTUBE_DISCONNECTED', 'The connection changed while confirming the channel.');
  store.event(null, null, 'youtube.channel_confirmed', `The ${lane} channel ID was confirmed by the owner.`);
  return { id, title: found.snippet.title };
}
async function verified(store: Store, lane: Lane, runtime: Runtime, channelId?: string, connectionId?: string) {
  const { token, row } = await access(store, lane, runtime, connectionId);
  const selected = row.channel_id;
  if (!selected || channelId && selected !== channelId) throw new Fault(409, 'YOUTUBE_CHANNEL_REQUIRED', 'Confirm the exact connected channel before continuing.');
  const channel = (await owned(runtime, token)).find((item) => item.id === selected);
  const current = connection(store, lane);
  if (!channel || current?.connection_id !== row.connection_id || current.channel_id !== selected) {
    throw new Fault(409, 'YOUTUBE_CHANNEL_MISMATCH', 'The OAuth account no longer confirms this channel.');
  }
  return { token, channel };
}

const videoResult = z.object({ items: z.array(z.object({ id: videoSchema, snippet: z.object({
  channelId: channelSchema, title: z.string(), publishedAt: z.string().optional(),
}), status: z.object({ privacyStatus: z.string().optional(), uploadStatus: z.string().optional(), license: z.string().optional(),
  embeddable: z.boolean().optional(), publicStatsViewable: z.boolean().optional() }).optional() })).default([]) });

export async function inventory(store: Store, cursor: string | undefined, runtime = youtubeRuntime()) {
  const { token, channel } = await verified(store, 'read', runtime);
  const playlist = await google(runtime, dataUrl('playlistItems', { part: 'contentDetails', playlistId: channel.contentDetails.relatedPlaylists.uploads,
    maxResults: '25', ...(cursor ? { pageToken: cursorSchema.parse(cursor) } : {}) }), { headers: headers(token) });
  const page = z.object({ nextPageToken: cursorSchema.optional(), items: z.array(z.object({ contentDetails: z.object({ videoId: videoSchema }) })).default([]) })
    .parse(await checked(playlist, 'Owned video inventory'));
  const ids = [...new Set(page.items.map((item) => item.contentDetails.videoId))];
  const batch = ids.length ? await google(runtime, dataUrl('videos', { part: 'snippet,status', id: ids.join(',') }), { headers: headers(token) }) : null;
  const videos = batch ? videoResult.parse(await checked(batch, 'Owned video details')).items.filter((video) => video.snippet.channelId === channel.id) : [];
  const worksheet = store.legacy();
  return { channel: { id: channel.id, title: channel.snippet.title }, retrievedAt: now(), nextPage: page.nextPageToken ?? null,
    items: videos.map((video) => ({ id: video.id, title: video.snippet.title, visibility: video.status?.privacyStatus ?? null,
      uploadStatus: video.status?.uploadStatus ?? null, worksheetId: worksheet.find((row) => row.videoId === video.id)?.id ?? null })) };
}

export const reportsInput = z.object({ start: z.iso.date(), end: z.iso.date(), video: videoSchema.optional(), retention: z.boolean().default(false) }).strict();
export async function analytics(store: Store, input: z.infer<typeof reportsInput>, runtime = youtubeRuntime()) {
  if (input.start > input.end || input.end > now().slice(0, 10) || Date.parse(input.end) - Date.parse(input.start) > 366 * 86400000
    || input.retention && !input.video) throw new Fault(422, 'ANALYTICS_WINDOW', 'Choose a valid historical date window and video for retention.');
  const { token, channel } = await verified(store, 'read', runtime);
  if (input.video) await verifyVideo(runtime, token, channel.id, input.video);
  const url = new URL('https://youtubeanalytics.googleapis.com/v2/reports');
  url.search = new URLSearchParams({ ids: `channel==${channel.id}`, startDate: input.start, endDate: input.end, maxResults: '200',
    metrics: input.retention ? 'audienceWatchRatio' : 'views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,likes,comments,shares,subscribersGained,subscribersLost',
    ...(input.retention ? { dimensions: 'elapsedVideoTimeRatio' } : {}),
    ...(input.video ? { filters: 'video==' + input.video } : {}) }).toString();
  const response = await google(runtime, url, { headers: headers(token) });
  const report = z.object({ columnHeaders: z.array(z.object({ name: z.string(), columnType: z.string(), dataType: z.string() })).default([]),
    rows: z.array(z.array(z.union([z.number(),z.string(),z.null()]))).default([]) }).parse(await checked(response, 'YouTube Analytics report'));
  return { domain: 'YouTube Analytics API', channelId: channel.id, query: input, retrievedAt: now(), ...report };
}

async function verifyVideo(runtime: Runtime, token: string, channel: string, video: string) {
  const response = await google(runtime, dataUrl('videos', { part: 'snippet,status', id: video }), { headers: headers(token) });
  const record = videoResult.parse(await checked(response, 'YouTube video verification')).items.find((item) => item.id === video && item.snippet.channelId === channel);
  if (!record) throw new Fault(422, 'YOUTUBE_VIDEO_MISMATCH', 'The exact video ID could not be verified for this channel.');
  return record;
}

export const publishInput = z.object({
  jobId: uuid, channelId: channelSchema, action: z.enum(['upload','release','thumbnail','captions']),
  visibility: z.enum(['private','unlisted','public']).default('private'), schedule: z.iso.datetime({ offset: true }).optional(),
  thumbnail: z.number().int().min(1).max(3).default(1),
}).strict();
const approveInput = publishInput.extend({ checksum: z.string().regex(/^[0-9a-f]{64}$/), authorize: z.literal(true) });
export const publishApproval = approveInput;
type PublishingInput = z.infer<typeof publishInput>;
type Payload = { approval: PublishingInput; movieChecksum: string; finalReview: string; videoId: string | null;
  status: { privacyStatus: string; selfDeclaredMadeForKids: boolean; containsSyntheticMedia: boolean; publishAt?: string };
  snippet: { title: string; description: string; categoryId: string; defaultAudioLanguage: string };
  paidProductPlacementDetails: { hasPaidProductPlacement: boolean };
  signedAsset: { name: string; checksum: string; bytes: number }; };
type Publishing = {
  id: string; project_id: string; film_id: string; action: PublishingInput['action']; connection_id: string; channel_id: string;
  checksum: string; payload: string; state: 'queued' | 'running' | 'uploading' | 'reconcile' | 'succeeded' | 'failed' | 'cancelled';
  state_at: number; next_check: number; session_box: string | null; remote_id: string | null; result: string | null; error: string | null; created_at: string;
};
const viewPublishing = ({ session_box: _box, connection_id: _conn, payload, result, ...row }: Publishing) =>
  ({ ...row, payload: JSON.parse(payload) as Payload, result: result ? JSON.parse(result) as unknown : null });

export function publishPlan(store: Store, projectId: string, input: PublishingInput, runtime = youtubeRuntime()) {
  if (!runtime.writes || !configured(runtime)) throw new Fault(409, 'YOUTUBE_WRITES_DISABLED', 'Enable and configure the write integration before requesting approval.');
  const connected = connection(store, 'write');
  if (!connected || connected.channel_id !== input.channelId) throw new Fault(409, 'YOUTUBE_CHANNEL_REQUIRED', 'Confirm the exact YouTube publishing channel.');
  const candidate = approvedFilm(store, projectId, input.jobId);
  const { metadata, brief } = candidate.project.snapshot;
  const recorded = store.db.prepare(`SELECT * FROM publishing_jobs WHERE project_id=? AND film_id=? AND channel_id=? AND action='upload'
    AND state='succeeded' ORDER BY rowid DESC LIMIT 1`).get(projectId, input.jobId, input.channelId) as Publishing | undefined;
  if (input.action !== 'upload' && !recorded?.remote_id) throw new Fault(409, 'PRIVATE_UPLOAD_REQUIRED', 'Verify a private upload for this exact cut before approving a follow-up action.');
  if (input.action === 'upload' && (input.visibility !== 'private' || input.schedule)) throw new Fault(422, 'PRIVATE_UPLOAD_REQUIRED', 'The first upload must be explicitly private.');
  if (input.schedule && (input.action !== 'release' || input.visibility !== 'private' || Date.parse(input.schedule) <= Date.now() + 600000)) {
    throw new Fault(422, 'YOUTUBE_SCHEDULE', 'Choose a future release at least ten minutes away and keep the upload private until that time.');
  }
  if (input.action === 'release' && input.visibility === 'private' && !input.schedule) throw new Fault(422, 'YOUTUBE_VISIBILITY', 'Choose a release visibility or future schedule.');
  const signedName = input.action === 'thumbnail' ? `thumbnail-${input.thumbnail}.jpg` : input.action === 'captions' ? 'captions.srt' : 'preview.mp4';
  const asset = candidate.render.items[signedName];
  if (!asset || !candidate.render.items['preview.mp4']) throw new Fault(422, 'PUBLISHING_ASSET', 'The exact approved publishing artifact is unavailable.');
  const payload: Payload = { approval: input, finalReview: candidate.checksum, movieChecksum: candidate.render.items['preview.mp4'].checksum, videoId: recorded?.remote_id ?? null,
    status: { privacyStatus: input.action === 'release' ? input.visibility : 'private', selfDeclaredMadeForKids: metadata.madeForKids!,
      containsSyntheticMedia: metadata.synthetic!, ...(input.schedule ? { publishAt: new Date(input.schedule).toISOString() } : {}) },
    snippet: { title: metadata.title, description: metadata.description, categoryId: '1',
      defaultAudioLanguage: brief.language === 'English' ? 'en' : 'hi' },
    paidProductPlacementDetails: { hasPaidProductPlacement: metadata.paidPromotion! },
    signedAsset: { name: signedName, ...asset } };
  return { checksum: digest([projectId, connected.connection_id, payload]), payload, connectionId: connected.connection_id };
}

export function queuePublishing(store: Store, projectId: string, input: z.infer<typeof publishApproval>, runtime = youtubeRuntime()) {
  return store.transaction(() => {
    const { checksum, authorize: _authorize, ...approval } = input;
    const plan = publishPlan(store, projectId, approval, runtime);
    if (plan.checksum !== checksum) throw new Fault(409, 'PUBLISHING_CHECKSUM', 'The exact publishing plan changed. Review it again.');
    const repeat = store.db.prepare('SELECT * FROM publishing_jobs WHERE checksum=?').get(checksum) as Publishing | undefined;
    if (repeat) return viewPublishing(repeat);
    if (input.action === 'upload') {
      const prior = store.db.prepare(`SELECT id FROM publishing_jobs WHERE project_id=? AND film_id=? AND channel_id=? AND action='upload'
        AND state NOT IN ('failed','cancelled')`).get(projectId, input.jobId, input.channelId);
      if (prior) throw new Fault(409, 'UPLOAD_ALREADY_TRACKED', 'An upload for this exact film and channel already exists. Reconcile its status before any replacement.');
    }
    const id = randomUUID();
    store.db.prepare(`INSERT INTO publishing_jobs (id,project_id,film_id,action,connection_id,channel_id,checksum,payload,state,state_at,next_check,created_at)
      VALUES (?,?,?,?,?,?,?,?,'queued',?,?,?)`).run(id, projectId, input.jobId, input.action, plan.connectionId, input.channelId, checksum, JSON.stringify(plan.payload), Date.now(), Date.now(), now());
    store.event(projectId, input.jobId, 'youtube.approved', `Owner approved the exact YouTube ${input.action} action.`);
    return viewPublishing(store.db.prepare('SELECT * FROM publishing_jobs WHERE id=?').get(id) as Publishing);
  });
}
export function publishingJobs(store: Store, projectId: string) {
  store.project(projectId);
  return (store.db.prepare('SELECT * FROM publishing_jobs WHERE project_id=? ORDER BY rowid DESC LIMIT 50').all(projectId) as Publishing[]).map(viewPublishing);
}
export function cancelPublishing(store: Store, projectId: string, id: string) {
  const changed = store.db.prepare(`UPDATE publishing_jobs SET state='cancelled',state_at=? WHERE id=? AND project_id=? AND state='queued'`)
    .run(Date.now(), id, projectId);
  if (!changed.changes) throw new Fault(409, 'PUBLISHING_CANCEL', 'Only publishing jobs that have not contacted YouTube can be cancelled.');
  return { cancelled: true };
}

function claimPublish(store: Store) {
  return store.transaction(() => {
    store.db.prepare(`UPDATE publishing_jobs SET state=CASE WHEN session_box IS NOT NULL THEN 'uploading' ELSE 'reconcile' END,
      error='The previous worker stopped. Reconcile any uncertain platform action.' WHERE state='running' AND state_at<?`).run(Date.now() - 120000);
    const row = store.db.prepare(`SELECT * FROM publishing_jobs WHERE state IN ('queued','uploading') AND next_check<=? ORDER BY next_check,rowid LIMIT 1`)
      .get(Date.now()) as Publishing | undefined;
    if (!row) return null;
    const stamp = Date.now();
    store.db.prepare("UPDATE publishing_jobs SET state='running',state_at=? WHERE id=?").run(stamp, row.id);
    return { ...row, state: 'running', state_at: stamp } as Publishing;
  });
}
function transition(store: Store, job: Publishing, state: Publishing['state'], extra: { session?: string; video?: string; result?: unknown; error?: string; delay?: number } = {}) {
  store.transaction(() => {
    const changed = store.db.prepare(`UPDATE publishing_jobs SET state=?,state_at=?,next_check=?,session_box=coalesce(?,session_box),remote_id=coalesce(?,remote_id),
      result=?,error=? WHERE id=? AND state='running' AND state_at=?`)
      .run(state, Date.now(), Date.now() + (extra.delay ?? 0), extra.session ?? null, extra.video ?? null, extra.result ? JSON.stringify(extra.result) : null,
        extra.error ?? null, job.id, job.state_at);
    if (changed.changes && state !== 'uploading') store.event(job.project_id, job.film_id, `youtube.${state}`, extra.error ?? `YouTube confirmed the approved ${job.action} action.`);
  });
}

function resumableUrl(value: string | null) {
  const url = new URL(value ?? '');
  if (!['https://www.googleapis.com','https://youtube.googleapis.com'].includes(url.origin) || url.pathname !== '/upload/youtube/v3/videos'
    || url.username || url.password || !url.searchParams.get('upload_id')) throw new Fault(502, 'UPLOAD_SESSION', 'YouTube did not return a recognizable resumable upload session.');
  return url;
}
const resumed = (response: Response, size: number) => {
  const value = response.headers.get('range');
  if (!value) return 0;
  const match = /^bytes=0-(\d+)$/.exec(value);
  if (!match) throw new Fault(502, 'UPLOAD_RANGE', 'YouTube returned an invalid resumable upload offset.');
  const offset = Number(match[1]) + 1;
  if (!Number.isSafeInteger(offset) || offset > size) throw new Fault(502, 'UPLOAD_RANGE', 'YouTube returned an out-of-range upload offset.');
  return offset;
};

async function finishUpload(store: Store, runtime: Runtime, token: string, job: Publishing, response: Response) {
  const entry = z.object({ id: videoSchema, status: z.object({ privacyStatus: z.string(), containsSyntheticMedia: z.boolean().optional() }).optional(),
    paidProductPlacementDetails: z.object({ hasPaidProductPlacement: z.boolean().optional() }).optional() })
    .parse(await checked(response, 'YouTube private upload'));
  const remote = await verifyVideo(runtime, token, job.channel_id, entry.id);
  if (remote.status?.privacyStatus !== 'private') throw new Fault(502, 'UPLOAD_VISIBILITY', 'Confirm the uploaded video visibility in YouTube Studio.');
  transition(store, job, 'succeeded', { video: entry.id, result: {
    visibility: 'private', processing: remote.status?.uploadStatus ?? null, syntheticEcho: entry.status?.containsSyntheticMedia ?? null, paidPromotionEcho: entry.paidProductPlacementDetails?.hasPaidProductPlacement ?? null,
    url: `https://www.youtube.com/watch?v=${entry.id}` } });
}

export async function workPublishing(store: Store, runtime = youtubeRuntime()) {
  const job = claimPublish(store);
  if (!job) return false;
  let writeStarted = !!job.session_box;
  try {
    const payload = JSON.parse(job.payload) as Payload;
    const current = publishPlan(store, job.project_id, payload.approval, runtime);
    if (job.checksum !== current.checksum || job.connection_id !== current.connectionId) throw new Fault(409, 'PUBLISHING_CHECKSUM', 'The approved film, metadata or channel changed.');
    const { token } = await verified(store, 'write', runtime, job.channel_id, job.connection_id);
    const film = store.job(job.film_id);
    const path = join(store.dir, 'media', film.id, String(film.attempt), payload.signedAsset.name);
    if (!job.session_box) await verifyAssetBytes(path, payload.signedAsset.bytes, payload.signedAsset.checksum);
    if (job.action === 'upload') {
      const size = payload.signedAsset.bytes;
      if (!job.session_box) {
        const url = new URL('https://youtube.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status,paidProductPlacementDetails&notifySubscribers=false');
        writeStarted = true;
        const response = await google(runtime, url, { method: 'POST', headers: headers(token, { 'Content-Type': 'application/json',
          'X-Upload-Content-Length': String(size), 'X-Upload-Content-Type': 'video/mp4' }),
          body: JSON.stringify({ snippet: payload.snippet, status: payload.status, paidProductPlacementDetails: payload.paidProductPlacementDetails }) });
        if (!response.ok) { await checked(response, 'YouTube upload initialization'); }
        const session = resumableUrl(response.headers.get('location'));
        transition(store, job, 'uploading', { session: seal(runtime, job.id, session.href) });
      } else {
        if (Date.now() - Date.parse(job.created_at) > 12 * 3600000) throw new Fault(409, 'UPLOAD_DEADLINE', 'Reconcile the upload session in Studio before a replacement upload.');
        const session = resumableUrl(openBox<string>(runtime, job.id, job.session_box));
        const probe = await google(runtime, session, { method: 'PUT', headers: headers(token, { 'Content-Range': `bytes */${size}`, 'Content-Length': '0' }) });
        if (probe.status === 200 || probe.status === 201) {
          await finishUpload(store, runtime, token, job, probe);
          return true;
        }
        if ([408,429,500,502,503,504].includes(probe.status)) {
          transition(store, job, 'uploading', { error: 'YouTube is temporarily unavailable. Retrying the existing upload session.', delay: 25000 });
          return true;
        }
        if (probe.status !== 308) { await checked(probe, 'YouTube upload session'); throw new Error('Unexpected replay status'); }
        const start = resumed(probe, size);
        if (start >= size) throw new Error('No final YouTube video identity');
        const count = Math.min(4 * 1024 * 1024, size - start);
        const file = await open(path, 'r');
        const bytes = Buffer.allocUnsafe(count);
        try {
          const chunk = await file.read(bytes, 0, count, start);
          if (chunk.bytesRead !== count) throw new Error('Upload source changed');
        } finally { await file.close(); }
        const response = await google(runtime, session, { method: 'PUT', headers: headers(token, { 'Content-Range': `bytes ${start}-${start + count - 1}/${size}`,
          'Content-Length': String(count), 'Content-Type': 'video/mp4' }), body: new Uint8Array(bytes) });
        if (response.status === 308) { resumed(response, size); transition(store, job, 'uploading'); }
        else if ([408,429,500,502,503,504].includes(response.status)) {
          transition(store, job, 'uploading', { error: 'The upload chunk outcome is unknown. Rechecking the existing session offset.', delay: 25000 });
        } else await finishUpload(store, runtime, token, job, response);
      }
    } else {
      const video = payload.videoId!;
      const currentVideo = await verifyVideo(runtime, token, job.channel_id, video);
      const state = currentVideo.status;
      if (!state || state.privacyStatus !== 'private') throw new Fault(409, 'VIDEO_NOT_PRIVATE', 'Approve follow-up actions while the verified video remains private.');
      if (job.action === 'release') {
        if (state.uploadStatus !== 'processed') throw new Fault(409, 'YOUTUBE_PROCESSING', 'Wait for YouTube to finish processing the private upload.');
        const verifiedStatus = { ...(state.license ? { license: state.license } : {}),
          ...(state.embeddable !== undefined ? { embeddable: state.embeddable } : {}),
          ...(state.publicStatsViewable !== undefined ? { publicStatsViewable: state.publicStatsViewable } : {}), ...payload.status };
        writeStarted = true;
        const response = await google(runtime, dataUrl('videos', { part: 'status' }), { method: 'PUT',
          headers: headers(token, { 'Content-Type': 'application/json' }), body: JSON.stringify({ id: video, status: verifiedStatus }) });
        const receipt = z.object({ id: videoSchema, status: z.object({ privacyStatus: z.string(), publishAt: z.string().optional(),
          containsSyntheticMedia: z.boolean().optional() }) }).parse(await checked(response, 'YouTube release'));
        if (receipt.id !== video || receipt.status.privacyStatus !== payload.status.privacyStatus ||
          (payload.status.publishAt && Date.parse(receipt.status.publishAt ?? '') !== Date.parse(payload.status.publishAt))) throw new Error('Release echo differs from approval');
        transition(store, job, 'succeeded', { video, result: receipt.status });
      } else if (job.action === 'thumbnail') {
        if (state.uploadStatus !== 'processed') throw new Fault(409, 'YOUTUBE_PROCESSING', 'Wait for YouTube to finish processing before applying the thumbnail.');
        writeStarted = true;
        const response = await google(runtime, `https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${video}&uploadType=media`,
          { method: 'POST', headers: headers(token, { 'Content-Type': 'image/jpeg' }), body: new Uint8Array(await readFile(path)) });
        await checked(response, 'YouTube thumbnail');
        transition(store, job, 'succeeded', { video, result: { thumbnail: payload.approval.thumbnail } });
      } else {
        const boundary = 'kathaverse-' + randomBytes(12).toString('hex');
        const meta = JSON.stringify({ snippet: { videoId: video, language: 'en', name: 'English', isDraft: false } });
        const bytes = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`),
          await readFile(path), Buffer.from(`\r\n--${boundary}--\r\n`)]);
        writeStarted = true;
        const response = await google(runtime, 'https://www.googleapis.com/upload/youtube/v3/captions?uploadType=multipart&part=snippet',
          { method: 'POST', headers: headers(token, { 'Content-Type': `multipart/related; boundary=${boundary}` }), body: new Uint8Array(bytes) });
        const receipt = z.object({ id: z.string(), snippet: z.object({ videoId: videoSchema }) }).parse(await checked(response, 'YouTube captions'));
        if (receipt.snippet.videoId !== video) throw new Error('Caption receipt differs from approval');
        transition(store, job, 'succeeded', { video, result: { captionId: receipt.id } });
      }
    }
  } catch (error) {
    const transientTransport = error instanceof TypeError || error instanceof DOMException && ['TimeoutError','AbortError'].includes(error.name);
    if (job.session_box && transientTransport && Date.now() - Date.parse(job.created_at) < 12 * 3600000) {
      transition(store, job, 'uploading', { error: 'The upload connection was interrupted. The worker will recheck the same session.', delay: 25000 });
    } else transition(store, job, writeStarted ? 'reconcile' : 'failed', {
      error: error instanceof Fault ? error.message : 'Verify the platform status in Studio before retrying an uncertain action.',
    });
  }
  return true;
}
