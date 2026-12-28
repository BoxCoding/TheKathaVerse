import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { z } from 'zod';
import { uuid } from './contracts.ts';
import type { Snapshot } from './contracts.ts';
import { mediaTool } from './media.ts';
import { digest, Fault, jobView, now, renderHash, scopeHashes } from './store.ts';
import type { Store } from './store.ts';

const run = promisify(execFile);
const text = (max: number) => z.string().trim().min(1).max(max);
const checksum = z.string().regex(/^[0-9a-f]{64}$/);
export const assetKinds = z.enum(['take', 'dialogue', 'reference', 'ambience', 'foley', 'music']);
export type AssetKind = z.infer<typeof assetKinds>;
export const intake = z.object({
  kind: assetKinds, target: z.string().max(40), name: text(160),
  license: text(600), rightsEvidence: text(1500), commercialPermission: z.literal(true),
}).strict();
export type Intake = z.infer<typeof intake>;
type Source = { origin: 'owner-upload' | 'provider'; model?: string; operation?: string };
type Provenance = Source & Pick<Intake, 'license' | 'rightsEvidence' | 'commercialPermission'>;
export type Asset = {
  id: string; project_id: string; kind: AssetKind; target: string; dependency_hash: string; checksum: string;
  filename: string; mime: string; size: number; duration_ms: number; width: number | null; height: number | null;
  provenance: Provenance; created_at: string;
};
type AssetRow = Omit<Asset, 'provenance'> & { provenance: string };
export type AssemblySpec = { takes: Record<string, Asset>; dialogue: Record<string, Asset>; references: Asset[]; beds: Asset[] };
export const selectAsset = z.object({ assetId: uuid }).strict();
export const defectInput = z.object({
  target: z.string().max(40), assetId: uuid.nullable(), kind: z.enum(['identity','continuity','lip-sync','audio','captions','originality','rights','technical']),
  severity: z.enum(['minor','major','blocker']), evidence: text(1300), remediation: text(900),
}).strict();
export const defectClose = z.object({ resolution: text(900) }).strict();
export type Defect = z.infer<typeof defectInput> & { id: string; openedAt: string; closedAt: string | null; resolution: string | null };
export const reviewInput = z.object({
  jobId: uuid, checksum, originality: z.literal(true), rights: z.literal(true), imageContinuity: z.literal(true),
  performance: z.literal(true), timing: z.literal(true), audioCaptions: z.literal(true), policyReviewed: z.literal(true),
  evidence: text(2000),
}).strict();
export type ReviewInput = z.infer<typeof reviewInput>;

export function assetContext(snapshot: Snapshot, kind: AssetKind, target: string) {
  if (kind === 'reference') {
    const member = /^cast-([01])$/.exec(target);
    if (member) return digest(['cast-reference', snapshot.cast[Number(member[1])]]);
  }
  if (kind === 'take' || kind === 'reference' || kind === 'dialogue') {
    const shot = snapshot.shots.find(({ id }) => id === target);
    if (!shot || (kind === 'dialogue' && !shot.line)) throw new Fault(422, 'ASSET_TARGET', 'Select a valid shot or dialogue window.');
    if (kind === 'dialogue') return digest([shot.id, shot.line!.speaker, shot.line!.spoken, snapshot.cast, snapshot.brief.language]);
    const framing = [shot.id, shot.action, shot.location, shot.camera, shot.lighting, shot.performance ?? null, snapshot.cast, snapshot.brief.format];
    return digest(kind === 'reference' ? ['shot-reference', ...framing] : framing);
  }
  if (target !== 'film') throw new Fault(422, 'ASSET_TARGET', 'Bed tracks must target the film.');
  return digest([kind, target]);
}

export function assetPath(store: Store, id: string) {
  return join(store.dir, 'production-assets', uuid.parse(id));
}
const caps = { take: 160_000_000, dialogue: 30_000_000, reference: 10_000_000, ambience: 90_000_000, foley: 90_000_000, music: 90_000_000 };

function mediaSignature(head: Buffer, kind: AssetKind): string {
  if (kind === 'reference') {
    if (head.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'image/png';
    if (head.subarray(0, 3).equals(Buffer.from([255,216,255]))) return 'image/jpeg';
  } else if (kind === 'take') {
    if (head.toString('ascii', 4, 8) === 'ftyp') return 'video/mp4';
  } else {
    if (head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'WAVE') return 'audio/wav';
    if (head.toString('ascii', 0, 3) === 'ID3' || head.length >= 2 && head[0] === 255 && (head[1] & 224) === 224) return 'audio/mpeg';
  }
  throw new Fault(422, 'ASSET_FORMAT', 'Import an MP4 take, WAV/MP3 audio, or PNG/JPEG reference.');
}

async function inspect(filename: string, kind: AssetKind, mime: string) {
  try {
    const format = mime === 'video/mp4' ? 'mov' : mime === 'audio/wav' ? 'wav' : mime === 'audio/mpeg' ? 'mp3'
      : mime === 'image/png' ? 'png_pipe' : 'jpeg_pipe';
    const { stdout } = await run(mediaTool('ffprobe'), ['-v', 'error', '-protocol_whitelist', 'file', '-f', format,
      '-show_entries', 'stream=codec_type,codec_name,width,height:format=duration', '-of', 'json', filename],
    { timeout: 12000, maxBuffer: 16000 });
    const data = JSON.parse(stdout) as { streams?: Array<{ codec_type: string; codec_name: string; width?: number; height?: number }>; format?: { duration?: string } };
    const video = data.streams?.find((s) => s.codec_type === 'video');
    const audio = data.streams?.find((s) => s.codec_type === 'audio');
    const duration = Math.round(Number(data.format?.duration) * 1000);
    const validVideo = video && video.width && video.height && video.width <= 4096 && video.height <= 4096;
    const validDuration = Number.isSafeInteger(duration) && duration >= 100 && duration <= 1_800_000;
    if (kind === 'reference' && validVideo && ['mjpeg', 'png'].includes(video.codec_name)) {
      return { duration: 0, width: video.width!, height: video.height! };
    }
    if (kind === 'take' && validVideo && validDuration && ['h264', 'hevc', 'av1', 'vp9', 'mpeg4'].includes(video.codec_name)) {
      return { duration, width: video.width!, height: video.height! };
    }
    if (kind !== 'take' && kind !== 'reference' && audio && validDuration && /^(mp3|pcm_[a-z0-9]+)$/.test(audio.codec_name)) {
      return { duration, width: null, height: null };
    }
  } catch { /* Expose a stable validation error rather than FFprobe output. */ }
  throw new Fault(422, 'ASSET_PROBE', 'FFprobe could not validate the media stream or dimensions.');
}

export async function importAsset(store: Store, projectId: string, meta: Intake, source: Readable, origin: Source, dependency?: string) {
  const project = store.project(projectId);
  const context = dependency ?? assetContext(project.snapshot, meta.kind, meta.target);
  const id = randomUUID();
  const path = assetPath(store, id);
  await mkdir(join(store.dir, 'production-assets'), { recursive: true, mode: 0o700 });
  const hasher = createHash('sha256');
  let bytes = 0;
  let head = Buffer.alloc(0);
  const meter = new Transform({ transform(chunk: Buffer, _, next) {
    bytes += chunk.byteLength;
    if (bytes > caps[meta.kind]) return next(new Fault(413, 'ASSET_LIMIT', 'The file exceeds the upload limit for this asset type.'));
    if (head.length < 16) head = Buffer.concat([head, chunk.subarray(0, 16 - head.length)]);
    hasher.update(chunk);
    next(null, chunk);
  } });
  let created = false;
  try {
    await pipeline(source, meter, createWriteStream(path, { flags: 'wx', mode: 0o600 }));
    const mime = mediaSignature(head, meta.kind);
    const probe = await inspect(path, meta.kind, mime);
    const sum = hasher.digest('hex');
    const existing = store.transaction(() => {
      const row = store.db.prepare('SELECT * FROM production_assets WHERE project_id=? AND kind=? AND target=? AND dependency_hash=? AND checksum=?')
        .get(projectId, meta.kind, meta.target, context, sum) as AssetRow | undefined;
      const provenance: Provenance = { ...origin, license: meta.license, rightsEvidence: meta.rightsEvidence, commercialPermission: meta.commercialPermission };
      if (row) {
        if (row.provenance !== JSON.stringify(provenance)) throw new Fault(409, 'ASSET_PROVENANCE', 'An immutable copy of this asset already has a different provenance record.');
        return rowToAsset(row);
      }
      store.db.prepare('INSERT INTO production_assets VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(id, projectId, meta.kind, meta.target, context, sum, meta.name, mime, bytes, probe.duration, probe.width, probe.height, JSON.stringify(provenance), now());
      store.event(projectId, null, 'media.imported', `${meta.kind} validated and recorded.`);
      return null;
    });
    if (existing) return existing;
    created = true;
    return getAsset(store, projectId, id);
  } finally {
    if (!created) await unlink(path).catch(() => {});
  }
}
const rowToAsset = ({ provenance, ...row }: AssetRow): Asset => ({ ...row, provenance: JSON.parse(provenance) as Provenance });
export function getAsset(store: Store, projectId: string, id: string) {
  const row = store.db.prepare('SELECT * FROM production_assets WHERE id=? AND project_id=?').get(id, projectId) as AssetRow | undefined;
  if (!row) throw new Fault(404, 'MEDIA_ASSET', 'Media asset is unavailable for this project.');
  return rowToAsset(row);
}

export function projectAssets(store: Store, projectId: string) {
  const rows = store.db.prepare('SELECT * FROM production_assets WHERE project_id=? ORDER BY rowid DESC LIMIT 250').all(projectId) as AssetRow[];
  const selected = store.db.prepare('SELECT asset_id FROM production_selections WHERE project_id=?').all(projectId);
  const ids = new Set(selected.map((row) => String(row.asset_id)));
  const snapshot = store.project(projectId).snapshot;
  return rows.map((row) => {
    let current = false;
    try { current = assetContext(snapshot, row.kind, row.target) === row.dependency_hash; } catch { /* The target was removed. */ }
    return { ...rowToAsset(row), selected: ids.has(row.id), current };
  });
}

export function chooseAsset(store: Store, projectId: string, id: string) {
  return store.transaction(() => {
    const asset = getAsset(store, projectId, id);
    if (assetContext(store.project(projectId).snapshot, asset.kind, asset.target) !== asset.dependency_hash) {
      throw new Fault(409, 'STALE_ASSET', 'This media was prepared for a previous creative version.');
    }
    store.db.prepare(`INSERT INTO production_selections VALUES (?,?,?,?,?) ON CONFLICT(project_id,kind,target)
      DO UPDATE SET asset_id=excluded.asset_id,selected_at=excluded.selected_at`).run(projectId, asset.kind, asset.target, id, now());
    store.event(projectId, null, 'media.selected', `An approved ${asset.kind} was selected for this cut.`);
    return asset;
  });
}

export function buildAssembly(store: Store, projectId: string, snapshot: Snapshot): AssemblySpec {
  const assets = projectAssets(store, projectId).filter((asset) => asset.selected && asset.current && asset.provenance.commercialPermission);
  const takes = Object.fromEntries(assets.filter((asset) => asset.kind === 'take').map((asset) => [asset.target, asset]));
  const dialogue = Object.fromEntries(assets.filter((asset) => asset.kind === 'dialogue').map((asset) => [asset.target, asset]));
  const problems: string[] = [];
  for (const shot of snapshot.shots) {
    const take = takes[shot.id];
    const voice = dialogue[shot.id];
    const ratio = take && take.width! / take.height!;
    const expected = snapshot.brief.format === 'vertical' ? 9 / 16 : 16 / 9;
    if (!take || take.duration_ms + 35 < shot.trimInMs + shot.durationMs) problems.push(`${shot.title} needs a selected take that covers the trim.`);
    else if (Math.abs(ratio / expected - 1) > 0.05) problems.push(`${shot.title} needs a take framed for the current aspect ratio.`);
    if (shot.line && (!voice || shot.line.offsetMs < shot.trimInMs
      || shot.line.offsetMs + (voice?.duration_ms ?? 0) > shot.trimInMs + shot.durationMs + 10)) {
      problems.push(`${shot.title} needs selected dialogue with measured duration that fits the cut.`);
    }
  }
  if (problems.length) throw new Fault(422, 'ASSEMBLY_MEDIA', problems.join(' '));
  const references = assets.filter((asset) => asset.kind === 'reference');
  const beds = assets.filter((asset) => ['ambience','foley','music'].includes(asset.kind));
  return { takes, dialogue, references, beds };
}

export const assemblyHash = (snapshot: Snapshot, plan: AssemblySpec) => digest(['production-cut-v1', renderHash(snapshot),
  Object.values({ ...plan.takes }).map(({ id, checksum }) => [id, checksum]).sort(), Object.values(plan.dialogue).map(({ id, checksum }) => [id, checksum]).sort(),
  [...plan.beds, ...plan.references].map(({ id, checksum }) => [id, checksum]).sort()]);

export function defects(store: Store, projectId: string) {
  return store.db.prepare('SELECT * FROM production_defects WHERE project_id=? ORDER BY rowid DESC').all(projectId)
    .map((row): Defect => ({ ...(JSON.parse(String(row.detail)) as z.infer<typeof defectInput>), id: String(row.id),
      openedAt: String(row.opened_at), closedAt: row.closed_at ? String(row.closed_at) : null, resolution: row.resolution ? String(row.resolution) : null }));
}

export function addDefect(store: Store, projectId: string, defect: z.infer<typeof defectInput>) {
  const snapshot = store.project(projectId).snapshot;
  if (defect.target !== 'film' && !snapshot.shots.some((s) => s.id === defect.target)) throw new Fault(422, 'DEFECT_TARGET', 'Choose an existing shot.');
  if (defect.assetId) {
    const asset = getAsset(store, projectId, defect.assetId);
    if (asset.target !== defect.target) throw new Fault(422, 'DEFECT_TARGET', 'The defect target must match the asset.');
  }
  const id = randomUUID();
  store.transaction(() => {
    store.db.prepare('INSERT INTO production_defects VALUES (?,?,?,?,?,?,NULL,NULL)').run(id, projectId, defect.target, defect.assetId, JSON.stringify(defect), now());
    store.event(projectId, null, 'quality.defect_opened', `A ${defect.severity} defect was opened.`);
  });
  return defects(store, projectId).find((item) => item.id === id)!;
}

export function closeDefect(store: Store, projectId: string, id: string, resolution: string) {
  store.transaction(() => {
    const out = store.db.prepare('UPDATE production_defects SET closed_at=?,resolution=? WHERE id=? AND project_id=? AND closed_at IS NULL').run(now(), resolution, id, projectId);
    if (!out.changes) throw new Fault(404, 'DEFECT_NOT_OPEN', 'That open issue was not found.');
    store.event(projectId, null, 'quality.defect_resolved', 'A defect disposition was recorded.');
  });
  return defects(store, projectId).find((item) => item.id === id)!;
}

export function filmCandidate(store: Store, projectId: string, jobId: string) {
  const job = store.job(jobId);
  const render = jobView(job).result;
  if (job.project_id !== projectId || job.state !== 'succeeded' || render?.mode !== 'assembly') {
    throw new Fault(422, 'PRODUCTION_FILM_REQUIRED', 'Final review requires a verified production-media cut.');
  }
  const project = store.project(projectId);
  const approvals = store.approvals(projectId, project.snapshot).slice(0, 4);
  if (approvals.some((approval) => !approval.approval)) throw new Fault(409, 'APPROVAL_REQUIRED', 'Reapprove the current direction, script, cast and board before final review.');
  const plan = buildAssembly(store, projectId, project.snapshot);
  if (job.input_hash !== assemblyHash(project.snapshot, plan)) throw new Fault(409, 'STALE_FILM', 'Render the current media and project version before final review.');
  if (project.snapshot.cast.some((_, index) => !plan.references.some(({ target }) => target === `cast-${index}`))) {
    throw new Fault(422, 'CAST_REFERENCES', 'Select an authorized reference for each fictional cast profile.');
  }
  const blocked = defects(store, projectId).filter((defect) => !defect.closedAt &&
    (defect.severity !== 'minor' || ['rights','originality'].includes(defect.kind)));
  if (blocked.length) throw new Fault(422, 'QUALITY_BLOCKED', 'Resolve blocking quality and rights issues before approval.');
  if (project.snapshot.metadata.synthetic === null || project.snapshot.metadata.madeForKids === null || project.snapshot.metadata.paidPromotion == null) {
    throw new Fault(422, 'DISCLOSURE_REQUIRED', 'Review the synthetic-media, paid promotion and audience designations before final approval.');
  }
  const sum = digest([job.input_hash, render.items['preview.mp4'].checksum, render.items['captions.srt'].checksum, scopeHashes(project.snapshot).final,
    approvals.map((entry) => entry.approval!.id)]);
  return { project, job, render, checksum: sum };
}

export function approveFilm(store: Store, projectId: string, input: ReviewInput) {
  return store.transaction(() => {
    const candidate = filmCandidate(store, projectId, input.jobId);
    if (candidate.checksum !== input.checksum) throw new Fault(409, 'STALE_FILM_REVIEW', 'The final review target has changed.');
    store.db.prepare('INSERT OR IGNORE INTO film_reviews VALUES (?,?,?,?,?,?)')
      .run(randomUUID(), projectId, input.jobId, input.checksum, JSON.stringify(input), now());
    store.event(projectId, input.jobId, 'quality.film_approved', 'Owner approved the exact verified production cut.');
    return { jobId: input.jobId, checksum: input.checksum };
  });
}

export function approvedFilm(store: Store, projectId: string, jobId: string) {
  const candidate = filmCandidate(store, projectId, jobId);
  const exists = store.db.prepare('SELECT id FROM film_reviews WHERE project_id=? AND job_id=? AND checksum=?').get(projectId, jobId, candidate.checksum);
  if (!exists) throw new Fault(409, 'FINAL_REVIEW_REQUIRED', 'The current cut needs a final owner approval.');
  return candidate;
}

export async function verifyAssetBytes(path: string, size: number, checksum: string) {
  const file = await stat(path);
  if (file.size !== size) throw new Fault(422, 'MEDIA_INTEGRITY', 'A media file changed after validation.');
  const h = createHash('sha256');
  for await (const chunk of createReadStream(path)) h.update(chunk);
  if (h.digest('hex') !== checksum) throw new Fault(422, 'MEDIA_INTEGRITY', 'A media file checksum changed after approval.');
}
